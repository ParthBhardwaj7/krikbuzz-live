// The organisers' contract as tests. Run against any address: BASE_URL=https://live.example.com npm run test:contract
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
let passed = 0, failed = 0;
const check = async (name, fn) => { try { await fn(); passed++; console.log(`  ok    ${name}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 6).join('\n        ')}`); } };
const call = async (method, path, body, token) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Every wait has a limit, so an unreachable server is a failed check and not a script that never ends.
const until = async (ready, what, ms = 20000) => { const end = Date.now() + ms; while (!(await ready())) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(50); } };
const listen = (query) => { const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?${query}`); const all = []; ws.onmessage = (e) => all.push(JSON.parse(e.data)); return { ws, all, seqs: () => all.filter((m) => m.type === 'ball').map((m) => m.seq) }; };
const inOrder = (s) => s.every((v, i) => !i || v === s[i - 1] + 1);
const id = Date.now(), creds = { email: `contract${id}@example.com`, password: 'contract-pass-1', name: 'Contract' };
let token;

await check('GET /api/health', async () => assert.deepEqual((await call('GET', '/api/health')).body, { status: 'ok' }));
if (failed) { console.log(`\nNo healthy server at ${BASE}`); process.exit(1); }
await check('signup returns a token and a fan, even when asking for admin', async () => { const r = await call('POST', '/api/auth/signup', { ...creds, role: 'admin' }); assert.equal(r.status, 201); assert.equal(r.body.user.role, 'fan'); token = r.body.token; assert.equal(typeof token, 'string'); });
await check('login works; a wrong password is 401', async () => { assert.equal((await call('POST', '/api/auth/login', creds)).status, 200); assert.equal((await call('POST', '/api/auth/login', { ...creds, password: 'wrong-pass' })).status, 401); });
await check('GET /api/matches lists the live demo', async () => assert.equal((await call('GET', '/api/matches')).body.matches.find((m) => m.id === 'demo').status, 'live'));
await check('GET /balls?since returns only later balls, in order', async () => { const last = (await call('GET', '/api/matches/demo')).body.lastSeq; const since = Math.max(0, last - 10); const s = (await call('GET', `/api/matches/demo/balls?since=${since}`)).body.balls.map((b) => b.seq); assert.equal(s[0], since + 1); assert.ok(inOrder(s)); });
await check('a ball every three seconds, "type":"ball" with a whole-number seq', async () => { const f = listen('matchId=demo'); const times = []; f.ws.addEventListener('message', (e) => { if (JSON.parse(e.data).type === 'ball') times.push(performance.now()); }); await sleep(13000); f.ws.close(); assert.ok(times.length >= 4, `${times.length} balls`); assert.ok(times.every((t, i) => !i || t - times[i - 1] < 3000)); assert.ok(f.seqs().every(Number.isInteger)); assert.ok(inOrder(f.seqs())); });
await check('reconnecting with since brings back every missed ball', async () => { const a = listen('matchId=demo'); await until(() => a.seqs().length >= 2, 'two balls'); a.ws.close(); await sleep(6000); const seen = a.seqs(); const b = listen(`matchId=demo&since=${seen.at(-1)}`); await until(() => b.seqs().length >= 3, 'the missed balls'); b.ws.close(); assert.ok(inOrder([...seen, ...b.seqs()])); });
await check('predictions: 401 without a token, 201 once, 409 twice, 400 for a bad box', async () => {
  let m; await until(async () => { m = (await call('GET', '/api/matches/demo')).body; if (!m.openOver) await sleep(1000); return m.openOver; }, 'an open over', 60000);
  const p = { ...m.openOver, bucket: '6-10' };
  assert.equal((await call('POST', '/api/matches/demo/predictions', p)).status, 401);
  const first = await call('POST', '/api/matches/demo/predictions', p, token), second = await call('POST', '/api/matches/demo/predictions', p, token);
  assert.deepEqual([first.status, second.status], [201, 409]);
  assert.equal((await call('POST', '/api/matches/demo/predictions', { ...p, bucket: '99' }, token)).status, 400);
});
await check('leaderboard', async () => assert.ok(Array.isArray((await call('GET', '/api/matches/demo/leaderboard')).body.leaderboard)));
await check('chat: 401, 400, 422 for abuse, 201, then 429 on the sixth', async () => {
  const chat = (text, t = token) => call('POST', '/api/matches/demo/chat', { text }, t);
  assert.equal((await chat('hi', undefined ?? 'x')).status, 401);
  assert.equal((await chat('')).status, 400);
  assert.equal((await chat('you are a b.c')).status, 422);
  const codes = []; for (let i = 0; i < 5; i++) codes.push((await chat(`contract check ${i}`)).status);
  assert.deepEqual(codes, [201, 201, 201, 201, 429]);
});
await check('ask: a sentence, and a refusal for a career question', async () => { const a = await call('POST', '/api/matches/demo/ask', { question: 'What is the score?' }, token); assert.equal(a.status, 200); assert.ok(a.body.answer.length > 5); assert.match((await call('POST', '/api/matches/demo/ask', { question: 'What is his career average?' }, token)).body.answer, /only answer from this match/); });
await check('simulate: 401 for guests, 403 for fans', async () => { assert.equal((await call('POST', '/api/matches/demo/simulate', {})).status, 401); assert.equal((await call('POST', '/api/matches/demo/simulate', {}, token)).status, 403); });
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) await check('simulate: 200 for the admin', async () => { const a = await call('POST', '/api/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }); assert.equal((await call('POST', '/api/matches/demo/simulate', {}, a.body.token)).status, 200); });
console.log(`\n${passed} passed, ${failed} failed against ${BASE}`);
process.exit(failed ? 1 : 0);
