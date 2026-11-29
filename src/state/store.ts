import { create } from 'zustand';
import type {
  CalciteNode,
  CalciteNodeType,
  Config,
  EdgePath,
  EdgeStyle,
  EdgeType,
  NodeShape,
  NodeStatus,
  ProjectMeta,
  SheetFile,
  Theme,
} from '../types';
import { contentHashOf, uuid } from '../types';
import type { PromptEntry } from '../types';
import { api } from '../io/api';
import { compilePrompt, type CompileResult } from '../compiler/compilePrompt';

// Zustand store: app shell state (PLAN.md §7 src/state).
// Sheets are cached in memory after first open; edits mark them dirty and a
// debounced writer persists them via `save_sheet` (atomic on the Rust side).

const SAVE_DEBOUNCE_MS = 400;

export type View = 'work' | 'projects' | 'history' | 'settings' | 'prompt';
export type Tool = 'select' | 'hand' | 'node' | 'arrow';

export interface NodeToolDefaults {
  type: CalciteNodeType;
  shape: NodeShape;
}

export interface ArrowToolDefaults {
  edgeType: EdgeType;
  path: EdgePath;
  style: EdgeStyle;
}

interface CalciteState {
  ready: boolean;
  config: Config;
  current: ProjectMeta | null;
  activeSheetId: string | null;
  sheets: Record<string, SheetFile>;
  error: string | null;

  view: View;
  tool: Tool;
  nodeTool: NodeToolDefaults;
  arrowTool: ArrowToolDefaults;

  selectedNodeIds: Set<string>;
  selectedEdgeId: string | null;
  // Inline editing session (PLAN.md §R Editing): double-click or node
  // creation starts it; Enter/Escape/outside click ends it.
  editingNode: { id: string; field: 'title' | 'content'; nonce: number } | null;

  // Prompt flow (Step 3): review dialog + compiled prompt view.
  reviewOpen: boolean;
  promptResult: CompileResult | null;

  setSelectedNodes: (ids: Set<string>) => void;
  setSelectedEdge: (id: string | null) => void;
  startEditing: (id: string, field?: 'title' | 'content') => void;
  stopEditing: () => void;

  openReview: () => void;
  closeReview: () => void;
  closePrompt: () => void;
  generatePrompt: (
    comment: string,
    groups: { implement: string[]; contextOnly: string[]; excluded: string[] },
  ) => Promise<void>;

  setView: (view: View) => void;
  setTool: (tool: Tool) => void;
  setNodeTool: (patch: Partial<NodeToolDefaults>) => void;
  setArrowTool: (patch: Partial<ArrowToolDefaults>) => void;

  init: () => Promise<void>;
  setError: (msg: string | null) => void;
  setTheme: (theme: Theme) => Promise<void>;
  createProject: (name: string) => Promise<void>;
  openProject: (path: string) => Promise<void>;
  closeProject: () => void;
  removeProject: (path: string) => Promise<void>;

  setActiveSheet: (sheetId: string) => Promise<void>;
  addSheet: () => Promise<void>;
  renameSheet: (sheetId: string, name: string) => Promise<void>;
  moveSheet: (sheetId: string, direction: -1 | 1) => Promise<void>;

  updateSheet: (
    sheetId: string,
    mutate: (draft: SheetFile) => SheetFile,
  ) => void;
  flushSheet: (sheetId: string) => Promise<void>;

  // Node actions (Step 2)
  updateNode: (id: string, patch: Partial<CalciteNode>) => void;
  setStatus: (ids: string[], status: NodeStatus) => void;
  markDone: (ids: string[]) => void;
  duplicateNodes: (ids: string[]) => void;
  deleteNodes: (ids: string[]) => void;

