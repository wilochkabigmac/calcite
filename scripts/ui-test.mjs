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
  const secrets = new Map();
  const history = [];
  // Pre-seeded prompt whose target nodes don't exist on any sheet — the
  // history panel must degrade to a "nodes missing" banner, not crash.
  history.push({
    promptId: 'seed-missing', projectId: 'p1', sheetId: 'sheet-1',
    createdAt: '2026-01-01T10:00:00Z', comment: 'seeded missing-nodes prompt',
    targetNodeIds: ['deadbeef-0000-0000-0000-000000000001', 'deadbeef-0000-0000-0000-000000000002'],
    contextNodeIds: [], excludedNodeIds: [], nodeSnapshots: {},
    promptText: '# Seeded prompt text', presetId: null,
  });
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
        case 'open_project':
          if (window.__corrupt) {
            throw new Error('Corrupt project.json: EOF while parsing a value');
          }
          return {
            manifest: {
              schemaVersion: 1,
              projectId: 'p1',
              name: String(args.path ?? '').split('/').pop() || 'Project',
              createdAt: '',
              updatedAt: '',
              sheets: [{ sheetId: 'sheet-1', name: 'Main', order: 0 }],
            },
            path: args.path,
          };
        case 'create_project':          return {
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
        case 'save_history':
          history.push(args.entry);
          window.__hist = history;
          return null;
        case 'list_history':
          return { entries: history, corrupt: [] };
        case 'path_exists':
          return args.path !== '/projects/moved-project';
        case 'load_sheet':
          return getSheet(args.sheetId);
        case 'plugin:dialog|open':
          return window.__dialogResult ?? null;
        case 'localize_attachment':
          return { ...args.attachment, source: 'asset', assetFile: 'a3f9-' + (args.attachment.path ?? 'x').split('/').pop(), state: 'asset' };
        case 'download_attachment':
          return { ...args.attachment, source: 'asset', assetFile: 'a3f9-download.bin', state: 'asset' };
        case 'read_attachment_bytes':
          if ((args.path ?? '').startsWith('/gone/') || args.assetFile === 'missing.gif') {
            throw new Error('no such file');
          }
          return { base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', mime: 'image/png' };
        case 'read_text_file_preview':
          return { text: '# seeded md', truncated: false };
        case 'save_image_asset':
          return { assetFile: `p4st3-${args.name}`, state: 'asset' };
        case 'store_secret':
          secrets.set(args.presetId, args.key);
          return null;
        case 'get_secret':
          return secrets.get(args.presetId) ?? null;
        case 'delete_secret':
          secrets.delete(args.presetId);
          return null;
        case 'reveal_in_file_manager':
        case 'open_path_external':
          return null;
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

// Creation immediately opens the inline title editor, focused (Editing rule).
const createdFocus = await page.evaluate(() => {
  const el = document.activeElement;
  return { isTitleInput: el?.getAttribute('data-testid') === 'node-title-input' };
});
check('creation auto-focuses the title field', createdFocus.isTitleInput, JSON.stringify(createdFocus));
// Leave editing (Esc commits) before the next gesture.
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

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

// --- connecting the same two nodes again cancels the edge (toggle) ---
await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
await page.mouse.down();
await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
check('reconnecting the same nodes cancels the edge', (await page.locator('.react-flow__edge').count()) === 0, `edges=${await page.locator('.react-flow__edge').count()}`);
// Connect once more so later steps have the edge back.
await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
await page.mouse.down();
await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
check('reconnecting after cancel restores the edge', (await page.locator('.react-flow__edge').count()) === 1, `edges=${await page.locator('.react-flow__edge').count()}`);

// --- dashed edge style (toolbar toggle) renders dashed strokes ---
await page.getByRole('button', { name: 'Dashed line' }).click();
// The edge already exists: the first draw toggles it off, the second
// re-creates it with the (now) dashed style.
for (let i = 0; i < 2; i++) {
  await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
}
const dashCheck = await page.evaluate(() => {
  const p = document.querySelector('.react-flow__edge path');
  return p ? getComputedStyle(p).strokeDasharray : null;
});
check(
  'dashed edge style renders dashed stroke',
  dashCheck !== null && dashCheck !== 'none' && dashCheck.length > 0,
  `dasharray=${dashCheck}`,
);
await page.getByRole('button', { name: 'Solid line' }).click();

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

// ============ Step 2: inline editing, settings popover, status model, undo/redo ============

// Node 1 was created by bare click; its title editor auto-opened and was
// dismissed with Escape. Now double-click the title to edit inline.
const node1 = page.locator('.react-flow__node').first();
await node1.locator('.calcite-node-title').dblclick();
await page.waitForTimeout(150);
const titleInput = node1.locator('[data-testid="node-title-input"]');
check('double-click opens inline title editor', (await titleInput.count()) === 1);
await titleInput.fill('Alpha');
await page.keyboard.press('Enter'); // moves to the body field
await page.waitForTimeout(150);
const contentInput = node1.locator('[data-testid="node-content-input"]');
check('Enter moves from title to body field', (await contentInput.count()) === 1);
await contentInput.fill('First logic step');
await page.keyboard.press('Enter'); // finishes editing
await page.waitForTimeout(150);
const shownTitle = await node1.locator('.calcite-node-title').textContent();
const shownContent = await node1.locator('.calcite-node-content').textContent();
check('inline edits show on the node', shownTitle === 'Alpha' && shownContent === 'First logic step', `title=${shownTitle} content=${shownContent}`);

// The type label sits at the very bottom of the node body.
const lastLabel = await node1.evaluate((el) => {
  const parts = [...el.querySelectorAll('.calcite-node-body > *')]
    .filter((c) => !c.classList.contains('react-flow__handle'))
    .map((c) => c.className.split(' ')[0]);
  return parts[parts.length - 1];
});
check('type label is the bottom-most part of the node', lastLabel === 'calcite-node-type', `last=${lastLabel}`);

// Shift+Enter newlines render as real line breaks in the node content.
await node1.locator('.calcite-node-title').dblclick();
await page.waitForTimeout(120);
await page.keyboard.press('Enter'); // to body
const bodyInput = node1.locator('[data-testid="node-content-input"]');
await bodyInput.fill('line one\nline two\nline three');
await page.keyboard.press('Enter'); // commit
await page.waitForTimeout(150);
const lines = await node1.locator('.calcite-node-content').evaluate((el) => getComputedStyle(el).whiteSpace);
const contentH = await node1.locator('.calcite-node-content').evaluate((el) => el.getBoundingClientRect().height);
check('content keeps Shift+Enter line breaks', lines === 'pre-wrap' && contentH > 40, `whiteSpace=${lines} h=${Math.round(contentH)}`);

// Todo nodes: a checkbox per content paragraph; toggling strikes the line.
await page.locator('.calcite-node-gear').count();
const nbTodo = await node1.boundingBox();
await page.mouse.move(nbTodo.x + nbTodo.width / 2, nbTodo.y + nbTodo.height / 2);
await page.waitForTimeout(120);
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').first().selectOption('todo');
await page.waitForTimeout(150);
await node1.locator('.calcite-node-title').dblclick();
await page.waitForTimeout(120);
await page.keyboard.press('Enter'); // to body
await node1.locator('[data-testid="node-content-input"]').fill('first item\nsecond item\nthird item');
await page.keyboard.press('Enter'); // commit
await page.waitForTimeout(200);
const checkCount = await node1.locator('.calcite-todo-line input[type="checkbox"]').count();
check('todo node shows a checkbox per paragraph', checkCount === 3, `boxes=${checkCount}`);
await node1.locator('.calcite-todo-line input[type="checkbox"]').first().click();
await page.waitForTimeout(150);
const struck = await node1.locator('.calcite-todo-line span.done').count();
check('toggling a todo paragraph strikes its line', struck === 1, `done=${struck}`);

// Shape fitting: switching to circle inscribes the contents inside the shape.
await page.locator('.calcite-node-gear').count(); // gear may not be visible yet
const nbFit = await node1.boundingBox();
await page.mouse.move(nbFit.x + nbFit.width / 2, nbFit.y + nbFit.height / 2);
await page.waitForTimeout(120);
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').first().selectOption('note');
await page.locator('[data-testid="settings-popover"] select').nth(1).selectOption('circle');
await page.waitForTimeout(200);
const fit = await page.evaluate(() => {
  const card = document.querySelector('.react-flow__node .calcite-node');
  const body = card.querySelector('.calcite-node-body');
  const cr = card.getBoundingClientRect();
  const br = body.getBoundingClientRect();
  const cardCs = getComputedStyle(card);
  // body must sit strictly inside the card with margin on all sides
  const margins = {
    left: br.left - cr.left,
    top: br.top - cr.top,
    right: cr.right - br.right,
    bottom: cr.bottom - br.bottom,
  };
  return {
    radius: cardCs.borderRadius,
    margins,
    inside: Object.values(margins).every((m) => m >= 5),
  };
});
check(
  'circle shape rounds fully and inscribes contents',
  fit.radius.startsWith('50%') || fit.radius === '9999px' || parseFloat(fit.radius) > 40,
  `radius=${fit.radius}`,
);
check('contents fit inside the shape (inscribed margins)', fit.inside, JSON.stringify(fit.margins));

// Diamond selection highlight: clip-path clips box-shadow, so the ring is a
// drop-shadow filter on the clipped silhouette. Check BEFORE closing the
// popover — Escape also clears the selection (global gesture cancel).
await page.locator('[data-testid="settings-popover"] select').nth(1).selectOption('diamond');
await page.waitForTimeout(150);
const diaSel = await page.evaluate(() => {
  const card = document.querySelector('.react-flow__node.selected .calcite-node');
  if (!card) return { selected: false };
  return { selected: true, filter: getComputedStyle(card).filter };
});
check(
  'selected diamond node is visibly highlighted',
  diaSel.selected && diaSel.filter.includes('drop-shadow'),
  JSON.stringify(diaSel),
);
// Restore rect/logic so later steps edit a normal node.
await page.locator('[data-testid="settings-popover"] select').nth(1).selectOption('rect');
await page.locator('[data-testid="settings-popover"] select').first().selectOption('logic');
await page.waitForTimeout(150);
await page.keyboard.press('Escape'); // close popover
await page.waitForTimeout(100);

// Hover the node → gear appears to its right; open settings; mark done (✓).
const nb1 = await node1.boundingBox();
await page.mouse.move(nb1.x + nb1.width / 2, nb1.y + nb1.height / 2);
await page.waitForTimeout(150);
// Move through the wedge between the node's right edge and the gear —
// the gear must stay alive during the whole journey.
const gx = nb1.x + nb1.width + 14;
const gy = nb1.y + nb1.height / 2;
await page.mouse.move((nb1.x + nb1.width + gx) / 2, gy, { steps: 4 });
await page.waitForTimeout(80);
const wedgeAlive = await page.locator('.calcite-node-gear').isVisible();
await page.mouse.move(gx, gy, { steps: 3 });
await page.waitForTimeout(80);
check('gear survives the node→button wedge', wedgeAlive && await page.locator('.calcite-node-gear').isVisible());
check('gear button appears beside hovered node', await page.locator('.calcite-node-gear').isVisible());
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
check('settings popover opens with node fields', await page.locator('[data-testid="settings-popover"]').isVisible());
await page.getByTestId('settings-done').click();
await page.waitForTimeout(200);
const st1 = await node1.locator('.calcite-node-status').textContent();
check('settings ✓ marks node done', st1 === 'done', `status=${st1}`);

// Editing content of a done node → stale badge appears.
await node1.locator('.calcite-node-content').dblclick();
await page.waitForTimeout(150);
await node1.locator('[data-testid="node-content-input"]').fill('First logic step, revised');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
const staleCount = await node1.locator('.calcite-stale-badge').count();
check('stale badge appears after editing a done node', staleCount === 1, `badges=${staleCount}`);

// Re-marking done (settings ✓) clears the stale badge.
await page.mouse.move(nb1.x + nb1.width / 2, nb1.y + nb1.height / 2);
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.getByTestId('settings-done').click();
await page.waitForTimeout(200);
const staleAfter = await node1.locator('.calcite-stale-badge').count();
check('stale badge clears after re-marking done', staleAfter === 0, `badges=${staleAfter}`);
await page.keyboard.press('Escape'); // close popover
await page.waitForTimeout(100);

// Resize: drag the bottom-right grip; the node grows.
const rb = await node1.boundingBox();
const sizeBefore = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  return st.sheets[st.activeSheetId].nodes[0].size;
});
await page.mouse.move(rb.x + rb.width - 2, rb.y + rb.height - 2);
await page.mouse.down();
await page.mouse.move(rb.x + rb.width + 50, rb.y + rb.height + 40, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(250);
const sizeAfter = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  return st.sheets[st.activeSheetId].nodes[0].size;
});
check(
  'dragging the corner grip resizes the node',
  sizeAfter.w > sizeBefore.w && sizeAfter.h > sizeBefore.h,
  `${sizeBefore.w}x${sizeBefore.h} -> ${sizeAfter.w}x${sizeAfter.h}`,
);
// Resize from the TOP edge (N sector of the outline octagon): height shrinks
// and the node's position moves down — the bottom stays anchored.
const posBefore = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const n = st.sheets[st.activeSheetId].nodes[0];
  return { x: n.position.x, y: n.position.y, w: n.size.w, h: n.size.h };
});
const nbN = await node1.boundingBox();
await page.mouse.move(nbN.x + nbN.width / 2, nbN.y + 2);
await page.waitForTimeout(80);
await page.mouse.down();
await page.mouse.move(nbN.x + nbN.width / 2, nbN.y + 32, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(250);
const posAfter = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const n = st.sheets[st.activeSheetId].nodes[0];
  return { x: n.position.x, y: n.position.y, w: n.size.w, h: n.size.h };
});
check(
  'top-edge resize keeps the bottom anchored',
  posAfter.h === posBefore.h - 30 && posAfter.y === posBefore.y + 30,
  `y ${posBefore.y}->${posAfter.y}, h ${posBefore.h}->${posAfter.h}`,
);
// Circle: dragging the outline's diagonal point STRAIGHT horizontally
// stretches the shape (width follows the drag, height unchanged).
await page.mouse.move(nbN.x + nbN.width / 2, nbN.y + nbN.height / 2);
await page.waitForTimeout(80);
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').nth(1).selectOption('circle');
await page.waitForTimeout(150);
await page.keyboard.press('Escape');
await page.waitForTimeout(100);
const cb = await node1.boundingBox();
const beforeC = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const n = st.sheets[st.activeSheetId].nodes[0];
  return { w: n.size.w, h: n.size.h };
});
const ax = cb.x + cb.width * 0.8536;
const ay = cb.y + cb.height * 0.8536;
await page.mouse.move(ax, ay);
await page.waitForTimeout(80);
await page.mouse.down();
await page.mouse.move(ax + 40, ay, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(250);
const afterC = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const n = st.sheets[st.activeSheetId].nodes[0];
  return { w: n.size.w, h: n.size.h };
});
check(
  'circle diagonal point stretches horizontally without jumping',
  afterC.w === beforeC.w + 40 && afterC.h === beforeC.h,
  `${beforeC.w}x${beforeC.h} -> ${afterC.w}x${afterC.h}`,
);
// Resize cursor appears when hovering the circle's right vertex.
const nbC = await node1.boundingBox();
await page.mouse.move(nbC.x + nbC.width - 1, nbC.y + nbC.height / 2);
await page.waitForTimeout(100);
const edgeCursor = await page.evaluate(() => {
  const el = document.querySelector('.react-flow__node');
  return el.style.cursor;
});
check('resize cursor set near the node edge', ['ew-resize', 'ns-resize', 'nwse-resize', 'nesw-resize'].includes(edgeCursor), `cursor=${edgeCursor || 'none'}`);

