import { invoke } from '@tauri-apps/api/core';
import type { CalciteNode, Config, ProjectMeta, SheetFile } from '../types';

// All backend I/O goes through these wrappers (PLAN.md §6). Sheet node/edge
// contents pass through as JSON — the TS side owns that schema.

// Sheets saved by older builds lack fields added since; normalize on load so
// stale on-disk data can never crash the renderer (a missing `todoDone`
// once blanked the whole canvas).
function normalizeSheet(sheet: SheetFile): SheetFile {
  const nodes = (sheet.nodes ?? []).map((n: Partial<CalciteNode> & { id: string }) => ({
    ...n,
    type: n.type ?? 'logic',
    shape: n.shape ?? 'rect',
    title: n.title ?? '',
    content: n.content ?? '',
    status: n.status ?? 'draft',
    statusHash: n.statusHash ?? null,
    priority: n.priority ?? null,
    changeRequests: n.changeRequests ?? [],
    todoDone: n.todoDone ?? [],
    attachments: n.attachments ?? [],
    mediaOnly: n.mediaOnly ?? false,
    nodeLinks: n.nodeLinks ?? [],
    position: n.position ?? { x: 0, y: 0 },
    size: n.size ?? { w: 220, h: 120 },
    createdAt: n.createdAt ?? '',
    updatedAt: n.updatedAt ?? '',
  })) as CalciteNode[];
  return { ...sheet, nodes, edges: sheet.edges ?? [] };
}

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
  loadSheet: async (sheetId: string) =>
    normalizeSheet(await invoke<SheetFile>('load_sheet', { sheetId })),
  saveSheet: (sheetId: string, sheet: SheetFile) =>
    invoke<void>('save_sheet', { sheetId, sheet }),
  saveHistory: (promptId: string, entry: unknown) =>
    invoke<void>('save_history', { promptId, entry }),
  listHistory: () =>
    invoke<{ entries: unknown[]; corrupt: string[] }>('list_history'),

  // Attachments (Step 5). Rust passes attachment JSON through untouched —
  // only the fields it needs (path/url/assetFile) are read.
  localizeAttachment: (attachment: unknown) =>
    invoke<Record<string, unknown>>('localize_attachment', { attachment }),
  downloadAttachment: (attachment: unknown) =>
    invoke<Record<string, unknown>>('download_attachment', { attachment }),
  saveImageAsset: (name: string, base64Data: string) =>
    invoke<{ assetFile: string; state: string }>('save_image_asset', { name, base64Data }),
  readAttachmentBytes: (file: { path?: string; assetFile?: string }) =>
    invoke<{ base64: string; mime: string }>('read_attachment_bytes', file),
  readTextFilePreview: (path: string) =>
    invoke<{ text: string; truncated: boolean }>('read_text_file_preview', { path }),
  revealInFileManager: (path: string) =>
    invoke<void>('reveal_in_file_manager', { path }),
  openPathExternal: (path: string) =>
    invoke<void>('open_path_external', { path }),

  // Secrets (Step 6): keys only ever touch the OS keychain.
  storeSecret: (presetId: string, key: string) =>
    invoke<void>('store_secret', { presetId, key }),
  getSecret: (presetId: string) =>
    invoke<string | null>('get_secret', { presetId }),
  deleteSecret: (presetId: string) =>
    invoke<void>('delete_secret', { presetId }),

  // Hardening (Step 8).
  pathExists: (path: string) => invoke<boolean>('path_exists', { path }),
};