  // Undo/redo (snapshot-based per PLAN.md Step 2)
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

type GetState = () => CalciteState;

// --- undo/redo (snapshot-based, per PLAN.md Step 2) ---
interface UndoStore {
  undo: SheetFile[];
  redo: SheetFile[];
  lastPush: number;
}
const undoStacks = new Map<string, UndoStore>();
const UNDO_COALESCE_MS = 400;
const UNDO_CAP = 500;
let applyingHistory = false;

function pushUndo(before: SheetFile, stack: UndoStore) {
  const now = Date.now();
  if (now - stack.lastPush > UNDO_COALESCE_MS) {
    stack.undo.push(before);
    if (stack.undo.length > UNDO_CAP) stack.undo.shift();
    stack.redo = [];
  }
  stack.lastPush = now;
}

function scheduleSave(sheetId: string, get: GetState) {
  const prev = saveTimers.get(sheetId);
  if (prev) clearTimeout(prev);
  saveTimers.set(
    sheetId,
    setTimeout(() => {
      void get().flushSheet(sheetId);
    }, SAVE_DEBOUNCE_MS),
  );
}

export const useStore = create<CalciteState>((set, get) => ({
  ready: false,
  config: {
    schemaVersion: 1,
    theme: 'system',
    projects: [],
    defaultRoot: null,
    activePresetId: null,
    promptTemplateOverride: null,
    presets: [],
  },
  current: null,
  activeSheetId: null,
  sheets: {},
  error: null,

  view: 'work',
  tool: 'select',
  nodeTool: { type: 'logic', shape: 'rect' },
  arrowTool: { edgeType: 'depends-on', path: 'curved', style: 'solid' },

  selectedNodeIds: new Set<string>(),
  selectedEdgeId: null,
  editingNode: null,

  reviewOpen: false,
  promptResult: null,

  setSelectedNodes: (ids) => set({ selectedNodeIds: ids, selectedEdgeId: null }),
  setSelectedEdge: (id) => set({ selectedEdgeId: id, selectedNodeIds: new Set() }),
  startEditing: (id, field = 'title') =>
    set((s) => ({ editingNode: { id, field, nonce: (s.editingNode?.nonce ?? 0) + 1 } })),
  stopEditing: () => set({ editingNode: null }),

  openReview: () => set({ reviewOpen: true }),
  closeReview: () => set({ reviewOpen: false }),
  closePrompt: () => set({ view: 'work', promptResult: null }),

  generatePrompt: async (comment, groups) => {
    const st = get();
    if (!st.current || !st.activeSheetId) return;
    const sheet = st.sheets[st.activeSheetId];
    // Prior prompts of this project (for duplicate-coverage warnings).
    let priorPrompts: PromptEntry[] = [];
    try {
      const all = (await api.listHistory()) as PromptEntry[];
      priorPrompts = all.filter((p) => p.projectId === st.current!.manifest.projectId);
    } catch { /* history is optional for compiling */ }

    const result = compilePrompt({
      selection: [...st.selectedNodeIds],
      sheet,
      allSheets: st.sheets,
      project: st.current,
      config: st.config,
      comment,
      excluded: groups.excluded,
      implement: groups.implement,
      contextOnly: groups.contextOnly,
      priorPrompts,
    });
    if (!result.targets.length) {
      set({ error: 'No nodes to implement — check the review groups.' });
      return;
    }

    // History entry BEFORE the flip (records exactly what was sent).
    const targetIds = result.targets.map((t) => t.id);
    const contextIds = result.contexts.map((c) => c.node.id);
    const entry: PromptEntry = {
      promptId: uuid(),
      projectId: st.current.manifest.projectId,
      sheetId: st.activeSheetId,
      createdAt: new Date().toISOString(),
      comment,
      targetNodeIds: targetIds,
      contextNodeIds: contextIds,
      excludedNodeIds: groups.excluded,
      nodeSnapshots: Object.fromEntries(
        [...targetIds, ...contextIds].map((id) => {
          const n = sheet.nodes.find((m) => m.id === id);
          return [id, { title: n?.title ?? '', contentHash: n ? contentHashOf(n.content) : '' }];
        }),
      ),
      promptText: result.promptText,
      presetId: null,
    };

    set({ promptResult: result, view: 'prompt', reviewOpen: false });

    // Flip targets → prompted with a hash snapshot; persist.
    st.updateSheet(st.activeSheetId, (draft) => ({
      ...draft,
      nodes: draft.nodes.map((n) =>
        targetIds.includes(n.id)
          ? { ...n, status: 'prompted' as const, statusHash: contentHashOf(n.content), updatedAt: new Date().toISOString() }
          : n,
      ),
    }));
    await get().flushSheet(st.activeSheetId);

    try {
      await api.saveHistory(entry.promptId, entry);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  setView: (view) => set({ view }),
  setTool: (tool) => set({ tool }),
  setNodeTool: (patch) =>
    set((s) => ({ nodeTool: { ...s.nodeTool, ...patch } })),
  setArrowTool: (patch) =>
    set((s) => ({ arrowTool: { ...s.arrowTool, ...patch } })),

  init: async () => {
    try {
      const config = await api.loadConfig();
      const root = await api.defaultProjectsRoot();
      const withRoot = { ...config, defaultRoot: config.defaultRoot ?? root };
      set({ config: withRoot, ready: true });
    } catch (e) {
      set({ error: String(e), ready: true });
    }
  },

  setError: (msg) => set({ error: msg }),

  setTheme: async (theme) => {
    const config = { ...get().config, theme };
    set({ config });
    try {
      await api.saveConfig(config);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  createProject: async (name) => {
    const root = get().config.defaultRoot ?? '';
    const meta = await api.createProject(root, name);
    const config = {
      ...get().config,
      projects: [
        ...get().config.projects.filter((p) => p.path !== meta.path),
        { name: meta.manifest.name, path: meta.path },
      ],
    };
    set({ config, current: meta, sheets: {} });
    await api.saveConfig(config);
    await get().setActiveSheet(meta.manifest.sheets[0].sheetId);
  },

  openProject: async (path) => {
    const meta = await api.openProject(path);
    const config = {
      ...get().config,
      projects: [
        ...get().config.projects.filter((p) => p.path !== path),
        { name: meta.manifest.name, path },
      ],
    };
    set({ config, current: meta, sheets: {}, activeSheetId: null });
    await api.saveConfig(config);
    await get().setActiveSheet(meta.manifest.sheets[0].sheetId);
  },

  closeProject: () => set({ current: null, activeSheetId: null, sheets: {} }),

  removeProject: async (path) => {
    const config = {
      ...get().config,
      projects: get().config.projects.filter((p) => p.path !== path),
    };
    set({ config });
    await api.saveConfig(config);
  },

  setActiveSheet: async (sheetId) => {
    // Persist whatever is dirty before leaving it.
    const currentActive = get().activeSheetId;
    if (currentActive && currentActive !== sheetId) {
      await get().flushSheet(currentActive);
    }
    if (!get().sheets[sheetId]) {
      const sheet = await api.loadSheet(sheetId);
      set((s) => ({ sheets: { ...s.sheets, [sheetId]: sheet } }));
    }
    set({ activeSheetId: sheetId });
  },

  addSheet: async () => {
    const current = get().current;
    if (!current) return;
    const newSheetId = uuid();
    const manifest = {
      ...current.manifest,
      sheets: [
        ...current.manifest.sheets,
        {
          sheetId: newSheetId,
          name: `Sheet ${current.manifest.sheets.length + 1}`,
          order: current.manifest.sheets.length,
        },
      ],
    };
    const next = { ...current, manifest };
    set({ current: next });
    await api.saveManifest(manifest);
    // The sheet file must exist before switching to it — load_sheet reads
    // sheets/<sheetId>.json. (Root cause of "sheet switching stopped
    // working": manifest was saved without the sheet file.)
    await api.saveSheet(newSheetId, {
      schemaVersion: 1,
      sheetId: newSheetId,
      projectId: manifest.projectId,
      name: manifest.sheets[manifest.sheets.length - 1].name,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [],
      edges: [],
    });
    await get().setActiveSheet(newSheetId);
  },

  renameSheet: async (sheetId, name) => {
    const current = get().current;
    if (!current || !name.trim()) return;
    const manifest = {
      ...current.manifest,
      sheets: current.manifest.sheets.map((s) =>
        s.sheetId === sheetId ? { ...s, name: name.trim() } : s,
      ),
    };
    set((st) => {
      const sheet = st.sheets[sheetId];
      return {
        current: { ...current, manifest },
        sheets: sheet
          ? { ...st.sheets, [sheetId]: { ...sheet, name: name.trim() } }
          : st.sheets,
      };
    });
    await api.saveManifest(manifest);
  },

  moveSheet: async (sheetId, direction) => {
    const current = get().current;
    if (!current) return;
    const sheets = [...current.manifest.sheets].sort((a, b) => a.order - b.order);
    const idx = sheets.findIndex((s) => s.sheetId === sheetId);
    const swap = idx + direction;
    if (idx < 0 || swap < 0 || swap >= sheets.length) return;
    [sheets[idx], sheets[swap]] = [sheets[swap], sheets[idx]];
    const manifest = {
      ...current.manifest,
      sheets: sheets.map((s, i) => ({ ...s, order: i })),
    };
    set({ current: { ...current, manifest } });
    await api.saveManifest(manifest);
  },

  updateSheet: (sheetId, mutate) => {
    if (!applyingHistory) {
      const before = get().sheets[sheetId];
      if (before) {
        const stack = undoStacks.get(sheetId) ?? { undo: [], redo: [], lastPush: 0 };
        undoStacks.set(sheetId, stack);
        pushUndo(before, stack);
      }
    }
    set((s) => {
      const sheet = s.sheets[sheetId];
      if (!sheet) return s;
      const next = mutate(sheet);
      scheduleSave(sheetId, get);
      return { sheets: { ...s.sheets, [sheetId]: next } };
    });
  },

  flushSheet: async (sheetId) => {
    const timer = saveTimers.get(sheetId);
    if (timer) {
      clearTimeout(timer);
      saveTimers.delete(sheetId);
    }
    const sheet = get().sheets[sheetId];
    if (!sheet) return;
    try {
      await api.saveSheet(sheetId, sheet);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  // ---------- node actions ----------

  updateNode: (id, patch) => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    get().updateSheet(sheetId, (draft) => ({
      ...draft,
      nodes: draft.nodes.map((n) =>
        n.id === id ? { ...n, ...patch, updatedAt: new Date().toISOString() } : n,
      ),
    }));
  },

  setStatus: (ids, status) => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    get().updateSheet(sheetId, (draft) => ({
      ...draft,
      nodes: draft.nodes.map((n) => {
        if (!idSet.has(n.id)) return n;
        // R table: done/prompted stamp a content hash; user-set ready/rework
        // clears it (the node is in play again); reset → draft, no hash.
        let next = n;
        if (status === 'done' || status === 'prompted') {
          next = { ...n, status, statusHash: contentHashOf(n.content), updatedAt: now };
        } else if (status === 'draft') {
          next = { ...n, status, statusHash: null, changeRequests: [], updatedAt: now };
        } else {
          next = { ...n, status, statusHash: null, updatedAt: now };
        }
        // Todo nodes: marking done checks every paragraph; reset clears them.
        if (n.type === 'todo') {
          const all = n.content.split('\n').length;
          next.todoDone =
            status === 'done' || status === 'prompted'
              ? Array.from({ length: all }, (_, i) => i)
              : status === 'draft'
                ? []
                : next.todoDone;
        }
        return next;
      }),
    }));
  },

  markDone: (ids) => get().setStatus(ids, 'done'),

  duplicateNodes: (ids) => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    get().updateSheet(sheetId, (draft) => {
      const copies = draft.nodes
        .filter((n) => idSet.has(n.id))
        .map((n) => ({
          ...n,
          id: uuid(),
          status: 'draft' as const,
          statusHash: null,
          changeRequests: [],
          position: { x: n.position.x + 30, y: n.position.y + 30 },
          createdAt: now,
          updatedAt: now,
        }));
      return { ...draft, nodes: [...draft.nodes, ...copies] };
    });
  },

  deleteNodes: (ids) => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    const idSet = new Set(ids);
    get().updateSheet(sheetId, (draft) => ({
      ...draft,
      nodes: draft.nodes.filter((n) => !idSet.has(n.id)),
      edges: draft.edges.filter((e) => !idSet.has(e.source) && !idSet.has(e.target)),
    }));
    set({ selectedNodeIds: new Set(), selectedEdgeId: null });
  },

  // ---------- undo/redo ----------

  undo: async () => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    const stack = undoStacks.get(sheetId);
    if (!stack?.undo.length) return;
    const current = get().sheets[sheetId];
    if (!current) return;
    const prev = stack.undo.pop()!;
    stack.redo.push(current);
    applyingHistory = true;
    set((s) => ({ sheets: { ...s.sheets, [sheetId]: prev } }));
    applyingHistory = false;
    await get().flushSheet(sheetId);
  },

  redo: async () => {
    const sheetId = get().activeSheetId;
    if (!sheetId) return;
    const stack = undoStacks.get(sheetId);
    if (!stack?.redo.length) return;
    const current = get().sheets[sheetId];
    if (!current) return;
    const next = stack.redo.pop()!;
    stack.undo.push(current);
    applyingHistory = true;
    set((s) => ({ sheets: { ...s.sheets, [sheetId]: next } }));
    applyingHistory = false;
    await get().flushSheet(sheetId);
  },

  canUndo: () => {
    const sheetId = get().activeSheetId;
    return !!sheetId && !!undoStacks.get(sheetId)?.undo.length;
  },

  canRedo: () => {
    const sheetId = get().activeSheetId;
    return !!sheetId && !!undoStacks.get(sheetId)?.redo.length;
  },
}));

// Dev-only handle for tests/debugging (stripped in production builds).
if (import.meta.env.DEV) {
  (window as unknown as { __calciteStore?: unknown }).__calciteStore = useStore;
}