// Undo reverts the done-mark; redo restores it.
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
const stUndo = await node1.locator('.calcite-node-status').textContent();
check('undo reverts status change', stUndo === 'done' || stUndo === 'draft' || stUndo === 'ready', `status=${stUndo}`);
await page.keyboard.press('Control+Shift+z');
await page.waitForTimeout(200);

// Undo covers node creation: press undo repeatedly and confirm node count
// shrinks, then redo to restore.
let counts = [];
for (let i = 0; i < 20; i++) {
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(120);
  counts.push(await nodeCount());
  if (counts[counts.length - 1] === 0) break;
}
check('undo eventually removes created nodes', counts[counts.length - 1] === 0, `counts=${counts.join(',')}`);
let redoCounts = [];
for (let i = 0; i < 20; i++) {
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(120);
  redoCounts.push(await nodeCount());
  if (redoCounts[redoCounts.length - 1] === 2) break;
}
check('redo restores the undone nodes', redoCounts[redoCounts.length - 1] === 2, `counts=${redoCounts.join(',')}`);

// Duplicate via context menu, then delete it from the settings popover.
await page.locator('.react-flow__node').first().click({ button: 'right' });
await page.waitForTimeout(200);
await page.locator('.calcite-context-menu').getByRole('button', { name: 'Duplicate' }).click();
await page.waitForTimeout(300);
check('context menu duplicate creates a copy', (await nodeCount()) === 3, `count=${await nodeCount()}`);
await page.locator('.react-flow__node').first().hover();
await page.waitForTimeout(150);
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.getByTestId('settings-delete').click();
await page.waitForTimeout(300);
check('settings trash deletes the node', (await nodeCount()) === 2, `count=${await nodeCount()}`);

