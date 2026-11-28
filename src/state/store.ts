import { create } from 'zustand';
import type {
  CalciteNodeType,
  Config,
  EdgePath,
  EdgeType,
  NodeShape,
  ProjectMeta,
  SheetFile,
  Theme,
} from '../types';
import { api } from '../io/api';
import { uuid } from '../types';

// Zustand store: app shell state (PLAN.md §7 src/state).
// Sheets are cached in memory after first open; edits mark them dirty and a
// debounced writer persists them via `save_sheet` (atomic on the Rust side).

const SAVE_DEBOUNCE_MS = 400;

export type View = 'work' | 'projects' | 'history' | 'settings';
export type Tool = 'select' | 'hand' | 'node' | 'arrow';

export interface NodeToolDefaults {
  type: CalciteNodeType;
  shape: NodeShape;
  color: string | null;
}

export interface ArrowToolDefaults {
  edgeType: EdgeType;
  path: EdgePath;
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
}

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();

type GetState = () => CalciteState;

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
  nodeTool: { type: 'logic', shape: 'rect', color: null },
  arrowTool: { edgeType: 'depends-on', path: 'curved' },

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
}));

// Dev-only handle for tests/debugging (stripped in production builds).
if (import.meta.env.DEV) {
  (window as unknown as { __calciteStore?: unknown }).__calciteStore = useStore;
}
