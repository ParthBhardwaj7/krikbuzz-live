// The website itself, in a real browser: phone, phone on its side, tablet and desktop.
// Usage: BASE_URL=https://live.example.com npm run test:site    (CHROME_PATH picks a browser; otherwise the installed Chrome or Edge)
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const open = async () => {
  if (process.env.CHROME_PATH) return chromium.launch({ executablePath: process.env.CHROME_PATH });
  for (const channel of ['chrome', 'msedge']) try { return await chromium.launch({ channel }); } catch { /* try the next one */ }
  throw new Error('No Chrome or Edge found. Set CHROME_PATH.');
};
const browser = await open();
let passed = 0, failed = 0;
const errors = [];
const check = async (name, fn) => { try { await fn(); passed++; console.log(`  ok    ${name}`); } catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${String(e.message).split('\n').slice(0, 5).join('\n        ')}`); } };
const person = async (width, height, extra = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, ...extra });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
};
const live = (p) => p.locator('[data-conn="live"]:visible').first().waitFor();
const fits = async (p, where) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where} scrolls sideways`);
const id = `q${Date.now().toString(36)}`, pass = 'site-check-77';
// Plain words, because the chat filter rightly distrusts codes and long numbers.
const any = (...w) => w[Math.floor(Math.random() * w.length)];
const tag = `${any('green', 'silver', 'quiet', 'sunny', 'windy', 'golden')} ${any('kite', 'river', 'lantern', 'mango', 'window', 'bridge')} ${any('morning', 'evening', 'corner', 'garden', 'station')}`;
const mail = (n) => `site${id}${n}@example.com`;

const phone = await person(390, 844, { hasTouch: true, isMobile: true });
const desk = await person(1440, 900);

await Promise.all([
  (async () => {
    await phone.goto(`${BASE}/match/demo`);
    await check('phone: the score is live, and the page fits', async () => { await live(phone); await fits(phone, 'match page'); assert.match(await phone.title(), /\d+\/\d+ .+ v .+/); });
    await check('phone: Back returns to the last tab', async () => {
      await phone.locator('#bar-predict').click(); await phone.locator('#bar-chat').click();
      await phone.goBack(); assert.equal(await phone.locator('#bar-predict').getAttribute('aria-selected'), 'true');
      await phone.goBack(); assert.equal(await phone.locator('#bar-live').getAttribute('aria-selected'), 'true');
    });
    await check('phone: ask a question and get an answer', async () => { await phone.locator('#bar-ask').click(); await phone.fill('#ask-text', 'Who has the best economy?'); await phone.keyboard.press('Enter'); await phone.getByText(/best economy: \d|finished an over/).waitFor(); });
    await check('phone: join, and save a recovery code', async () => {
      await phone.getByRole('button', { name: 'Log in', exact: true }).click(); await phone.getByRole('button', { name: 'Create an account' }).click();
      await phone.fill('#auth-name', `Site ${id}`); await phone.fill('#auth-email', mail('a')); await phone.fill('#auth-password', pass);
      await phone.getByRole('button', { name: 'Create account' }).click();
      phone.code = (await phone.locator('[data-recovery]').innerText()).trim();
      assert.match(phone.code, /^(\w{4}-){3}\w{4}$/);
      await phone.getByRole('button', { name: 'I’ve saved it' }).click();
    });
  })(),
  (async () => {
    await desk.goto(BASE);
    await check('home: every match is listed with both badges', async () => { await desk.locator('li a[href^="/match/"]').nth(2).waitFor(); const rows = await desk.locator('li a[href^="/match/"]').count(); assert.ok(rows >= 4, `${rows} matches`); assert.ok((await desk.locator('li svg[data-club]').count()) >= rows * 2); });
    await check('home: the big score and the list agree', async () => { await live(desk); await desk.waitForTimeout(500); const [big, row] = await desk.evaluate(() => [document.querySelector('main .scoreboard [role=img][aria-label*=" for "]').getAttribute('aria-label').replace(' for ', '/'), document.querySelector('a[href="/match/demo"].group strong').textContent]); assert.ok(row === big || !/^\d/.test(row), `${big} and ${row}`); });
    await check('robots.txt, sitemap.xml and a title for each match', async () => {
      const text = async (p) => (await fetch(BASE + p)).text();
      assert.match(await text('/robots.txt'), /Sitemap: http/);
      assert.match(await text('/sitemap.xml'), /\/match\/blitz<\/loc>/);
      const titles = await Promise.all(['demo', 'blitz'].map(async (m) => /<title>([^<]+)/.exec(await text(`/match/${m}`))[1]));
      assert.notEqual(titles[0], titles[1]); assert.match(titles[0], / v /);
    });
    await desk.goto(`${BASE}/match/demo`);
    await check('desktop: ground, feed and panel side by side', async () => { await live(desk); await fits(desk, 'match page'); for (const s of ['svg[aria-label^="Ground view"]', '#live-panel', '#side-panel']) assert.ok(await desk.locator(s).first().isVisible(), s); const x = await desk.evaluate(() => ['svg[aria-label^="Ground view"]', '#live-panel', '#side-panel'].map((s) => document.querySelector(s).getBoundingClientRect()).map((r) => [r.left, r.right, r.top])); assert.ok(x[0][1] <= x[1][0] + 1 && x[1][1] <= x[2][0] + 1 && x[2][2] < 500, `columns at ${JSON.stringify(x)}`); });
    await check('desktop: join', async () => { await desk.getByRole('button', { name: 'Log in', exact: true }).click(); await desk.getByRole('button', { name: 'Create an account' }).click(); await desk.fill('#auth-name', `Desk ${id}`); await desk.fill('#auth-email', mail('b')); await desk.fill('#auth-password', pass); await desk.getByRole('button', { name: 'Create account' }).click(); await desk.getByRole('button', { name: 'I’ve saved it' }).click(); });
  })(),
]);