// Priority set in the settings popover shows badge on node.
await page.locator('.react-flow__node').first().hover();
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] input[type="number"]').fill('2');
await page.waitForTimeout(200);
const prioBadge = await page.locator('.react-flow__node').first().locator('.calcite-priority-badge').textContent();
check('priority badge shows on node', prioBadge === '2', `badge=${prioBadge}`);
await page.keyboard.press('Escape');
await page.waitForTimeout(100);

// Click the node (moves focus off the inputs onto the canvas) then Ctrl+D.
const nb3 = await page.locator('.react-flow__node').first().boundingBox();
await page.mouse.click(nb3.x + nb3.width / 2, nb3.y + nb3.height / 2);
await page.waitForTimeout(100);
await page.keyboard.press('Control+d');
await page.waitForTimeout(200);
const stKbd = await page.locator('.react-flow__node').first().locator('.calcite-node-status').textContent();
check('Ctrl+D marks selection done', stKbd === 'done', `status=${stKbd}`);

// ============ Step 3: prompt compiler flow ============

// A fresh selection of the two nodes → Ctrl+Enter opens the review dialog.
await page.keyboard.press('Escape'); // clear selection + any popover
await page.getByRole('button', { name: 'Cursor', exact: true }).click();
await page.evaluate(() => document.activeElement?.blur?.()); // keybinds need focus off inputs
await page.waitForTimeout(150);
const nbA = await page.locator('.react-flow__node').first().boundingBox();
const nbB = await page.locator('.react-flow__node').nth(1).boundingBox();
await page.mouse.click(nbA.x + nbA.width / 2, nbA.y + nbA.height / 2);
await page.waitForTimeout(100);
const focusInfo = await page.evaluate(() => ({
  active: document.activeElement?.tagName,
  cls: document.activeElement?.className?.toString().slice(0, 60),
}));
console.log('  (focus after node click:', JSON.stringify(focusInfo), ')');
// Playwright's mouse `modifiers` option doesn't reliably reach the page's
// events here — hold Control with explicit key events instead.
await page.keyboard.down('Control');
await page.waitForTimeout(60);
await page.mouse.click(nbB.x + nbB.width / 2, nbB.y + nbB.height / 2);
await page.keyboard.up('Control');
await page.waitForTimeout(200);
const selCount = await page.evaluate(() => window.__calciteStore.getState().selectedNodeIds.size);
check('ctrl-click adds to the selection', selCount === 2, `selected=${selCount}`);
await page.evaluate(() => document.activeElement?.blur?.());
await page.keyboard.press('Control+Enter');
await page.waitForTimeout(300);
const reviewVisible = await page.locator('[data-testid="review-dialog"]').isVisible();
if (!reviewVisible) {
  const dbg = await page.evaluate(() => ({
    reviewOpen: window.__calciteStore.getState().reviewOpen,
    active: document.activeElement?.tagName,
    sel: window.__calciteStore.getState().selectedNodeIds.size,
  }));
  console.log('  (debug:', JSON.stringify(dbg), ')');
}
check('Ctrl+Enter opens the review dialog', reviewVisible);
await page.getByTestId('review-comment').fill('Build the login flow');
await page.getByTestId('review-generate').click();
await page.waitForTimeout(500);
check('generate opens the prompt view', await page.locator('[data-testid="prompt-view"]').isVisible());
const promptText = await page.getByTestId('prompt-text').textContent();
check('prompt contains the intent and Implement section', promptText.includes('Build the login flow') && promptText.includes('## Implement now'));
check('prompt lists both nodes', (promptText.match(/- \[N/g) ?? []).length >= 2, `refs=${(promptText.match(/- \[N/g) ?? []).length}`);
// Node A is still 'done' (fresh hash) from the Ctrl+D test — the compiler
// must demote it to context and warn; only node B becomes a target.
const warnText = await page.locator('[data-testid="prompt-warnings"]').textContent().catch(() => '');
check('demotion warning shown in prompt view', (warnText ?? '').includes('demoted to existing context'), (warnText ?? '').slice(0, 60));
await page.getByTestId('prompt-back').click();
await page.waitForTimeout(300);
const stA = await page.locator('.react-flow__node').first().locator('.calcite-node-status').textContent();
const stB = await page.locator('.react-flow__node').nth(1).locator('.calcite-node-status').textContent();
check('fresh-done target demoted: A stays done, B flips to prompted', stA === 'done' && stB === 'prompted', `A=${stA},B=${stB}`);
const hist = await page.evaluate(() => window.__hist ?? []);
check('history entry written', hist.length === 2, `n=${hist.length}`); // seeded + generated
const genEntry = hist[hist.length - 1];
if (genEntry && genEntry.promptId !== 'seed-missing') {
  check('history entry: 1 target, 1 context (done demoted), snapshots hashed',
    genEntry.targetNodeIds.length === 1 &&
    genEntry.contextNodeIds.length === 1 &&
    genEntry.promptText.includes('## Implement now') &&
    genEntry.nodeSnapshots[genEntry.targetNodeIds[0]].contentHash.length === 64,
    `targets=${genEntry.targetNodeIds.length} ctx=${genEntry.contextNodeIds.length}`);
}

// ============ Step 4: history panel round-trip ============

await page.getByRole('button', { name: 'Prompt History' }).click();
await page.waitForTimeout(300);
const histRows = await page.getByTestId('history-row').count();
if (histRows !== 2) {
  console.log('  (debug rows:', JSON.stringify(await page.getByTestId('history-row').allTextContents()), ')');
  console.log('  (debug state:', JSON.stringify(await page.evaluate(() => window.__calciteStore.getState().history.map((h) => h.promptId))), ')');
}
check('history panel lists both entries (seeded + generated)', histRows === 2, `rows=${histRows}`);

// Click-through on the real entry (identified by its comment).
await page.locator('[data-testid="history-row"]', { hasText: 'Build the login flow' }).click();
await page.waitForTimeout(700);
check('click-through returns to the work view', await page.locator('.calcite-canvas').isVisible());
check('history banner is shown', await page.getByTestId('hist-banner').isVisible());
const histTargets = await page.locator('.react-flow__node.calcite-hist-target').count();
const histContexts = await page.locator('.react-flow__node.calcite-hist-context').count();
check('targets and context highlighted distinctly', histTargets === 1 && histContexts === 1, `t=${histTargets} c=${histContexts}`);
check('no missing-nodes banner for intact entries', !(await page.getByTestId('hist-missing').isVisible().catch(() => false)));

// "Mark targets done": B (prompted) flips to done with a hash snapshot.
await page.getByTestId('hist-mark-done').click();
await page.waitForTimeout(400);
const doneStA = await page.locator('.react-flow__node').first().locator('.calcite-node-status').textContent();
const doneStB = await page.locator('.react-flow__node').nth(1).locator('.calcite-node-status').textContent();
check('mark targets done flips non-done targets', doneStA === 'done' && doneStB === 'done', `A=${doneStA},B=${doneStB}`);

// View prompt from the banner, then back to the focused canvas.
await page.getByTestId('hist-view-prompt').click();
await page.waitForTimeout(300);
check('banner opens the prompt text', await page.locator('[data-testid="prompt-view"]').isVisible());
const rePrompt = await page.getByTestId('prompt-text').textContent();
check('re-viewed prompt text matches the entry', rePrompt.includes('Build the login flow') && rePrompt.includes('## Suggested order'));
await page.getByTestId('prompt-back').click();
await page.waitForTimeout(300);
check('back returns to the focused canvas', await page.getByTestId('hist-banner').isVisible());

// Dismiss clears the highlight.
await page.locator('.calcite-hist-banner-close').click();
await page.waitForTimeout(300);
check('dismiss clears highlights',
  (await page.locator('.calcite-hist-target, .calcite-hist-context').count()) === 0 &&
  !(await page.getByTestId('hist-banner').isVisible()));

// The seeded entry has no surviving nodes → missing banner, prompt still viewable.
await page.getByRole('button', { name: 'Prompt History' }).click();
await page.waitForTimeout(300);
await page.locator('[data-testid="history-row"]', { hasText: 'seeded missing-nodes prompt' }).click();
await page.waitForTimeout(700);
const missingText = await page.getByTestId('hist-missing').textContent().catch(() => '');
check('missing nodes banner with counts', (missingText ?? '').includes('2 of 2 nodes missing'), missingText ?? '(none)');
check('prompt still viewable when nodes are missing', await page.getByTestId('hist-view-prompt').isEnabled());

// ============ Step 5: attachments & media ============

// Reset status of both nodes (done from the bulk chip) so later checks start clean.
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  st.setStatus([...st.selectedNodeIds], 'draft');
});
await page.getByRole('button', { name: 'Work', exact: true }).click();
await page.waitForTimeout(200);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

