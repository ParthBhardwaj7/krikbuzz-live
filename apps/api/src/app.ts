import 'reflect-metadata';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger, Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AiController, AiService } from './ai/ai';
import { LlmProvider } from './ai/provider';
import { AuthModule, AuthService } from './auth';
import { ChatController, ModerationService } from './chat';
import { config } from './config';
import { Hub } from './hub';
import { Db, fail, InfraModule, LastGood, lostDatabase } from './infra';
import { MatchesController } from './matches';
import { MetricsController } from './metrics';
import { count, observe } from './metrics-store';
import { PredictionsController, PredictionsService } from './predictions';
import { PushController, PushService } from './push';
import { seedMatches } from './seed';
import { Outbox, Simulator } from './simulator';

@Module({
  imports: [InfraModule, AuthModule],
  controllers: [MatchesController, PredictionsController, ChatController, AiController, PushController, MetricsController],
  providers: [Hub, Outbox, Simulator, PredictionsService, ModerationService, AiService, PushService, LlmProvider],
})
class AppModule {}

/** Every error has the same shape: {"error":{"code","message"}}. */
@Catch()
class ErrorFilter implements ExceptionFilter {
  private log = new Logger('Http');
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) { res.destroy(); return; }
    // Postgres is away: say so plainly. The live score carries on from memory, but nothing can be saved.
    if (!(e instanceof HttpException) && lostDatabase(e)) { res.status(503).setHeader('Retry-After', '3').json({ error: { code: 'TRY_AGAIN', message: 'We can’t save that right now. Try again in a moment.', retryAfter: 3 } }); return; }
    const status = e instanceof HttpException ? e.getStatus() : Number(e?.status) >= 400 && Number(e?.status) < 500 ? Number(e.status) : 500;
    const body: any = e instanceof HttpException ? e.getResponse() : null;
    if (status >= 500) this.log.error(e?.stack ?? e);
    const codes: Record<number, string> = { 400: 'BAD_REQUEST', 404: 'NOT_FOUND', 413: 'TOO_LARGE' };
    res.status(status).json(body?.error?.code ? body : { error: { code: codes[status] ?? 'SERVER_ERROR', message: status >= 500 ? 'Something went wrong on our side.' : status === 404 ? 'Nothing here.' : 'The request could not be read.' } });
  }
}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: config.production ? ['log', 'warn', 'error'] : undefined, bodyParser: false, forceCloseConnections: true });
  app.useBodyParser('json', { limit: '16kb' });
  app.useBodyParser('raw', { type: 'audio/wav', limit: '500kb' }); // about 15 s of speech
  if (config.trustProxy) app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], fontSrc: ["'self'", 'data:'], connectSrc: ["'self'", 'ws:', 'wss:'], upgradeInsecureRequests: null } },
    strictTransportSecurity: false, // set by the proxy, which is what knows about TLS
  }));
  app.use((req: Request, res: Response, next: () => void) => {
    // Postgres cannot store a zero byte, and no real address has one.
    if (/%00|\u0000/.test(req.url)) { res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'The request could not be read.' } }); return; }
    const from = performance.now();
    res.on('finish', () => observe('http_request_duration_ms', performance.now() - from, { route: String((req as any).route?.path ?? 'static'), status: String(res.statusCode) }));
    res.on('finish', () => { if (res.statusCode === 429) count('rate_limited_total', { route: String((req as any).route?.path ?? '') }); });
    next();
  });
  app.use(compression());
  if (!config.production) app.enableCors({ origin: /^http:\/\/localhost:\d+$/ });
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true, transform: true,
    exceptionFactory: (errors) => {
      const e = errors[0]?.children?.[0] ?? errors[0];
      return fail(400, 'VALIDATION', Object.values(e?.constraints ?? {})[0] ?? 'The request is not valid.', { field: e?.property });
    },
  }));
  app.useGlobalFilters(new ErrorFilter());

  if (existsSync(config.webDir)) {
    app.useStaticAssets(config.webDir, {
      extensions: ['html'], redirect: false,
      setHeaders: (res, path) => res.setHeader('Cache-Control', path.includes('_next') && path.includes('static') ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    // The site is one static page per screen. Any match id uses the same match page.
    // Its title and link preview are filled in here, so a shared link names the right teams.
    const page = readFileSync(join(config.webDir, 'match/demo.html'), 'utf8');
    const [db, kept] = [app.get(Db), app.get(LastGood)];
    const plain = (s: string) => s.replace(/[^\p{L}\p{N} .,'’-]/gu, '');
    app.use('/match', (req: Request, res: Response, next: () => void) => {
      if (req.method !== 'GET' || !/^\/[a-z0-9-]{1,40}\/?$/.test(req.path)) return next();
      const id = req.path.replace(/\//g, '');
      void kept.get(`title:${id}`, () => db.one("SELECT title, team_a->>'name' AS a, team_b->>'name' AS b, overs_limit FROM matches WHERE id = $1", [id]).then((row) => row ?? null)).catch(() => undefined).then((m) => {
        const html = m ? page.replaceAll('Match centre | Krikbuzz Live', `${plain(m.a)} v ${plain(m.b)}, ${plain(m.title)} | Krikbuzz Live`).replaceAll('Follow this match ball by ball', `Follow ${plain(m.a)} v ${plain(m.b)} ball by ball`) : page;
        // An address that is no match still opens the app, which says so, but search engines must not list it.
        if (m === null) res.status(404);
        res.setHeader('Cache-Control', 'no-cache');
        res.type('html').send(html);
      });
    });
    const site = (req: Request) => config.siteUrl || `${req.protocol}://${req.get('host')}`;
    app.use('/robots.txt', (req: Request, res: Response) => res.type('text/plain').send(`User-agent: *\nDisallow: /api/\nSitemap: ${site(req)}/sitemap.xml\n`));
    app.use('/sitemap.xml', (req: Request, res: Response) => void kept.get('sitemap', () => db.rows('SELECT id FROM matches ORDER BY created_at DESC LIMIT 1000')).catch(() => []).then((rows) =>
      res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', ...rows.map((r: any) => `/match/${r.id}`)].map((p) => `<url><loc>${site(req).replace(/[<>&]/g, '')}${p}</loc></url>`).join('')}</urlset>\n`)));
  }
  // A person who follows a dead link gets a page. Programs still get JSON.
  const missing = join(config.webDir, '404.html');
  if (existsSync(missing)) app.use((req: Request, res: Response, next: () => void) => (req.method === 'GET' && !/^\/(api|metrics|ws)/.test(req.path) && req.accepts(['json', 'html']) === 'html' && !/\.\w+$/.test(req.path) && !existsSync(join(config.webDir, `${req.path.replace(/\/$/, '') || '/index'}.html`)) ? res.status(404).sendFile(missing) : next()));
  app.enableShutdownHooks();
  await app.get(Db).migrate();
  await seedMatches(app.get(Db));
  await app.get(AuthService).seedAdmin();
  return app;
}
export async function startApp(port = config.port) {
  const app = await createApp();
  // Everything is loaded before the door opens, so the first fan never finds a half-started server.
  await app.init();
  await app.get(Hub).start(app.getHttpServer());
  await app.listen(port);
  app.get(AiService).start();
  app.get(PushService).start();
  app.get(Simulator).start();
  return app;
}
