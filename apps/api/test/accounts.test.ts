import { api, boot, fan, listen, until, wait } from './helper';

let t: Awaited<ReturnType<typeof boot>>;
let admin: string;
const post = (path: string, body: unknown, token?: string) => api(t.url, 'POST', path, body, token);
const chat = (id = 'demo') => `/api/matches/${id}/chat`;
const PASS = 'blue-kettle-9';
let n = 0;
const join = async (name: string) => { const email = `a${++n}-${Date.now()}@test.dev`; const r = await post('/api/auth/signup', { email, password: PASS, name }); return { ...(r.body as { token: string; user: { id: string; name: string } }), email, status: r.status }; };

beforeAll(async () => {
  t = await boot('accounts', 4, { SOCKETS_PER_IP: '6' });
  admin = (await post('/api/auth/login', { email: 'admin@test.dev', password: 'admin-pass-123' })).body.token;
});
afterAll(() => t.app.close());

describe('accounts', () => {
  test('a stranger guessing passwords locks out only themselves', async () => {
    const u = await join('Target');
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post('/api/auth/login', { email: u.email, password: `guess-${i}` })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
    // The owner, at another address, still gets in.
    const { AuthService } = await import('../src/auth');
    expect((await t.app.get(AuthService).login({ email: u.email, password: PASS }, '203.0.113.9')).token).toBeTruthy();
  });
  test('one address cannot try many accounts', async () => {
    const { AuthService } = await import('../src/auth');
    const auth = t.app.get(AuthService);
    const codes: number[] = [];
    for (let i = 0; i < 62; i++) codes.push(await auth.login({ email: `x${i}@test.dev`, password: 'nope' }, '203.0.113.50').then(() => 200, (e: any) => e.getStatus()));
    expect(codes.filter((c) => c === 401)).toHaveLength(60);
    expect(codes.slice(60)).toEqual([429, 429]);
  });
  test('weak passwords and staff names are refused; a taken name gets a number', async () => {
    const make = (name: string, password: string) => post('/api/auth/signup', { email: `w${++n}@test.dev`, password, name });
    expect((await make('Weak', '12345678')).body.error.code).toBe('WEAK_PASSWORD');
    expect((await make('Match Admin', PASS)).body.error.code).toBe('BAD_NAME');
    expect((await join('Meera')).user.name).toBe('Meera');
    expect((await join('meera ')).user.name).toMatch(/^meera \d+$/);
  });
  test('logout ends that login on the server, and "everywhere" ends them all', async () => {
    const u = await join('Leaver');
    const other = (await post('/api/auth/login', { email: u.email, password: PASS })).body.token;
    const third = (await post('/api/auth/login', { email: u.email, password: PASS })).body.token;
    await post('/api/auth/logout', {}, u.token);
    expect((await api(t.url, 'GET', '/api/auth/me', undefined, u.token)).status).toBe(401);
    expect((await api(t.url, 'GET', '/api/auth/me', undefined, other)).status).toBe(200);
    await post('/api/auth/logout-all', {}, other);
    for (const token of [other, third]) expect((await api(t.url, 'GET', '/api/auth/me', undefined, token)).status).toBe(401);
  });
  test('a forgotten password: the recovery code works once, and ends old logins', async () => {
    const u = await join('Forgetful');
    expect((await post('/api/auth/recovery-code', { password: 'wrong-one' }, u.token)).status).toBe(403);
    const code = (await post('/api/auth/recovery-code', { password: PASS }, u.token)).body.recoveryCode as string;
    expect(code).toMatch(/^([A-Z2-9]{4}-){3}[A-Z2-9]{4}$/);
    expect(JSON.stringify(await t.db.one('SELECT * FROM users WHERE id = $1', [u.user.id]))).not.toContain(code);
    expect((await post('/api/auth/reset', { email: u.email, code: 'AAAA-AAAA-AAAA-AAAA', password: 'new-kettle-1' })).status).toBe(401);
    const r = await post('/api/auth/reset', { email: u.email, code: code.toLowerCase(), password: 'new-kettle-1' });
    expect(r.status).toBe(200);
    expect((await api(t.url, 'GET', '/api/auth/me', undefined, u.token)).status).toBe(401);
    expect((await post('/api/auth/login', { email: u.email, password: 'new-kettle-1' })).status).toBe(200);
    expect((await post('/api/auth/reset', { email: u.email, code, password: 'new-kettle-2' })).status).toBe(401);
  });
  test('change name, change password, delete account', async () => {
    const u = await join('Before'), taken = await join('Occupied');
    expect((await post('/api/auth/name', { name: 'occupied' }, u.token)).body.error.code).toBe('NAME_TAKEN');
    expect((await post('/api/auth/name', { name: 'Umpire' }, u.token)).body.error.code).toBe('BAD_NAME');
    expect((await post('/api/auth/name', { name: 'After' }, u.token)).body.user.name).toBe('After');
    const changed = await post('/api/auth/password', { current: PASS, password: 'green-kettle-9' }, u.token);
    expect(changed.status).toBe(200);
    expect((await api(t.url, 'GET', '/api/auth/me', undefined, u.token)).status).toBe(401);
    const m = (await post(chat(), { text: 'my last words' }, changed.body.token)).body.message;
    expect((await post('/api/auth/delete', { password: 'nope' }, changed.body.token)).status).toBe(403);
    expect((await post('/api/auth/delete', { password: 'green-kettle-9' }, changed.body.token)).status).toBe(200);
    expect((await api(t.url, 'GET', chat())).body.messages.some((x: any) => x.id === m.id)).toBe(false);
    expect((await post('/api/auth/login', { email: u.email, password: 'green-kettle-9' })).status).toBe(401);
    expect(taken.status).toBe(201);
    expect((await post('/api/auth/delete', { password: 'admin-pass-123' }, admin)).status).toBe(400);
  });
});