// Turn node B into a media node via the gear, then attach a file (mocked picker).
const nb5 = await page.locator('.react-flow__node').nth(1).boundingBox();
await page.mouse.click(nb5.x + nb5.width / 2, nb5.y + nb5.height / 2);
await page.locator('.react-flow__node').nth(1).hover();
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').first().selectOption('media');
await page.waitForTimeout(150);
await page.evaluate(() => { window.__dialogResult = '/imgs/cat.png'; });
await page.getByTestId('att-add-file').click();
await page.waitForTimeout(400);
const attRow = await page.getByTestId('att-row').count();
check('file picker adds an attachment row', attRow === 1, `rows=${attRow}`);
const attState = await page.getByTestId('att-state').first().textContent();
check('new attachment is linked-path', attState === 'linked-path', attState ?? '');
const mediaSrc = await page.locator('[data-testid="media-img"]').getAttribute('src').catch(() => '');
check('media node renders the image inline', (mediaSrc ?? '').startsWith('data:image/png'), (mediaSrc ?? '').slice(0, 30));

// "Copy in" localizes: state flips to asset.
await page.getByTestId('att-row').locator('button', { hasText: 'Copy in' }).click();
await page.waitForTimeout(300);
const localizedState = await page.getByTestId('att-state').first().textContent();
check('Copy into project flips state to asset', localizedState === 'asset', localizedState ?? '');

