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
import { contentHashOf, newCalciteNode, uuid } from '../types';
import type { LlmPreset, PromptEntry } from '../types';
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
  // When set, the error bar shows an "Open folder" affordance pointing at
  // the file's project (corrupt file / relink flows, PLAN.md Step 8).
  errorFolder: string | null;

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

  // Prompt history (Step 4): entries, click-through focus, re-viewing.
  history: PromptEntry[];
  /** Entry opened from history: canvas centers + highlights its nodes. */
  historyFocus: { entry: PromptEntry; missing: number; total: number } | null;
  /** Entry whose prompt text is being read (from history, read-only). */
  viewingEntry: PromptEntry | null;

  loadHistory: () => Promise<void>;
  openHistoryEntry: (entry: PromptEntry) => Promise<void>;
  clearHistoryFocus: () => void;
  viewHistoryPrompt: (entry: PromptEntry) => void;
  closeHistoryPrompt: () => void;
  markHistoryTargetsDone: () => Promise<void>;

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
  setError: (msg: string | null, folder?: string | null) => void;
  setTheme: (theme: Theme) => Promise<void>;
  // LLM presets + template (Step 6).
  addPreset: () => void;
  updatePreset: (preset: LlmPreset) => void;
  /** Point a recent project whose folder moved at its new location (Step 8). */
  relocateProject: (oldPath: string, newPath: string) => Promise<void>;
  deletePreset: (id: string) => void;
  setActivePreset: (id: string | null) => void;
  setTemplateOverride: (template: string | null) => void;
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
  /** Drag-drop / picker: create a media node carrying this attachment. */
  createMediaNode: (position: { x: number; y: number }, attachment: import('../types').Attachment) => void;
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
  errorFolder: null,

  view: 'work',
  tool: 'select',
  nodeTool: { type: 'logic', shape: 'rect' },
  arrowTool: { edgeType: 'depends-on', path: 'curved', style: 'solid' },

  selectedNodeIds: new Set<string>(),
  selectedEdgeId: null,
  editingNode: null,

  reviewOpen: false,
  promptResult: null,

  history: [],
  historyFocus: null,
  viewingEntry: null,

  setSelectedNodes: (ids) => set({ selectedNodeIds: ids, selectedEdgeId: null }),
  setSelectedEdge: (id) => set({ selectedEdgeId: id, selectedNodeIds: new Set() }),
  startEditing: (id, field = 'title') =>
    set((s) => ({ editingNode: { id, field, nonce: (s.editingNode?.nonce ?? 0) + 1 } })),
  stopEditing: () => set({ editingNode: null }),

  openReview: () => set({ reviewOpen: true }),
  closeReview: () => set({ reviewOpen: false }),
  closePrompt: () => set({ view: 'work', promptResult: null }),

  loadHistory: async () => {
    // History is per-project (session-scoped in Rust); without a project
    // open this would just error — skip instead (launch-time popup fix).
    if (!get().current) return;
    try {
      const { entries, corrupt } = (await api.listHistory()) as {
        entries: PromptEntry[];
        corrupt: string[];
      };
      // Copy: never alias the backend's array (a mock can hand us its live
      // array; mutating it would mutate app state).
      set({ history: [...entries] });
      if (corrupt.length) {
        set({
          error: `${corrupt.length} corrupt history file${corrupt.length === 1 ? '' : 's'} skipped: ${corrupt.join(', ')}`,
          errorFolder: get().current?.path ?? null,
        });
      }
    } catch (e) {
      set({ error: String(e) });
    }
  },

  openHistoryEntry: async (entry) => {
    // Resolve the entry's project: open it if it isn't already.
    const st = get();
    if (st.current?.manifest.projectId !== entry.projectId) {
      const ref = st.config.projects.find((p) => p.projectId === entry.projectId);
      if (!ref) {
        set({ error: 'This prompt belongs to a project that is no longer in recent projects.' });
        return;
      }
      await st.openProject(ref.path);
    }
    // Open the entry's sheet if the manifest still has it; otherwise fall
    // back to the first sheet (all nodes count as missing).
    const after = get();
    const sheetId = after.current?.manifest.sheets.some((s) => s.sheetId === entry.sheetId)
      ? entry.sheetId
      : after.current?.manifest.sheets[0]?.sheetId;
    if (!sheetId) {
      set({ error: 'This prompt\'s project has no sheets left.' });
      return;
    }
    await after.setActiveSheet(sheetId);
    // How many of the entry's nodes survived on the sheet?
    const st2 = get();
    const sheet = st2.sheets[sheetId];
    const ids = [...new Set([...entry.targetNodeIds, ...entry.contextNodeIds])];
    const missing = sheet ? ids.filter((id) => !sheet.nodes.some((n) => n.id === id)).length : ids.length;
    set({
      historyFocus: { entry, missing, total: ids.length },
      view: 'work',
      viewingEntry: null,
    });
  },

  clearHistoryFocus: () => set({ historyFocus: null }),

  viewHistoryPrompt: (entry) => set({ viewingEntry: entry, view: 'prompt' }),

  closeHistoryPrompt: () => set((s) => ({ view: s.historyFocus ? 'work' : 'history', viewingEntry: null })),

  markHistoryTargetsDone: async () => {
    const st = get();
    if (!st.historyFocus || !st.activeSheetId) return;
    const ids = st.historyFocus.entry.targetNodeIds;
    st.updateSheet(st.activeSheetId, (draft) => ({
      ...draft,
      nodes: draft.nodes.map((n) =>
        ids.includes(n.id) && n.status !== 'done'
          ? { ...n, status: 'done' as const, statusHash: contentHashOf(n.content), updatedAt: new Date().toISOString() }
          : n,
      ),
    }));
    await st.flushSheet(st.activeSheetId);
  },

  generatePrompt: async (comment, groups) => {
    const st = get();
    if (!st.current || !st.activeSheetId) return;
    const sheet = st.sheets[st.activeSheetId];
    // Prior prompts of this project (for duplicate-coverage warnings).
    let priorPrompts: PromptEntry[] = [];
    try {
      const { entries } = (await api.listHistory()) as { entries: PromptEntry[] };
      priorPrompts = entries.filter((p) => p.projectId === st.current!.manifest.projectId);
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
      set((s) => ({ history: [entry, ...s.history] }));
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
      // History is session-scoped (per project) — loaded on project
      // open/create, not here (this was the launch-time error popup).
    } catch (e) {
      set({ error: String(e), ready: true });
    }
  },

  setError: (msg, folder = null) =>
    set({ error: msg, errorFolder: msg ? folder : null }),

  setTheme: async (theme) => {
    const config = { ...get().config, theme };
    set({ config });
    try {
      await api.saveConfig(config);
    } catch (e) {
      set({ error: String(e) });
    }
  },

  addPreset: () => {
    const preset: LlmPreset = {
      id: uuid(),
      name: 'New preset',
      baseUrl: '',
      model: '',
      keyRef: null,
    };
    const config = { ...get().config, presets: [...get().config.presets, preset] };
    set({ config });
    void api.saveConfig(config).catch((e) => set({ error: String(e) }));
  },

  updatePreset: (preset) => {
    const config = {
      ...get().config,
      presets: get().config.presets.map((p) => (p.id === preset.id ? preset : p)),
    };
    set({ config });
    void api.saveConfig(config).catch((e) => set({ error: String(e) }));
  },

  deletePreset: (id) => {
    const config = {
      ...get().config,
      presets: get().config.presets.filter((p) => p.id !== id),
      activePresetId: get().config.activePresetId === id ? null : get().config.activePresetId,
    };
    set({ config });
    void api.deleteSecret(id).catch(() => { /* key may not exist */ });
    void api.saveConfig(config).catch((e) => set({ error: String(e) }));
  },

  setActivePreset: (id) => {
    const config = { ...get().config, activePresetId: id };
    set({ config });
    void api.saveConfig(config).catch((e) => set({ error: String(e) }));
  },

  setTemplateOverride: (template) => {
    const config = { ...get().config, promptTemplateOverride: template };
    set({ config });
    void api.saveConfig(config).catch((e) => set({ error: String(e) }));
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
    await get().loadHistory();
    await get().setActiveSheet(meta.manifest.sheets[0].sheetId);
  },

  openProject: async (path) => {
    let meta;
    try {
      meta = await api.openProject(path);
    } catch (e) {
      // Corrupt file / wrong folder: surface with an "Open folder"
      // affordance so the user can inspect (PLAN.md Step 8).
      set({ error: String(e), errorFolder: path });
      throw e;
    }
    const config = {
      ...get().config,
      projects: [
        ...get().config.projects.filter((p) => p.path !== path),
        { name: meta.manifest.name, path },
      ],
    };
    set({ config, current: meta, sheets: {}, activeSheetId: null });
    await api.saveConfig(config);
    await get().loadHistory();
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

  // A recent project's folder moved: point the recent entry at the new
  // location (files untouched), then open it (PLAN.md Step 8).
  relocateProject: async (oldPath, newPath) => {
    const meta = await api.openProject(newPath);
    const config = {
      ...get().config,
      projects: [
        ...get().config.projects.filter((p) => p.path !== oldPath && p.path !== newPath),
        { name: meta.manifest.name, path: newPath },
      ],
    };
    set({ config, current: meta, sheets: {}, activeSheetId: null });
    await api.saveConfig(config);
    await get().loadHistory();
    await get().setActiveSheet(meta.manifest.sheets[0].sheetId);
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

  createMediaNode: (position, attachment) => {
    const st = get();
    if (!st.activeSheetId) return;
    st.updateSheet(st.activeSheetId, (draft) => ({
      ...draft,
      nodes: [
        ...draft.nodes,
        {
          ...newCalciteNode(position, { type: 'media', shape: 'rounded' }),
          attachments: [attachment],
        },
      ],
    }));
  },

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
