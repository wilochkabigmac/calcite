import { invoke } from '@tauri-apps/api/core';
import type { Config, ProjectMeta, SheetFile } from '../types';

// All backend I/O goes through these wrappers (PLAN.md §6). Sheet node/edge
// contents pass through as JSON — the TS side owns that schema.

export const api = {
  loadConfig: () => invoke<Config>('load_config'),
  saveConfig: (config: Config) => invoke<void>('save_config', { config }),
  defaultProjectsRoot: () => invoke<string>('default_projects_root'),
  listRecentProjects: () =>
    invoke<{ name: string; path: string }[]>('list_recent_projects'),
  createProject: (rootPath: string, name: string) =>
    invoke<ProjectMeta>('create_project', { rootPath, name }),
  openProject: (path: string) => invoke<ProjectMeta>('open_project', { path }),
  saveManifest: (manifest: ProjectMeta['manifest']) =>
    invoke<void>('save_manifest', { manifest }),
  loadSheet: (sheetId: string) => invoke<SheetFile>('load_sheet', { sheetId }),
  saveSheet: (sheetId: string, sheet: SheetFile) =>
    invoke<void>('save_sheet', { sheetId, sheet }),
};