await check('chat: a message, a reply, a reaction and the team room, between two people', async () => {
  await phone.locator('#bar-chat').click(); await desk.locator('#side-chat').click();
  const words = `lovely over, ${tag}`;
  await phone.fill('#chat-text', words); await phone.getByRole('button', { name: 'Send message' }).click();
  const line = desk.locator('li', { hasText: words }).last();
  await line.waitFor();
  await line.getByRole('button', { name: /^More/ }).click(); await desk.getByRole('button', { name: 'Fire' }).click();
  await phone.getByRole('button', { name: 'Fire, 1' }).waitFor();
  await line.getByRole('button', { name: /^More/ }).click(); await desk.getByRole('button', { name: 'Reply' }).click();
  await desk.fill('#chat-text', `agreed about the ${tag}`); await desk.keyboard.press('Enter');
  await phone.locator('li', { hasText: `agreed about the ${tag}` }).last().waitFor();
  await desk.getByRole('group', { name: 'Chat room' }).getByRole('button').nth(1).click();
  await desk.getByText(words, { exact: true }).waitFor({ state: 'detached' });
});
await check('chat: muting a fan hides them, and it can be undone', async () => {
  await desk.getByRole('button', { name: 'Everyone' }).click();
  await desk.locator('li', { hasText: `lovely over, ${tag}` }).first().getByRole('button', { name: /^More/ }).click();
  await desk.getByRole('button', { name: /^Mute / }).click();
  assert.equal(await desk.locator('li', { hasText: `lovely over, ${tag}` }).count(), await desk.locator('li', { hasText: `agreed about the ${tag}` }).count());
  await desk.getByRole('button', { name: /^Unmute/ }).click();
  await desk.locator('li', { hasText: `lovely over, ${tag}` }).first().waitFor();
});
await check('predict: a call is saved', async () => {
  await desk.locator('#side-predict').click();
  const box = desk.getByRole('button', { name: /Predict 6 to 10 runs/ });
  await desk.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /Predict 6 to 10/.test(b.textContent) && !b.disabled), null, { timeout: 40000 });
  await box.click(); await desk.getByText('Your call', { exact: true }).first().waitFor();
});
await check('a forgotten password: the recovery code lets you back in', async () => {
  await phone.getByRole('button', { name: /^Your account/ }).click(); await phone.getByRole('button', { name: 'Log out', exact: true }).click();
  await phone.getByRole('button', { name: 'Log in', exact: true }).click(); await phone.getByRole('button', { name: 'Forgot your password?' }).click();
  await phone.fill('#auth-email', mail('a')); await phone.fill('#auth-code', phone.code); await phone.fill('#auth-password', `${pass}-new`);
  await phone.getByRole('button', { name: 'Set new password' }).click(); await phone.getByRole('button', { name: 'I’ve saved it' }).click();
});
await check('offline: the scorecard still opens', async () => {
  await phone.locator('#bar-card').click(); await phone.context().setOffline(true);
  await phone.locator('[data-conn="offline"]:visible').first().waitFor(); assert.ok(await phone.getByRole('table').first().isVisible());
  await phone.context().setOffline(false); await live(phone);
});
await check('accounts can be deleted', async () => {
  for (const [p, w] of [[phone, `${pass}-new`], [desk, pass]]) {
    await p.getByRole('button', { name: /^Your account/ }).click(); await p.getByText('Delete account', { exact: true }).click();
    await p.fill('#acc-del-pass', w); await p.getByRole('button', { name: 'Delete my account' }).click();
    await p.getByRole('button', { name: 'Log in', exact: true }).waitFor();
  }
});
for (const [name, w, h] of [['phone on its side', 844, 390], ['tablet', 820, 1180]]) await check(`${name}: ground and feed are both in view`, async () => {
  const p = await person(w, h);
  await p.goto(`${BASE}/match/demo`); await live(p); await fits(p, name);
  const [g, f] = await Promise.all(['svg[aria-label^="Ground view"]', '#live-panel'].map((s) => p.locator(s).first().boundingBox()));
  assert.ok(g && f && g.x + g.width <= f.x + 1, 'not side by side'); assert.ok(g.y + g.height * 0.9 <= h - 40, `the ground ends at ${Math.round(g.y + g.height)} of ${h}`); assert.ok((await p.getByRole('region', { name: 'Scoreboard' }).boundingBox()).y < h / 2, 'the score is off the screen');
  await p.context().close();
});
await check('no script errors on any page', async () => assert.deepEqual(errors, []));
await browser.close();
console.log(`\n${passed} passed, ${failed} failed against ${BASE}`);
process.exit(failed ? 1 : 0);
