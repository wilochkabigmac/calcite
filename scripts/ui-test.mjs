// Headless UI test: mocks the Tauri backend, drives the real canvas, and
// verifies the interaction model from PLAN.md (node/arrow creation, tools).
// Run with the dev server up:  node scripts/ui-test.mjs
import { chromium } from 'playwright-core';

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
}

const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

page.on('console', (m) => {
  if (m.type() === 'error' && !m.text().includes('ResizeObserver')) {
    console.log('  [console.error]', m.text().slice(0, 200));
  }
});

// Mock the Tauri IPC bridge so the frontend runs unmodified in a browser.
await page.addInitScript(() => {
  const sheets = {};
  const getSheet = (id) =>
    (sheets[id] ??= {
      schemaVersion: 1,
      sheetId: id,
      projectId: 'p1',
      name: 'Main',
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [],
      edges: [],
    });
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    invoke: async (cmd, args = {}) => {
      switch (cmd) {
        case 'load_config':
          return {
            schemaVersion: 1,
            theme: 'dark',
            projects: [],
            defaultRoot: '/tmp',
            activePresetId: null,
            promptTemplateOverride: null,
            presets: [],
          };
        case 'default_projects_root':
          return '/tmp';
        case 'list_recent_projects':
          return [];
        case 'create_project':
          return {
            manifest: {
              schemaVersion: 1,
              projectId: 'p1',
              name: args.name,
              createdAt: '',
              updatedAt: '',
              sheets: [{ sheetId: 'sheet-1', name: 'Main', order: 0 }],
            },
            path: '/tmp/' + args.name,
          };
        case 'save_config':
        case 'save_manifest':
        case 'save_sheet':
          return null;
        case 'load_sheet':
          return getSheet(args.sheetId);
        default:
          throw new Error('unmocked command: ' + cmd);
      }
    },
    transformCallback: (cb) => cb,
  };
});

await page.goto('http://localhost:1420/');

// --- create a project through the UI ---
await page.getByRole('button', { name: 'Projects' }).click();
await page.getByRole('button', { name: '+ New project' }).click();
await page.getByPlaceholder('My project').fill('Test');
await page.getByRole('button', { name: 'Create', exact: true }).click();
await page.waitForSelector('.react-flow', { timeout: 5000 });
check('work view opens after project creation', true);

const nodeCount = () => page.locator('.react-flow__node').count();

// --- node creation: bare click with Node tool ---
await page.getByRole('button', { name: 'Node tool' }).click();
await page.mouse.click(640, 400);
await page.waitForTimeout(300);
check('bare click with Node tool creates a node', (await nodeCount()) === 1, `count=${await nodeCount()}`);