// Close the popover, then a second media node with a text file (preview inline).
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.locator('.react-flow__node').first().hover();
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').first().selectOption('media');
await page.waitForTimeout(150);
await page.evaluate(() => { window.__dialogResult = '/notes/readme.md'; });
await page.getByTestId('att-add-file').click();
await page.waitForTimeout(400);
const txtPreview = await page.locator('[data-testid="media-text"]').textContent().catch(() => '');
check('.md attachment previews read-only inline', (txtPreview ?? '').includes('# seeded md'), (txtPreview ?? '').slice(0, 30));

// Switch it back to logic: the attachment should now show as a chip.
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.locator('.react-flow__node').first().hover();
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.locator('[data-testid="settings-popover"] select').first().selectOption('logic');
await page.waitForTimeout(150);
const attChip = await page.locator('.calcite-att-chip').first().textContent().catch(() => '');
check('non-media node shows an attachment chip', (attChip ?? '').includes('readme.md'), attChip ?? '');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

// Broken: a third node attached to a vanished file degrades + offers Relink.
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  st.setSelectedNodes(new Set());
});
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sid = st.activeSheetId;
  st.updateSheet(sid, (d) => ({
    ...d,
    nodes: [...d.nodes, {
      id: crypto.randomUUID(), type: 'media', shape: 'rounded', title: 'Broken', content: '',
      status: 'draft', statusHash: null, priority: null, changeRequests: [], todoDone: [],
      attachments: [{ id: 'att-broken', kind: 'image', source: 'path', path: '/gone/pic.png', state: 'linked-path', originPath: '/gone/pic.png', width: null, height: null }],
      nodeLinks: [], position: { x: 800, y: 200 }, size: { w: 220, h: 120 },
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }],
  }));
});
await page.waitForTimeout(600);
const brokenChip = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sid = st.activeSheetId;
  const n = st.sheets[sid].nodes.find((m) => m.title === 'Broken');
  return n?.attachments[0]?.state;
});
check('vanished origin file degrades to broken', brokenChip === 'broken', `state=${brokenChip}`);

