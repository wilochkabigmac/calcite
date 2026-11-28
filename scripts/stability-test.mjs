// Stability test: nodes must stay VISIBLE over time (the "disappearing nodes"
// bug — RF hides unmeasured nodes; identity churn resets measurement).
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));

await page.addInitScript(() => {
  const sheets = {};
  const getSheet = (id) =>
    (sheets[id] ??= { schemaVersion: 1, sheetId: id, projectId: 'p1', name: 'Main', viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] });
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    invoke: async (cmd, args = {}) => {
      switch (cmd) {
        case 'load_config': return { schemaVersion: 1, theme: 'dark', projects: [], defaultRoot: '/tmp', activePresetId: null, promptTemplateOverride: null, presets: [] };
        case 'default_projects_root': return '/tmp';
        case 'list_recent_projects': return [];
        case 'create_project': return { manifest: { schemaVersion: 1, projectId: 'p1', name: args.name, createdAt: '', updatedAt: '', sheets: [{ sheetId: 'sheet-1', name: 'Main', order: 0 }] }, path: '/tmp/' + args.name };
        case 'save_config': case 'save_manifest': return null;
        case 'save_sheet': return null;
        case 'load_sheet': return getSheet(args.sheetId);
        default: throw new Error('unmocked: ' + cmd);
      }
    },
    transformCallback: (cb) => cb,
  };
});

await page.goto('http://localhost:1420/');
await page.getByRole('button', { name: 'Projects' }).click();
await page.getByRole('button', { name: '+ New project' }).click();
await page.getByPlaceholder('My project').fill('Stab');
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.waitForSelector('.react-flow');

// create 3 nodes
await page.getByRole('button', { name: 'Node tool' }).click();
await page.mouse.click(500, 300);
await page.mouse.click(700, 500);
await page.mouse.click(400, 600);
await page.waitForTimeout(500);

// sample visibility 12 times over ~3.5s, no interaction
let failures = 0;
for (let i = 0; i < 12; i++) {
  const s = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.react-flow__node')];
    return nodes.map((n) => {
      const cs = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      return { v: cs.visibility, o: +cs.opacity, w: r.width, h: r.height };
    });
  });
  const bad = s.filter((x) => x.v === 'hidden' || x.w === 0 || x.h === 0);
  if (s.length !== 3 || bad.length) {
    failures++;
    console.log(`sample ${i}: nodes=${s.length} bad=${JSON.stringify(bad)}`);
  }
  await page.waitForTimeout(300);
}
console.log(failures === 0 ? 'PASS idle visibility stable (12 samples)' : `FAIL idle: ${failures}/12 samples bad`);

// now interact: marquee + node drag, then re-check visibility
await page.getByRole('button', { name: 'Cursor' }).click();
await page.mouse.move(350, 250);
await page.mouse.down();
await page.mouse.move(800, 650, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(200);
await page.mouse.click(950, 650); // clear selection

// drag one node
const n1 = await page.locator('.react-flow__node').first().boundingBox();
await page.mouse.move(n1.x + 30, n1.y + 10);
await page.mouse.down();
await page.mouse.move(n1.x + 130, n1.y + 110, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(500);

let postFailures = 0;
for (let i = 0; i < 8; i++) {
  const s = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.react-flow__node')];
    return nodes.map((n) => {
      const cs = getComputedStyle(n);
      const r = n.getBoundingClientRect();
      return { v: cs.visibility, w: r.width, h: r.height };
    });
  });
  const bad = s.filter((x) => x.v === 'hidden' || x.w === 0 || x.h === 0);
  if (s.length !== 3 || bad.length) postFailures++;
  await page.waitForTimeout(300);
}
console.log(postFailures === 0 ? 'PASS visibility stable after interactions (8 samples)' : `FAIL post-interaction: ${postFailures}/8 samples bad`);

await browser.close();
