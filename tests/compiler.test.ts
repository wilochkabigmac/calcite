import { describe, expect, it } from 'vitest';
import { compilePrompt, shortId, estimateTokens, DEFAULT_TEMPLATE } from '../src/compiler/compilePrompt';
import type { CalciteNode, CalciteEdge, Config, ProjectMeta, PromptEntry, SheetFile } from '../src/types';
import { newCalciteNode, contentHashOf } from '../src/types';

// ---- fixtures ----

function node(partial: Partial<CalciteNode> & { id: string; title?: string }): CalciteNode {
  return { ...newCalciteNode({ x: 0, y: 0 }), id: partial.id, ...partial } as CalciteNode;
}

function edge(source: string, target: string, edgeType = 'depends-on'): CalciteEdge {
  return {
    id: `e-${source}-${target}-${edgeType}`,
    source, target, edgeType,
    path: 'curved', label: '', style: 'solid',
  };
}

const project = (): ProjectMeta => ({
  manifest: {
    schemaVersion: 1,
    projectId: 'proj-1',
    name: 'Test',
    createdAt: '',
    updatedAt: '',
    sheets: [
      { sheetId: 'sheet-1', name: 'Main', order: 0 },
      { sheetId: 'sheet-2', name: 'Specs', order: 1 },
    ],
  },
  path: '/tmp/test',
});

const config = (): Config => ({
  schemaVersion: 1,
  theme: 'dark',
  projects: [],
  defaultRoot: '/tmp',
  activeSheetId: null,
  activePresetId: null,
  promptTemplateOverride: null,
  presets: [],
} as Config);

function sheet(nodes: CalciteNode[], edges: CalciteEdge[] = []): SheetFile {
  return {
    schemaVersion: 1, sheetId: 'sheet-1', projectId: 'proj-1',
    name: 'Main', viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges,
  };
}

const compile = (s: SheetFile, sel: string[], extra: Partial<Parameters<typeof compilePrompt>[0]> = {}) =>
  compilePrompt({ selection: sel, sheet: s, project: project(), config: config(), ...extra });

describe('shortId', () => {
  it('prefixes N to the first 4 UUID chars (dashes stripped)', () => {
    expect(shortId('a3f9c123-1111-2222-3333-444444444444')).toBe('Na3f9');
  });
});

describe('estimateTokens', () => {
  it('approximates chars/4', () => {
    expect(estimateTokens('x'.repeat(100))).toBe(25);
  });
});

describe('targets', () => {
  it('selection becomes Implement-now targets', () => {
    const s = sheet([node({ id: 'a1', title: 'Alpha' })]);
    const r = compile(s, ['a1']);
    expect(r.targets.map((t) => t.id)).toEqual(['a1']);
    expect(r.promptText).toContain('## Implement now');
    expect(r.promptText).toContain('"Alpha"');
  });

  it('demotes fresh done nodes to context (unless overridden)', () => {
    const n = node({ id: 'a1', title: 'Done node', status: 'done' });
    n.statusHash = contentHashOf(n.content);
    const s = sheet([n]);
    const r = compile(s, ['a1']);
    expect(r.targets).toEqual([]);
    expect(r.contexts.map((c) => c.node.id)).toEqual(['a1']);
    expect(r.warnings.join(' ')).toMatch(/demoted to existing context/);
  });

  it('duplicate-coverage warning when a prior prompt targeted the same fresh done node', () => {
    const n = node({ id: 'a1', title: 'Done node', status: 'done' });
    n.statusHash = contentHashOf(n.content);
    const s = sheet([n]);
    const prior: PromptEntry = {
      promptId: 'p1', projectId: 'proj-1', sheetId: 'sheet-1', createdAt: '',
      comment: '', targetNodeIds: ['a1'], contextNodeIds: [], excludedNodeIds: [],
      nodeSnapshots: { a1: { title: 'Done node', contentHash: n.statusHash } },
      promptText: '', presetId: null,
    };
    const r = compile(s, ['a1'], { priorPrompts: [prior] });
    expect(r.contexts.map((c) => c.node.id)).toEqual(['a1']);
    expect(r.warnings.join(' ')).toMatch(/prior prompt with unchanged content/);
  });

  it('stale done node stays scope-eligible with a warning', () => {
    const n = node({ id: 'a1', title: 'Stale node', status: 'done', content: 'revised!' });
    n.statusHash = contentHashOf('original'); // ≠ current content
    const s = sheet([n]);
    const r = compile(s, ['a1']);
    expect(r.targets.map((t) => t.id)).toEqual(['a1']);
    expect(r.warnings.join(' ')).toMatch(/stale/);
  });

  it('excluded nodes leave both targets and context', () => {
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
    ], [edge('a1', 'b2')]);
    const r = compile(s, ['a1', 'b2'], { excluded: ['b2'] });
    expect(r.targets.map((t) => t.id)).toEqual(['a1']);
    expect(r.excluded.map((t) => t.id)).toEqual(['b2']);
    expect(r.contexts).toEqual([]);
  });
});