describe('chat', () => {
  test('rooms: a fan hears only the room they are in, and nothing when chat is closed', async () => {
    const u = await join('Roomy');
    const all = listen(t.port, 'matchId=demo'), a = listen(t.port, 'matchId=demo'), shut = listen(t.port, 'matchId=demo');
    await until(() => [all, a, shut].every((f) => f.all.length));
    a.ws.send(JSON.stringify({ type: 'chat_room', room: 'a' }));
    shut.ws.send(JSON.stringify({ type: 'chat_room', room: null }));
    await wait(150);
    await post(chat(), { text: 'hello everyone' }, u.token);
    await post(chat(), { text: 'come on Risers', room: 'a' }, u.token);
    await wait(300);
    const said = (f: typeof all) => f.all.filter((m) => m.type === 'chat').map((m) => m.text);
    expect([said(all), said(a), said(shut)]).toEqual([['hello everyone'], ['come on Risers'], []]);
    expect((await api(t.url, 'GET', `${chat()}?room=a`)).body.messages.map((m: any) => m.text)).toEqual(['come on Risers']);
    [all, a, shut].forEach((f) => f.ws.close());
  });
  test('replies and reactions', async () => {
    const a = await join('Asker'), b = await join('Replier');
    const first = (await post(chat(), { text: 'who opens tomorrow?' }, a.token)).body.message;
    const reply = (await post(chat(), { text: 'Mehra, surely', replyTo: first.id }, b.token)).body.message;
    expect(reply.replyTo).toEqual({ id: first.id, name: 'Asker', text: 'who opens tomorrow?' });
    expect((await post(`${chat()}/${first.id}/react`, { emoji: '🔥' }, b.token)).body).toEqual({ reactions: { '🔥': 1 }, on: true });
    const seen = (await api(t.url, 'GET', chat(), undefined, b.token)).body.messages.find((m: any) => m.id === first.id);
    expect([seen.reactions, seen.mine]).toEqual([{ '🔥': 1 }, ['🔥']]);
    expect((await post(`${chat()}/${first.id}/react`, { emoji: '🔥' }, b.token)).body).toEqual({ reactions: {}, on: false });
    expect((await post(`${chat()}/${first.id}/react`, { emoji: 'x' }, b.token)).status).toBe(400);
  });
  test('three earlier fans can hide a message; accounts made afterwards cannot', async () => {
    const old = [await join('Old One'), await join('Old Two'), await join('Old Three')];
    const u = await join('Speaker');
    await wait(20);
    const m = (await post(chat(), { text: 'a perfectly ordinary line' }, u.token)).body.message;
    for (let i = 0; i < 4; i++) expect((await post(`${chat()}/${m.id}/report`, {}, (await join(`New ${'ABCD'[i]}`)).token)).body.removed).toBe(false);
    expect((await post(`${chat()}/${m.id}/report`, {}, u.token)).status).toBe(400);
    const out = [];
    for (const o of old) out.push((await post(`${chat()}/${m.id}/report`, {}, o.token)).body.removed);
    expect(out).toEqual([false, false, true]);
  });
  test('the admin removes a message and mutes its writer; a fan cannot', async () => {
    const u = await join('Loud');
    const m = (await post(chat(), { text: 'spoiling the fun' }, u.token)).body.message;
    expect((await post(`${chat()}/${m.id}/remove`, { muteMinutes: 5 }, u.token)).status).toBe(403);
    expect((await post(`${chat()}/${m.id}/remove`, { muteMinutes: 5 }, admin)).status).toBe(200);
    expect((await post(chat(), { text: 'again' }, u.token)).body.error.code).toBe('MUTED');
  });
});

