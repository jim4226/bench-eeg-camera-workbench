// Optional browser test. All HTTP requests resolve to local files.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { buildDemo } = require('../scripts/export-demo.cjs');
const root = path.resolve(__dirname, '..', 'web');

async function checkPortable(browser) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-replay-'));
  const file = path.join(dir, 'Portable record.html');
  try {
    fs.writeFileSync(file, buildDemo(), { flag: 'wx' });
    for (const width of [375, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 850 }, offline: true });
      try {
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        page.on('request', req => { if (!req.url().startsWith('file:')) errors.push(req.url()); });
        page.on('websocket', ws => errors.push(ws.url()));
        await page.goto(pathToFileURL(file).href + (width === 375 ? '?live=1' : ''));
        await page.locator('#demo-badge').waitFor({ timeout: 5000 });
        const entries = page.locator('#commits .commit');
        const initial = await entries.count();
        for (const [score, expected] of [[20, 'challenged'], [50, 'proposed'], [85, 'merged']]) {
          await page.locator('[data-score="' + score + '"]').click();
          assert.equal(await entries.first().locator('.tag').textContent(), expected);
        }
        await page.locator('#ask-input').fill('Which changes are in the log?');
        await page.locator('#ask-send').click();
        await page.locator('#answer').waitFor({ timeout: 3000 });
        assert.equal(await entries.count(), initial + 3);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        assert.deepEqual(errors, []);
        console.log('Portable record with networking off passed at ' + width + 'px');
      } finally {
        await ctx.close();
      }
    }
  } finally {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
}

async function run() {
  const browser = await chromium.launch(process.env.CHROME_PATH ?
    { executablePath: process.env.CHROME_PATH } : {});
  try {
    for (const width of [375, 1280]) {
      const ctx = await browser.newContext({ viewport: { width, height: 850 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
      await ctx.routeWebSocket(/.*/, ws => {
        errors.push('Unexpected socket on static host');
        ws.close();
      });
      await ctx.route('**/*', route => {
        const url = new URL(route.request().url());
        const name = url.pathname === '/project' ? 'project.html' : url.pathname.replace(/^\/static\//, '');
        const file = path.resolve(root, name);
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || url.hostname !== 'record.netlify.app') {
          errors.push('Unexpected network request: ' + url.pathname);
          return route.abort();
        }
        return route.fulfill({ path: file });
      });
      await page.goto('https://record.netlify.app/project');
      await page.locator('#demo-badge').waitFor({ timeout: 5000 });
      assert.match(await page.locator('#demo-badge').innerText(), /simulated bench/i);
      const firstStatus = page.locator('#commits .tag').first();
      for (const [score, status] of [[20, 'challenged'], [50, 'proposed'], [85, 'merged']]) {
        await page.locator('[data-score="' + score + '"]').click();
        assert.equal(await firstStatus.textContent(), status);
        assert.match(await page.locator('#demo-result').textContent(), new RegExp(status, 'i'));
      }
      const logSize = await page.locator('#commits .commit').count();
      await page.locator('#ask-input').fill('Which changes are in the log?');
      await page.locator('#ask-send').click();
      await page.locator('#answer').waitFor({ timeout: 3000 });
      assert.equal(await page.locator('#commits .commit').count(), logSize, 'Question mutated history');
      const statuses = await page.evaluate(async () => {
        const responses = [];
        for (const [override_effort, flagged] of [[34, false], [35, false], [64, false], [65, false], [10, true]]) {
          const r = await fetch('/api/agent', {
            method: 'POST', body: JSON.stringify({ message: 'test', override_effort, flagged }),
          });
          const data = await r.json();
          responses.push([data.contribution.status, data.agent.acted]);
        }
        return responses;
      });
      assert.deepEqual(statuses, [['challenged', false], ['proposed', false],
        ['proposed', false], ['merged', true], ['merged', true]]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.deepEqual(errors, []);
      console.log('Static project record passed at ' + width + 'px');
      await ctx.close();
    }
    await checkPortable(browser);
    // On a live HTTPS bench, never show sample controls. Exercise the real
    // page scripts with a controlled project API and WebSocket on loopback.
    const ctx = await browser.newContext();
    const live = await ctx.newPage();
    const errors = [];
    const requests = [];
    const sockets = [];
    live.on('pageerror', e => errors.push(e.message));
    const project = { name: 'Local bench', description: 'Testing live mode', variants: [], stats: {} };
    await ctx.routeWebSocket(/.*/, ws => {
      sockets.push(ws.url());
      ws.send(JSON.stringify({ type: 'project', project }));
    });
    await ctx.route('**/*', route => {
      const { pathname } = new URL(route.request().url());
      if (pathname.startsWith('/api/')) {
        requests.push(pathname);
        return route.fulfill({ json: pathname === '/api/project' ? project : { agent: { text: 'Test reply' } } });
      }
      const file = path.resolve(root, pathname === '/project' ? 'project.html' : pathname.replace(/^\/static\//, ''));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
      return route.fulfill({ path: file });
    });
    await live.goto('https://127.0.0.1:8000/project?live=1');
    await live.getByText('Local bench', { exact: true }).waitFor({ timeout: 3000 });
    assert.equal(await live.locator('#demo-experiment').isVisible(), false);
    await live.locator('#ask-input').fill('Check that the service answers');
    await live.locator('#ask-send').click();
    await live.getByText('Test reply', { exact: true }).waitFor({ timeout: 3000 });
    assert.deepEqual(requests, ['/api/project', '/api/agent']);
    assert.deepEqual(sockets, ['wss://127.0.0.1:8000/ws']);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log('Live HTTPS transport passed with mocked API and socket');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