// --- node creation: drag to size ---
await page.mouse.move(400, 300);
await page.mouse.down();
await page.mouse.move(600, 420, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
check('drag with Node tool creates a second node', (await nodeCount()) === 2, `count=${await nodeCount()}`);

// --- arrow creation: drag from node to node ---
const first = page.locator('.react-flow__node').first();
const second = page.locator('.react-flow__node').nth(1);
await page.getByRole('button', { name: 'Arrow tool' }).click();
const fBox = await first.boundingBox();
const sBox = await second.boundingBox();
await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
await page.mouse.down();
await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
check('arrow drag connects the two nodes', (await page.locator('.react-flow__edge').count()) === 1, `edges=${await page.locator('.react-flow__edge').count()}`);

// --- marquee selection in Cursor mode ---
await page.getByRole('button', { name: 'Cursor' }).click();
await page.mouse.click(950, 650); // clear selection
const selBefore = await page.locator('.react-flow__node.selected').count();
// marquee covering node1 (≈600,400) and node2 (≈400,300 area from drag)
await page.mouse.move(350, 250);
await page.mouse.down();
await page.mouse.move(700, 480, { steps: 8 });
await page.waitForTimeout(100);
await page.mouse.up();
await page.waitForTimeout(300);
const selAfter = await page.locator('.react-flow__node.selected').count();
check('marquee selects nodes in Cursor mode', selAfter > selBefore, `before=${selBefore} after=${selAfter}`);

// --- marquee precision: only the partially overlapping node ---
await page.mouse.click(950, 650); // clear
await page.waitForTimeout(150);
// tiny marquee whose corner barely overlaps node1's rect (600,400)
await page.mouse.move(580, 380);
await page.mouse.down();
await page.mouse.move(640, 430, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(250);
const n1Sel = await page.locator('.react-flow__node.selected').count();
check('partial-overlap marquee selects exactly that node', n1Sel === 1, `selected=${n1Sel}`);

// --- marquee over empty canvas selects nothing ---
await page.mouse.click(950, 650); // clear
await page.waitForTimeout(150);
await page.mouse.move(850, 550);
await page.mouse.down();
await page.mouse.move(1000, 700, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(250);
const emptySel = await page.locator('.react-flow__node.selected').count();
check('marquee over empty area selects nothing', emptySel === 0, `selected=${emptySel}`);

// --- bare click on empty canvas clears selection ---
await page.mouse.move(350, 250);
await page.mouse.down();
await page.mouse.move(700, 480, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(200);
const selMid = await page.locator('.react-flow__node.selected').count();
await page.mouse.click(900, 620);
await page.waitForTimeout(250);
const selEnd = await page.locator('.react-flow__node.selected').count();
check('bare click on empty canvas clears selection', selMid > 0 && selEnd === 0, `${selMid} -> ${selEnd}`);

// --- LMB drag on empty canvas must NOT pan in Cursor mode ---
const vpBefore = await page.evaluate(() => getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
await page.mouse.click(950, 650); // clear selection
await page.mouse.move(200, 200);
await page.mouse.down();
await page.mouse.move(400, 300, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(200);
const vpAfter = await page.evaluate(() => getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
check('LMB drag on empty canvas does not pan (Cursor mode)', vpBefore === vpAfter, `${vpBefore} -> ${vpAfter}`);

// --- MMB drag pans in any mode ---
await page.mouse.move(700, 300);
await page.mouse.down({ button: 'middle' });
await page.mouse.move(850, 380, { steps: 5 });
await page.mouse.up({ button: 'middle' });
await page.waitForTimeout(200);
const vpPan = await page.evaluate(() => getComputedStyle(document.querySelector('.react-flow__viewport')).transform);
check('MMB drag pans the canvas', vpAfter !== vpPan);

// --- sheet switching ---
await page.locator('.calcite-tab-add').click();
await page.waitForTimeout(400);
check('adding a sheet switches to it (empty canvas)', (await nodeCount()) === 0, `count=${await nodeCount()}`);
check('second tab is active', (await page.locator('.calcite-tab.active').count()) === 1 && (await page.locator('.calcite-tab.active .calcite-tab-name').textContent()) === 'Sheet 2');
await page.locator('.calcite-tab').first().click();
await page.waitForTimeout(400);
check('switching back to first sheet restores its nodes', (await nodeCount()) === 2, `count=${await nodeCount()}`);
await page.locator('.calcite-tab').nth(1).click();
await page.waitForTimeout(300);
await page.locator('.calcite-tab').first().click();
await page.waitForTimeout(300);

// --- selected nodes are visibly highlighted (accent border + ring) ---
await page.getByRole('button', { name: 'Cursor' }).click();
const nb = await page.locator('.react-flow__node').first().boundingBox();
await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2);
await page.waitForTimeout(250);
const hl = await page.evaluate(() => {
  const el = document.querySelector('.react-flow__node.selected .calcite-node');
  if (!el) return { found: false };
  const cs = getComputedStyle(el);
  return { found: true, shadow: cs.boxShadow !== 'none', border: cs.borderColor };
});
check('selected node is visibly highlighted', hl.found && hl.shadow, JSON.stringify(hl));

const failed = results.filter((r) => !r.ok).length;
await browser.close();
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