test('one address can open only so many sockets', async () => {
  await wait(300);
  const list = Array.from({ length: 9 }, () => { const f = listen(t.port, 'matchId=demo'); f.ws.on('error', () => undefined); return f; });
  await until(() => list.filter((f) => f.closed).length === 3);
  await wait(200);
  expect(list.filter((f) => f.all[0]?.type === 'hello')).toHaveLength(6);
  list.forEach((f) => f.ws.close());
});

test('two guests on one wifi each have their own questions', async () => {
  const ask = (guest: string) => fetch(`${t.url}/api/matches/demo/ask`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-guest': guest }, body: '{"question":"What is the score?"}' }).then((r) => r.status);
  const first = []; for (let i = 0; i < 11; i++) first.push(await ask('guest-one-1'));
  expect(first[10]).toBe(429);
  expect(await ask('guest-two-2')).toBe(200);
});

test('clean-up removes old balls of finished editions only', async () => {
  const { Simulator } = await import('../src/simulator');
  await t.db.rows("UPDATE matches SET interval_ms = 100, overs_limit = 1 WHERE id = 'demo'");
  await until(async () => (await t.db.one("SELECT edition FROM matches WHERE id = 'demo'"))!.edition >= 5, 40000);
  await t.app.get(Simulator).tidy(0);
  const r = (await t.db.one("SELECT min(b.edition) AS oldest, (SELECT edition FROM matches WHERE id = 'demo') AS now FROM balls b WHERE match_id = 'demo'"))!;
  expect(r.now - r.oldest).toBeGreaterThanOrEqual(1);
  expect(r.now - r.oldest).toBeLessThanOrEqual(2);
});

test('with Postgres away, the match page still answers and says it cannot save', async () => {
  const u = await fan(t.url, 'Patient');
  for (const p of ['/api/matches', '/api/matches/demo', '/api/matches/demo/leaderboard']) await api(t.url, 'GET', p);
  const query = jest.spyOn(t.db.pool, 'query').mockImplementation((() => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))) as any);
  try {
    for (const p of ['/api/matches', '/api/matches/demo', '/api/matches/demo/leaderboard']) expect([p, (await api(t.url, 'GET', p)).status]).toEqual([p, 200]);
    expect((await api(t.url, 'GET', '/api/ready')).body).toMatchObject({ status: 'degraded', database: false });
    const r = await post(chat(), { text: 'hello?' }, u.token);
    expect([r.status, r.body.error.code]).toEqual([503, 'TRY_AGAIN']);
  } finally { query.mockRestore(); }
  expect((await api(t.url, 'GET', '/api/ready')).body.status).toBe('ready');
});

test('nobody can work out the next ball from what is public', async () => {
  const { newMatch, applyMut } = await import('@krikbuzz/cricket');
  const { nextDelivery } = await import('@krikbuzz/cricket/dist/simulator');
  const m = (await api(t.url, 'GET', '/api/matches/plateau')).body;
  const balls = await until(async () => { const b = (await api(t.url, 'GET', '/api/matches/plateau/balls')).body.balls; return b.length >= 25 && b; }, 90000);
  const players = new Map(m.teams.flatMap((x: any) => x.players).map((p: any) => [p.id, p])) as any;
  const state = newMatch(balls[0].edition, m.oversLimit, m.teams.map((x: any) => x.players.map((p: any) => p.id)) as any);
  let right = 0;
  for (const b of balls) { const g = nextDelivery(state, 'plateau', players); if (g.runsBat === b.runsBat && g.wide === b.wide && !g.wicket === !b.wicket && g.shot?.angle === b.shot?.angle) right++; applyMut(state, b); }
  expect(right).toBeLessThan(balls.length / 2);
}, 120000);
