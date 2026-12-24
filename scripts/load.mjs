// Ball-to-fan delay with many fans connected. Usage: node scripts/load.mjs [fans=50] [seconds=40] [urls=http://localhost:3000,...]
const [fans = 50, seconds = 40, urls = process.env.BASE_URL ?? 'http://localhost:3000'] = process.argv.slice(2);
const bases = String(urls).split(',');
const all = [], people = [];
for (let i = 0; i < +fans; i++) {
  const p = { seqs: [], closed: false };
  const ws = new WebSocket(`${bases[i % bases.length].replace(/^http/, 'ws')}/ws?matchId=demo`);
  ws.onmessage = (e) => { const at = Date.now(), m = JSON.parse(e.data); if (m.type === 'ball') { p.seqs.push(m.seq); all.push(at - m.ts); } };
  ws.onclose = () => { p.closed = true; };
  p.ws = ws; people.push(p);
  if (i % 200 === 199) await new Promise((r) => setTimeout(r, 100));
}
await new Promise((r) => setTimeout(r, +seconds * 1000));
const dropped = people.filter((p) => p.closed).length;
const gaps = people.filter((p) => !p.seqs.length || !p.seqs.every((s, i) => !i || s === p.seqs[i - 1] + 1)).length;
all.sort((a, b) => a - b);
const at = (q) => all[Math.min(all.length - 1, Math.floor(all.length * q))];
console.log(`${fans} fans, ${seconds} s, ${all.length} deliveries: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, p99 ${at(0.99)} ms, max ${all.at(-1)} ms. Fans with a gap: ${gaps}. Dropped: ${dropped}.`);
process.exit(gaps || dropped || all.at(-1) >= 1000 ? 1 : 0);
