import { Body, CanActivate, Controller, createParamDecorator, ExecutionContext, Get, HttpCode, Injectable, Logger, Module, Post, Req, Global, UseGuards } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength, MinLength } from 'class-validator';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { config } from './config';
import { Bus, Db, fail, RedisService } from './infra';
import { nameCheck, reservedName } from './moderation';

export interface User { id: string; name: string; role: 'fan' | 'admin'; mutedUntil?: Date | null }
interface UserRow extends User { email: string; password_hash: string; token_version: number; recovery_hash: string | null }
interface Claim { id: string; name: string; role: 'fan' | 'admin'; version: number; jti: string; exp: number }

/** Names that differ only in capitals, spaces or punctuation count as the same name. */
export const nameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const COMMON = new Set('password password1 passw0rd qwerty123 qwertyui qwertyuiop iloveyou admin123 abcd1234 abcdefgh asdfghjk 1q2w3e4r letmein1 welcome1 krikbuzz cricket1 india123'.split(' '));
/** The passwords an attacker tries first. */
export function weakPassword(password: string, email: string) {
  const p = password.toLowerCase();
  return COMMON.has(p) || new Set(p).size < 4 || (/^\d+$/.test(p) && p.length < 12) || p === email || p === email.split('@')[0];
}
const WEAK = 'That password is one of the first anyone would guess. Pick another.';
// Without 0, O, 1, I and L, which people misread.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
// The code is 79 random bits, so a fast hash is enough: there is nothing to guess.
const codeHash = (code: string) => createHash('sha256').update(code.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim() : value);
const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class LoginDto {
  @Transform(lower) @IsEmail() @MaxLength(200) email: string;
  @IsString() @MinLength(1) @MaxLength(200) password: string;
}
// There is no role field here on purpose: anything extra in the body is stripped.
export class SignupDto {
  @Transform(lower) @IsEmail() @MaxLength(200) email: string;
  @IsString() @MinLength(8, { message: 'password must be at least 8 characters' }) @MaxLength(200) password: string;
  @Transform(trim) @IsString() @Length(1, 40, { message: 'name must be 1 to 40 characters' }) name: string;
}

export class ResetDto {
  @Transform(lower) @IsEmail() @MaxLength(200) email: string;
  @IsString() @Length(16, 40, { message: 'the recovery code has 16 letters and numbers' }) code: string;
  @IsString() @MinLength(8, { message: 'password must be at least 8 characters' }) @MaxLength(200) password: string;
}
export class NameDto { @Transform(trim) @IsString() @Length(1, 40, { message: 'name must be 1 to 40 characters' }) name: string; }
export class ConfirmDto { @IsString() @MinLength(1) @MaxLength(200) password: string; }
export class PasswordDto {
  @IsString() @MinLength(1) @MaxLength(200) current: string;
  @IsString() @MinLength(8, { message: 'password must be at least 8 characters' }) @MaxLength(200) password: string;
}

@Injectable()
export class AuthService {
  private log = new Logger('Auth');
  private decoy = hash('not-a-real-password');
  constructor(private db: Db, private jwt: JwtService, private redis: RedisService, private bus: Bus) {}

