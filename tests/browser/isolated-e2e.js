// Real-browser check of isolated tool mode (not part of `npm test`).
// Needs Playwright + Chromium:  NODE_PATH=$(npm root -g) node tests/browser/isolated-e2e.js
// Seeds a probe tool through the app's own Store, runs apps/run.html with the
// sandbox flag on and off, and prints what the tool could and could not reach.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = require('path').resolve(__dirname, '../..');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, s) => {
  const f = path.join(ROOT, 'www', decodeURIComponent(q.url.split('?')[0]));
  fs.readFile(f, (e, d) => { if (e) { s.statusCode = 404; s.end(); } else { s.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream'); s.end(d); } });
}).listen(0, async () => {
  const base = 'http://localhost:' + srv.address().port;
  const tool = `<h1>probe</h1><script>
(async () => {
  const r = {}; const t = (k, fn) => { try { r[k] = String(fn()); } catch (e) { r[k] = 'THROWS ' + e.name; } };
  t('parent', () => parent.document.title); t('bridge', () => parent.androidBridge); t('cap', () => parent.Capacitor.Plugins);
  t('ls', () => localStorage.length); r.origin = location.origin;
  r.isNative = String(Phone.isNative); r.hasControl = typeof Phone.control; r.setBl = typeof Phone.control.setBlocklist;
  r.fs = typeof Phone.fs.read; r.keys = typeof Keys.get;
  try { await Store.ns('_apps').get('files'); r.shellNs = 'OPEN'; } catch (e) { r.shellNs = 'blocked: ' + e.message.slice(0, 40); }
  try { await Phone.control.tap(1, 1); r.tap = 'ran'; } catch (e) { r.tap = 'denied: ' + e.message.slice(0, 50); }
  try { await Net.call('nope', '/x'); r.net = 'ran'; } catch (e) { r.net = 'err: ' + e.message.slice(0, 50); }
  const db = Store.ns('probe'); await db.set('n', 1); r.n = await db.update('n', 0, v => v + 1);
  r.services = JSON.stringify(Net.services().slice(0, 3));
  r.leak = JSON.stringify(SERVICES).includes('AIza');
  await db.set('report', r);
})();
<\/script>`;
  const b = await chromium.launch(); const ctx = await b.newContext(); const pg = await ctx.newPage();
  const errs = []; pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(base + '/index.html'); await pg.waitForTimeout(500);
  const id = 'probe1';
  async function runWith(isolated) {
    await pg.goto(base + '/index.html');
    await pg.evaluate(async ({ id, tool, isolated }) => {
      await Store.__ns('_apps').set('files', [{ id, name: 'probe.html', type: 'file', html: tool, added: Date.now() }]);
      await Store.__ns('_shell').set('isolatedTools', isolated);
      await Store.ns('probe').del('report');
    }, { id, tool, isolated });
    await pg.goto(base + '/apps/run.html?id=' + id);
    await pg.waitForTimeout(2500);
    await pg.goto(base + '/index.html');
    return pg.evaluate(() => Store.ns('probe').get('report'));
  }
  const iso = await runWith(true);
  const plain = await runWith(false);
  console.log('ISOLATED', JSON.stringify(iso, null, 1)); console.log('PLAIN', JSON.stringify(plain, null, 1)); console.log('ERRS', errs);
  await b.close(); srv.close();
});