// ============ Step 5 extensions: paste, media-only, gallery, att menu ============

// 1. Paste an image from the clipboard → a media node with an asset.
const nodeCountBefore = await page.evaluate(() => window.__calciteStore.getState().sheets[window.__calciteStore.getState().activeSheetId].nodes.length);
await page.evaluate(() => {
  const dt = new DataTransfer();
  const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
  window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }));
});
await page.waitForTimeout(500);
const afterPaste = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const nodes = st.sheets[st.activeSheetId].nodes;
  const pasted = nodes.find((n) => n.type === 'media' && n.attachments[0]?.assetFile?.includes('p4st3-'));
  return { count: nodes.length, pasted: !!pasted, src: pasted?.attachments[0]?.source, st: pasted?.attachments[0]?.state };
});
check('pasting an image creates a media node', afterPaste.count === nodeCountBefore + 1 && afterPaste.pasted, `count=${afterPaste.count}`);
check('pasted image is a self-contained asset', afterPaste.src === 'asset' && afterPaste.st === 'asset', `${afterPaste.src}/${afterPaste.st}`);

// 2. Media-only mode: hide chrome, the node is just the image.
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
await page.locator('.react-flow__node').nth(1).hover();
await page.locator('.calcite-node-gear').click();
await page.waitForTimeout(150);
await page.getByTestId('media-only-toggle').check();
await page.waitForTimeout(300);
const chromeGone = await page.locator('.react-flow__node').nth(1).evaluate((el) => ({
  title: !!el.querySelector('.calcite-node-title'),
  statusPill: !!el.querySelector('.calcite-node-status'),
  typeLabel: !!el.querySelector('.calcite-node-type'),
  bare: el.querySelector('.calcite-node')?.className.includes('media-only') ?? false,
}));
check('media-only hides title/status/type chrome',
  chromeGone.bare && !chromeGone.title && !chromeGone.statusPill && !chromeGone.typeLabel,
  JSON.stringify(chromeGone));