  private session(u: UserRow) {
    return {
      token: this.jwt.sign({ sub: u.id, role: u.role, name: u.name, v: u.token_version }, { jwtid: randomUUID() }),
      user: { id: u.id, email: u.email, name: u.name, role: u.role },
    };
  }
  async signup(dto: SignupDto, ip: string) {
    const wait = await this.redis.limit(`signup:${ip}`, config.signupsPerIp, 600_000);
    if (wait) throw fail(429, 'RATE_LIMITED', 'Too many new accounts from here. Try again in a minute.', { retryAfter: Math.ceil(wait / 1000) });
    // Names show in chat and on the leaderboard, so they pass the same filter as a message.
    this.checkName(dto.name);
    if (weakPassword(dto.password, dto.email)) throw fail(400, 'WEAK_PASSWORD', WEAK, { field: 'password' });
    const taken = fail(409, 'EMAIL_TAKEN', 'That email already has an account. Log in instead.');
    if (await this.db.one('SELECT 1 FROM users WHERE email = $1', [dto.email])) {
      // Slows down anyone using this answer to find out which addresses have accounts.
      const probing = await this.redis.limit(`taken:${ip}`, 15, 600_000);
      throw probing ? fail(429, 'RATE_LIMITED', 'Too many attempts. Try again in a few minutes.', { retryAfter: Math.ceil(probing / 1000) }) : taken;
    }
    const password = await hash(dto.password);
    // Two fans may both be called Asha. The second becomes "Asha 4821", so nobody can pose as the first.
    for (let i = 0; i < 6; i++) {
      const name = i ? `${dto.name.slice(0, 35)} ${randomInt(10, 10 ** Math.min(5, i + 2))}` : dto.name;
      const row = await this.db.one<UserRow>('INSERT INTO users (email, password_hash, name, name_key) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [dto.email, password, name, nameKey(name) || null]);
      if (row) return this.session(row);
      if (await this.db.one('SELECT 1 FROM users WHERE email = $1', [dto.email])) throw taken;
    }
    throw fail(409, 'NAME_TAKEN', 'Someone already has that name. Try another.', { field: 'name' });
  }
  private checkName(name: string) {
    if (!nameCheck(name).allow || reservedName(name)) throw fail(400, 'BAD_NAME', 'Pick a different name. That one isn’t allowed here.', { field: 'name' });
  }
  /**
   * Counts tries for this account from this address, and for the address as a whole. The account itself is
   * never locked, so a stranger who keeps guessing locks out only themselves.
   */
  private async guard(email: string, ip: string) {
    const wait = (await this.redis.limit(`login:${email}:${ip}`, 10, 600_000)) || (await this.redis.limit(`login:${ip}`, 60, 600_000));
    if (wait) throw fail(429, 'RATE_LIMITED', `Too many attempts. Try again in ${Math.ceil(wait / 60_000)} min.`, { retryAfter: Math.ceil(wait / 1000) });
  }
  private async passed(email: string, ip: string) { await Promise.all([this.redis.clearLimit(`login:${email}:${ip}`), this.redis.refund(`login:${ip}`)]); }
  async login(dto: LoginDto, ip: string) {
    await this.guard(dto.email, ip);
    const row = await this.db.one<UserRow>('SELECT * FROM users WHERE email = $1', [dto.email]);
    // Always verify something, so timing does not reveal which emails exist.
    const ok = await verify(row?.password_hash ?? (await this.decoy), dto.password);
    if (!row || !ok) throw fail(401, 'BAD_CREDENTIALS', 'Email or password is wrong.');
    await this.passed(dto.email, ip);
    return this.session(row);
  }
  /** A forgotten password is replaced with the recovery code. Every old login ends, and the code is used up. */
  async reset(dto: ResetDto, ip: string) {
    await this.guard(dto.email, ip);
    if (weakPassword(dto.password, dto.email)) throw fail(400, 'WEAK_PASSWORD', WEAK, { field: 'password' });
    const row = await this.db.one<UserRow>(
      "UPDATE users SET password_hash = $3, recovery_hash = NULL, token_version = token_version + 1 WHERE email = $1 AND recovery_hash = $2 AND role = 'fan' RETURNING *",
      [dto.email, codeHash(dto.code), await hash(dto.password)]);
    if (!row) throw fail(401, 'BAD_CODE', 'The email or the recovery code is wrong.');
    await this.passed(dto.email, ip);
    return this.session(row);
  }
  private async confirm(user: User, password: string, ip: string) {
    const row = (await this.db.one<UserRow>('SELECT * FROM users WHERE id = $1', [user.id]))!;
    await this.guard(row.email, ip);
    if (!(await verify(row.password_hash, password))) throw fail(403, 'BAD_PASSWORD', 'That password is wrong.', { field: 'current' });
    await this.passed(row.email, ip);
    return row;
  }
  async recoveryCode(user: User, password: string, ip: string) {
    await this.confirm(user, password, ip);
    const code = newCode();
    await this.db.rows('UPDATE users SET recovery_hash = $2 WHERE id = $1', [user.id, codeHash(code)]);
    return { recoveryCode: code };
  }
  async changePassword(user: User, dto: PasswordDto, ip: string) {
    const row = await this.confirm(user, dto.current, ip);
    // The admin's password comes from the server's settings, which would put the old one back at the next start.
    if (row.role === 'admin') throw fail(400, 'SET_ON_SERVER', 'The admin password is set in the server’s settings.');
    if (weakPassword(dto.password, row.email)) throw fail(400, 'WEAK_PASSWORD', WEAK, { field: 'password' });
    return this.session((await this.db.one<UserRow>('UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 RETURNING *', [user.id, await hash(dto.password)]))!);
  }
  async rename(user: User, name: string) {
    const wait = await this.redis.limit(`rename:${user.id}`, 5, 3600_000);
    if (wait) throw fail(429, 'RATE_LIMITED', 'You’ve changed your name a lot. Try again later.', { retryAfter: Math.ceil(wait / 1000) });
    this.checkName(name);
    try { return this.session((await this.db.one<UserRow>('UPDATE users SET name = $2, name_key = $3 WHERE id = $1 RETURNING *', [user.id, name, nameKey(name) || null]))!); }
    catch (e: any) { if (e.code === '23505') throw fail(409, 'NAME_TAKEN', 'Someone already has that name. Try another.', { field: 'name' }); throw e; }
  }
  async remove(user: User, password: string, ip: string) {
    const row = await this.confirm(user, password, ip);
    if (row.role === 'admin') throw fail(400, 'ADMIN_STAYS', 'The admin account can’t be deleted here.');
    const shown = await this.db.rows("SELECT id, match_id, room FROM chat_messages WHERE user_id = $1 AND status = 'visible' ORDER BY id DESC LIMIT 200", [user.id]);
    await this.db.rows('DELETE FROM users WHERE id = $1', [user.id]); // predictions, messages and alerts go with it
    for (const m of shown) this.bus.send(m.match_id, 'chat_removed', { id: m.id }, m.room);
  }
  async logout(req: any, everywhere: boolean) {
    const claim = this.claim(req);
    if (!claim) return;
    if (everywhere) await this.db.rows('UPDATE users SET token_version = token_version + 1 WHERE id = $1 AND token_version = $2', [claim.id, claim.version]);
    else await this.db.rows('INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT DO NOTHING', [claim.jti, claim.exp]);
  }
  private claim(req: any): Claim | null {
    const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    try {
      const p = this.jwt.verify(token);
      return { id: p.sub, name: p.name, role: p.role, version: p.v ?? 0, jti: p.jti ?? '', exp: p.exp };
    } catch { return null; }
  }
  /** Who the token says this is. Good enough for reading; anything that writes uses `fresh`. */
  read(req: any): User | null { return this.claim(req); }
  /** Role, name and logout all come from the database, so an old token keeps no rights. */
  async fresh(req: any) {
    const c = this.claim(req);
    return c && this.db.one<User>(
      'SELECT id, name, role, muted_until AS "mutedUntil" FROM users WHERE id = $1 AND token_version = $2 AND NOT EXISTS (SELECT 1 FROM revoked_tokens WHERE jti = $3)', [c.id, c.version, c.jti]);
  }

  async seedAdmin() {
    const { email, password } = config.admin;
    if (!email || !password) return this.log.warn('ADMIN_EMAIL and ADMIN_PASSWORD are not set, so there is no admin account');
    await this.db.rows(
      `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Match Admin', 'admin')
       ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`, [email, await hash(password)]);
    // Nobody else may be called this, including accounts made before names were reserved.
    for (const u of await this.db.rows("SELECT id, name FROM users WHERE role = 'fan'")) if (reservedName(u.name)) await this.db.rows("UPDATE users SET name = 'Fan ' || left(id::text, 6), name_key = 'fan' || left(id::text, 6) WHERE id = $1", [u.id]);
  }
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private auth: AuthService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const user = await this.auth.fresh(req);
    if (!user) throw fail(401, 'UNAUTHENTICATED', 'Log in to do this.');
    req.user = user;
    return true;
  }
}
@Injectable()
export class AdminGuard extends AuthGuard {
  async canActivate(ctx: ExecutionContext) {
    await super.canActivate(ctx);
    if (ctx.switchToHttp().getRequest().user.role !== 'admin') throw fail(403, 'ADMIN_ONLY', 'Only an admin can control the match.');
    return true;
  }
}
@Injectable()
export class OptionalAuthGuard implements CanActivate {
  constructor(private auth: AuthService) {}
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    req.user = this.auth.read(req);
    return true;
  }
}
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user);