describe('context walk', () => {
  it('walks transitive upstream edges and dedupes diamonds', () => {
    // diamond: a1 -> b2, a1 -> c3, both b2/c3 -> d4
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
      node({ id: 'c3', title: 'C' }),
      node({ id: 'd4', title: 'D' }),
    ], [edge('a1', 'b2'), edge('a1', 'c3'), edge('b2', 'd4'), edge('c3', 'd4')]);
    const r = compile(s, ['a1']);
    // upstream of a1: none; downstream: b2, c3, d4 (deduped via d4)
    expect(r.contexts.map((c) => c.node.id).sort()).toEqual(['b2', 'c3', 'd4']);
    expect(r.contexts.filter((c) => c.node.id === 'd4')).toHaveLength(1);
  });

  it('follows blocks edges upstream too', () => {
    const s = sheet([
      node({ id: 'a1' }),
      node({ id: 'b2' }),
    ], [edge('b2', 'a1', 'blocks')]);
    const r = compile(s, ['a1']);
    expect(r.contexts.map((c) => c.node.id)).toEqual(['b2']);
  });

  it('references edges are NOT walked', () => {
    const s = sheet([
      node({ id: 'a1' }),
      node({ id: 'b2' }),
    ], [edge('b2', 'a1', 'references')]);
    const r = compile(s, ['a1']);
    expect(r.contexts).toEqual([]);
  });

  it('includes cross-sheet nodeLinks as tagged context', () => {
    const linked = node({ id: 'f6e5', title: 'Spec node' });
    const other = sheet([linked]);
    other.sheetId = 'sheet-2';
    const s = sheet([
      { ...node({ id: 'a1', title: 'A' }), nodeLinks: [{ type: 'node-ref', sheetId: 'sheet-2', nodeId: 'f6e5', title: 'Spec node' }] } as CalciteNode,
    ]);
    const r = compile(s, ['a1'], { allSheets: { 'sheet-2': other } });
    const ctx = r.contexts.find((c) => c.node.id === 'f6e5');
    expect(ctx).toBeTruthy();
    expect(ctx!.fromSheet).toBe('Specs');
    expect(r.promptText).toContain('from sheet Specs');
  });

  it('missing cross-sheet link target degrades to a warning', () => {
    const s = sheet([
      { ...node({ id: 'a1' }), nodeLinks: [{ type: 'node-ref', sheetId: 'sheet-2', nodeId: 'zzzz', title: 'Ghost' }] } as CalciteNode,
    ]);
    const r = compile(s, ['a1'], { allSheets: { 'sheet-2': sheet([]) } });
    expect(r.contexts).toEqual([]);
    expect(r.warnings.join(' ')).toMatch(/missing node/);
  });
});

describe('cycles', () => {
  it('emits a cycles section without failing', () => {
    const s = sheet([
      node({ id: 'a1' }),
      node({ id: 'b2' }),
    ], [edge('a1', 'b2'), edge('b2', 'a1')]);
    const r = compile(s, ['a1']);
    expect(r.promptText).toContain('## Cycles / ambiguities');
    expect(r.warnings.join(' ')).toMatch(/Cycles/);
  });
});