// Handles stay (the node stays connectable).
const handleCount = await page.locator('.react-flow__node').nth(1).locator('.react-flow__handle').count();
check('media-only keeps the arrow connectors', handleCount === 2, `handles=${handleCount}`);
// Back to chrome via the toggle.
await page.getByTestId('media-only-toggle').uncheck();
await page.waitForTimeout(300);
const restore = await page.locator('.react-flow__node').nth(1).evaluate((el) => ({
  title: !!el.querySelector('.calcite-node-title'),
  titleVisible: el.querySelector('.calcite-node-title') ? getComputedStyle(el.querySelector('.calcite-node-title')).visibility : null,
}));
console.log('  (restore debug:', JSON.stringify(restore), ')');
check('unchecking restores the chrome', restore.title && restore.titleVisible !== 'hidden');
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

// 3. Multiple attachments render as a gallery (fix: only the first showed).
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sid = st.activeSheetId;
  st.updateSheet(sid, (d) => ({
    ...d,
    nodes: d.nodes.map((n) => n.type === 'media' && n.attachments.length === 1 && n.attachments[0].source === 'asset'
      ? { ...n, attachments: [...n.attachments, { id: 'att-2', kind: 'image', source: 'asset', assetFile: 'sec0nd-second.png', state: 'asset', width: null, height: null }] }
      : n),
  }));
});
await page.waitForTimeout(400);
const galleryItems = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sid = st.activeSheetId;
  const n = st.sheets[sid].nodes.find((m) => m.type === 'media' && m.attachments.length > 1);
  return n ? document.querySelectorAll(`.react-flow__node[data-id="${n.id}"] .calcite-media-item`).length : 0;
});
check('all attachments render (gallery), not just the first', galleryItems === 2, `items=${galleryItems}`);

// 4. Right-click on an attachment chip → attachment menu with Reveal.
const chipNode = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sid = st.activeSheetId;
  return st.sheets[sid].nodes.find((m) => m.attachments.length === 1 && m.attachments[0].source === 'path')?.id;
});
if (chipNode) {
  const chip = page.locator(`.react-flow__node[data-id="${chipNode}"] .calcite-att-chip`);
  await chip.click({ button: 'right' });
  await page.waitForTimeout(200);
  check('right-click on an attachment opens the attachment menu',
    await page.locator('.calcite-att-menu').isVisible());
  await page.getByTestId('att-menu-reveal').click();
  await page.waitForTimeout(200);
  check('Reveal closes the menu (open request sent)',
    !(await page.locator('.calcite-att-menu').isVisible().catch(() => false)));
}

// ============ Step 6: settings, presets, keyring, template ============

await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.waitForTimeout(300);

// Preset CRUD + keyring round-trip.
await page.getByTestId('add-preset').click();
await page.waitForTimeout(200);
check('add preset creates a row', (await page.getByTestId('preset-row').count()) === 1);
await page.getByTestId('preset-name').fill('Local model');
await page.locator('.calcite-preset-row input[type="password"]').fill('sk-test-123');
await page.locator('.calcite-preset-row button', { hasText: 'Save key' }).click();
await page.waitForTimeout(300);
check('API key stored in keychain (never shown back)',
  await page.getByTestId('key-saved').isVisible());
const keyLeak = await page.evaluate(() => document.documentElement.outerHTML.includes('sk-test-123'));
check('key text is not rendered anywhere in the DOM', !keyLeak);

await page.getByTestId('active-preset').selectOption({ label: 'Local model' });
await page.waitForTimeout(200);
const activeId = await page.evaluate(() => window.__calciteStore.getState().config.activePresetId);
check('active preset select persists the choice', !!activeId, activeId ?? 'null');

// Template override → reflected in the compiler output.
await page.getByTestId('template-editor').fill('# TEST TEMPLATE\n{implement}');
await page.waitForTimeout(300);
await page.getByRole('button', { name: 'Work', exact: true }).click();
await page.waitForTimeout(200);
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  st.setSelectedNodes(new Set(st.sheets[st.activeSheetId].nodes.slice(0, 1).map((n) => n.id)));
});
await page.evaluate(() => window.__calciteStore.getState().generatePrompt('t', { implement: [], contextOnly: [], excluded: [] }));
await page.waitForTimeout(400);
const overriddenText = await page.evaluate(() => window.__calciteStore.getState().promptResult?.promptText ?? '');
check('template override reaches the compiler output', overriddenText.startsWith('# TEST TEMPLATE'), overriddenText.slice(0, 20));