@Controller('api/auth')
export class AuthController {
  constructor(private auth: AuthService) {}
  @Post('signup') signup(@Body() dto: SignupDto, @Req() req: any) { return this.auth.signup(dto, req.ip); }
  @Post('login') @HttpCode(200) login(@Body() dto: LoginDto, @Req() req: any) { return this.auth.login(dto, req.ip); }
  @Post('reset') @HttpCode(200) reset(@Body() dto: ResetDto, @Req() req: any) { return this.auth.reset(dto, req.ip); }
  @Post('logout') @HttpCode(200) async logout(@Req() req: any) { await this.auth.logout(req, false); return { ok: true }; }
  @Post('logout-all') @HttpCode(200) async logoutAll(@Req() req: any) { await this.auth.logout(req, true); return { ok: true }; }
  @Get('me') @UseGuards(AuthGuard) me(@CurrentUser() user: User) { return { user: { id: user.id, name: user.name, role: user.role } }; }
  @Post('name') @HttpCode(200) @UseGuards(AuthGuard) name(@CurrentUser() user: User, @Body() dto: NameDto) { return this.auth.rename(user, dto.name); }
  @Post('password') @HttpCode(200) @UseGuards(AuthGuard) password(@CurrentUser() user: User, @Body() dto: PasswordDto, @Req() req: any) { return this.auth.changePassword(user, dto, req.ip); }
  @Post('recovery-code') @HttpCode(200) @UseGuards(AuthGuard) code(@CurrentUser() user: User, @Body() dto: ConfirmDto, @Req() req: any) { return this.auth.recoveryCode(user, dto.password, req.ip); }
  @Post('delete') @HttpCode(200) @UseGuards(AuthGuard) async remove(@CurrentUser() user: User, @Body() dto: ConfirmDto, @Req() req: any) { await this.auth.remove(user, dto.password, req.ip); return { ok: true }; }
}

@Global()
@Module({
  imports: [JwtModule.register({ secret: config.jwtSecret, signOptions: { expiresIn: '24h', algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } })],
  controllers: [AuthController], providers: [AuthService], exports: [AuthService],
})
export class AuthModule {}