describe('rendering', () => {
  it('renders rework change requests as bullets', () => {
    const s = sheet([node({ id: 'a1', title: 'Rework node', status: 'rework', changeRequests: ['off-by-one', 'wrong color'] })]);
    const r = compile(s, ['a1']);
    expect(r.promptText).toContain('Change requests:');
    expect(r.promptText).toContain('- off-by-one');
    expect(r.promptText).toContain('- wrong color');
  });

  it('renders a suggested order only when priorities exist', () => {
    const s = sheet([
      node({ id: 'a1', title: 'A', priority: 2 }),
      node({ id: 'b2', title: 'B', priority: 1 }),
    ]);
    const r = compile(s, ['a1', 'b2']);
    const order = r.promptText.split('## Suggested order')[1].split('##')[0];
    const posA = order.indexOf('a1'), posB = order.indexOf('b2');
    expect(posB).toBeLessThan(posA); // priority 1 before 2
    expect(r.promptText).toContain('1. N');
  });

  it('shows "(no priorities or dependencies)" without priorities or dep edges', () => {
    const s = sheet([node({ id: 'a1' })]);
    const r = compile(s, ['a1']);
    expect(r.promptText).toContain('(no priorities or dependencies)');
  });

  it('derives a dependency-based suggested order when no priorities are set', () => {
    // App base context -> Implement X; Implement X -> Change A, Change B,
    // Implement Y; Change B blocks Implement Y. Order: X, then A/B, then Y.
    const s = sheet([
      { ...node({ id: 'x1', title: 'Implement X' }) },
      { ...node({ id: 'ca', title: 'Change A' }) },
      { ...node({ id: 'cb', title: 'Change B' }) },
      { ...node({ id: 'y1', title: 'Implement Y' }) },
    ], [
      edge('x1', 'ca'), edge('x1', 'cb'), edge('cb', 'y1'),
    ]);
    const r = compile(s, ['x1', 'ca', 'cb', 'y1']);
    const order = r.promptText.split('## Suggested order')[1].split('##')[0];
    const pos = (id: string) => order.indexOf(shortId(id));
    expect(pos('x1')).toBeLessThan(pos('ca'));
    expect(pos('x1')).toBeLessThan(pos('cb'));
    expect(pos('cb')).toBeLessThan(pos('y1'));
    expect(order).toContain(`(after ${shortId('cb')})`); // Y names its blocker
  });

  it('priorities win over the derived order', () => {
    const s = sheet([
      { ...node({ id: 'x1', title: 'X', priority: 2 }) },
      { ...node({ id: 'y1', title: 'Y', priority: 1 }) },
    ], [edge('x1', 'y1')]); // topo would put X first; priority 1 = Y first
    const r = compile(s, ['x1', 'y1']);
    const order = r.promptText.split('## Suggested order')[1].split('##')[0];
    expect(order.indexOf('y1')).toBeLessThan(order.indexOf('x1'));
    expect(order).toContain('(priority 1)');
  });

  it('uses the template override from config', () => {
    const cfg = { ...config(), promptTemplateOverride: '# ONLY THIS\n{implement}' };
    const s = sheet([node({ id: 'a1', title: 'A' })]);
    const r = compilePrompt({ selection: ['a1'], sheet: s, project: project(), config: cfg });
    expect(r.promptText.startsWith('# ONLY THIS')).toBe(true);
    expect(r.promptText).not.toContain('## User intent');
  });

  it('prefers the direct template argument over the config override', () => {
    const cfg = { ...config(), promptTemplateOverride: '# CONFIG' };
    const s = sheet([node({ id: 'a1' })]);
    const r = compilePrompt({ selection: ['a1'], sheet: s, project: project(), config: cfg, template: '# DIRECT\n{implement}' });
    expect(r.promptText.startsWith('# DIRECT')).toBe(true);
  });

  it('no silent truncation: big prompts stay complete with a warning', () => {
    const big = 'word '.repeat(20000); // ~100k chars ≈ 25k tokens
    const s = sheet([node({ id: 'a1', title: 'A', content: big })]);
    const r = compile(s, ['a1']);
    expect(r.promptText).toContain('word '.repeat(50)); // content survived
    expect(r.warnings.join(' ')).toMatch(/15000|tokens/);
  });

  it('renders relationships as direction-explicit prose', () => {
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
    ], [edge('a1', 'b2', 'blocks')]);
    const r = compile(s, ['a1']);
    // source blocks target
    expect(r.promptText).toContain(`- ${shortId('a1')} "A" blocks ${shortId('b2')} "B"`);
  });

  it('renders depends-on inverted: target depends on source', () => {
    // Edge drawn from prerequisite (a1) to dependent (b2).
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
    ], [edge('a1', 'b2', 'depends-on')]);
    const r = compile(s, ['a1']);
    expect(r.promptText).toContain(`- ${shortId('b2')} "B" depends on ${shortId('a1')} "A"`);
  });

  it('tags direct downstream dependents as acceptance criteria', () => {
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
      node({ id: 'c3', title: 'C' }),
    ], [edge('a1', 'b2'), edge('b2', 'c3')]);
    const r = compile(s, ['a1']);
    // b2 is a direct dependent of the target → tagged; c3 is transitive → not.
    expect(r.promptText).toMatch(new RegExp(`\\[${shortId('b2')}\\|logic\\|draft\\| acceptance criterion\\] "B"`));
    expect(r.promptText).not.toMatch(new RegExp(`\\[${shortId('c3')}\\|[^\\]]*acceptance criterion`));
  });

  it('is deterministic — same input, same bytes', () => {
    const s = sheet([
      node({ id: 'a1', title: 'A' }),
      node({ id: 'b2', title: 'B' }),
    ], [edge('a1', 'b2')]);
    const a = compile(s, ['a1']);
    const b = compile(s, ['a1']);
    expect(a.promptText).toBe(b.promptText);
    expect(a.promptText.length).toBeGreaterThan(50);
  });

  it('default template is the documented constant', () => {
    expect(DEFAULT_TEMPLATE).toContain('## User intent');
    expect(DEFAULT_TEMPLATE).toContain('## Constraints');
    expect(DEFAULT_TEMPLATE).toContain('{implement}');
    expect(DEFAULT_TEMPLATE).toContain('{context}');
  });
});