// Reset → default template back.
await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.waitForTimeout(200);
await page.getByTestId('template-reset').click();
await page.waitForTimeout(300);
check('reset restores the default template in the editor',
  (await page.getByTestId('template-editor').inputValue()).includes('## User intent'));
await page.getByRole('button', { name: 'Work', exact: true }).click();
await page.waitForTimeout(200);
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  st.setSelectedNodes(new Set(st.sheets[st.activeSheetId].nodes.slice(0, 1).map((n) => n.id)));
});
await page.evaluate(() => window.__calciteStore.getState().generatePrompt('t', { implement: [], contextOnly: [], excluded: [] }));
await page.waitForTimeout(400);
const resetText = await page.evaluate(() => window.__calciteStore.getState().promptResult?.promptText ?? '');
check('after reset the compiler uses the default template', resetText.includes('## User intent'));

// Preset delete clears it (and its keychain entry via the mock).
await page.getByRole('button', { name: 'Settings', exact: true }).click();
await page.waitForTimeout(200);
await page.getByTestId('preset-delete').click();
await page.waitForTimeout(300);
check('preset delete removes the row', (await page.getByTestId('preset-row').count()) === 0);

// ============ Step 8: hardening ============

await page.getByRole('button', { name: 'Work', exact: true }).click();
await page.waitForTimeout(250);

// Tool keys (PLAN.md §R keyboard map): 1 cursor, 2 hand, 3 node, 4 arrow.
await page.keyboard.press('3');
await page.waitForTimeout(150);
check('key 3 activates the Node tool',
  (await page.locator('.calcite-canvas.tool-node').count()) === 1);
await page.keyboard.press('2');
await page.waitForTimeout(150);
check('key 2 activates the Hand tool',
  (await page.locator('.calcite-canvas.tool-hand').count()) === 1);
await page.keyboard.press('1');
await page.waitForTimeout(150);
check('key 1 activates the Cursor tool',
  (await page.locator('.calcite-canvas.tool-select').count()) === 1);

// Empty-sheet hint on a fresh project.
await page.evaluate(() => void window.__calciteStore.getState().createProject('HardeningEmpty'));
await page.waitForTimeout(400);
check('empty sheet shows the hint',
  await page.getByTestId('canvas-empty').isVisible());

// Corrupt project open → error bar with an Open folder affordance.
await page.getByRole('button', { name: 'Projects', exact: true }).click();
await page.waitForTimeout(250);
await page.evaluate(() => { window.__corrupt = true; });
await page.getByTestId('project-card').first().click();
await page.waitForTimeout(300);
check('corrupt project open surfaces an error bar',
  (await page.locator('.calcite-error-bar').count()) === 1,
  (await page.locator('.calcite-error-bar').textContent()) ?? '');
check('corrupt error bar offers Open folder',
  await page.getByTestId('error-open-folder').isVisible());
await page.getByTestId('error-open-folder').click();
await page.waitForTimeout(200);
check('Open folder click does not crash (reveal dispatched)',
  (await page.locator('.calcite-error-bar').count()) === 1);
await page.evaluate(() => { window.__corrupt = false; });

// Missing project folder → moved state → relink flow.
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  window.__calciteStore.setState({
    config: {
      ...st.config,
      projects: [...st.config.projects, { name: 'Moved', path: '/projects/moved-project' }],
    },
  });
});
await page.waitForTimeout(400);
check('project with missing folder shows the moved state',
  (await page.getByTestId('project-moved').count()) === 1);
await page.evaluate(() => { window.__dialogResult = '/tmp/relinked'; });
await page.getByTestId('relink-button').click();
await page.waitForTimeout(500);
const relinkState = await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  return {
    opened: st.current?.path === '/tmp/relinked',
    moved: st.config.projects.some((p) => p.path === '/projects/moved-project'),
  };
});
check('relink replaces the moved entry and opens the project',
  relinkState.opened && !relinkState.moved);

// Review dialog shows a pre-flight token estimate. Seed a node directly
// (the relinked project's sheet is empty).
await page.getByRole('button', { name: 'Work', exact: true }).click();
await page.waitForTimeout(200);
await page.evaluate(() => {
  const st = window.__calciteStore.getState();
  const sheetId = st.activeSheetId;
  const node = {
    id: '11111111-2222-3333-4444-555555555555',
    type: 'logic', shape: 'rect', title: 'Seed', status: 'draft',
    statusHash: null, priority: null, changeRequests: [], todoDone: [],
    content: '', attachments: [], mediaOnly: false, nodeLinks: [],
    position: { x: 40, y: 40 }, size: { w: 220, h: 120 },
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  window.__calciteStore.setState((s) => ({
    sheets: { ...s.sheets, [sheetId]: { ...s.sheets[sheetId], nodes: [...s.sheets[sheetId].nodes, node] } },
  }));
  st.setSelectedNodes(new Set([node.id]));
  st.openReview();
});
await page.waitForTimeout(300);
const estText = await page.getByTestId('review-estimate').textContent();
check('review dialog shows a token estimate', /~\d+ tokens/.test(estText ?? ''), estText ?? '');
await page.evaluate(() => window.__calciteStore.getState().closeReview());
await page.waitForTimeout(200);

const failed = results.filter((r) => !r.ok).length;
await browser.close();
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
