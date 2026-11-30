import { sha256 } from './hash';

// Canonical Calcite schemas — mirrors docs/PLAN.md §R exactly.
// IDs are UUID v4, generated at creation, never positional (ground rule 5).

export type NodeStatus = 'draft' | 'ready' | 'prompted' | 'done' | 'rework';
export type CalciteNodeType = 'logic' | 'note' | 'todo' | 'media' | 'group';
export type NodeShape = 'rect' | 'diamond' | 'circle' | 'rounded';
export type EdgeType = 'depends-on' | 'blocks' | 'references' | 'implements';
export type EdgePath = 'straight' | 'curved' | 'step';
export type EdgeStyle = 'solid' | 'dashed';
export type AttachmentKind = 'image' | 'gif' | 'url' | 'textfile' | 'otherfile';
export type AttachmentState = 'linked-path' | 'linked-url' | 'asset' | 'broken';

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  source: 'path' | 'url' | 'asset';
  path?: string;
  url?: string;
  assetFile?: string;
  originPath?: string;
  originUrl?: string;
  state: AttachmentState;
  width: number | null;
  height: number | null;
}

export interface NodeLink {
  type: 'node-ref';
  sheetId: string;
  nodeId: string;
  title: string;
}

export interface CalciteNode {
  id: string;
  type: CalciteNodeType;
  shape: NodeShape;
  // Status tint is derived from `status` at render time (theme-aware);
  // per-node custom fill was removed.
  title: string;
  content: string;
  status: NodeStatus;
  statusHash: string | null;
  priority: number | null;
  changeRequests: string[];
  // Todo nodes: indices of checked content paragraphs (lines).
  todoDone: number[];
  attachments: Attachment[];
  // Media nodes: hide title/content/type chrome — the node IS the image or
  // file chip (rings/handles keep following the shape).
  mediaOnly: boolean;
  nodeLinks: NodeLink[];
  position: { x: number; y: number };
  size: { w: number; h: number };
  createdAt: string;
  updatedAt: string;
  // React Flow requires node data to be indexable (Record<string, unknown>).
  [key: string]: unknown;
}

export interface CalciteEdge {
  id: string;
  source: string;
  target: string;
  edgeType: EdgeType;
  path: EdgePath;
  label: string;
  style: EdgeStyle;
  // React Flow requires edge data to be indexable (Record<string, unknown>).
  [key: string]: unknown;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

// Prompt history entry (PLAN.md §history/<promptId>.json).
export interface PromptEntry {
  promptId: string;
  projectId: string;
  sheetId: string;
  createdAt: string;
  comment: string;
  targetNodeIds: string[];
  contextNodeIds: string[];
  excludedNodeIds: string[];
  nodeSnapshots: Record<string, { title: string; contentHash: string }>;
  promptText: string;
  presetId: string | null;
}

export interface SheetFile {
  schemaVersion: number;
  sheetId: string;
  projectId: string;
  name: string;
  viewport: Viewport;
  nodes: CalciteNode[];
  edges: CalciteEdge[];
}

export interface SheetMeta {
  sheetId: string;
  name: string;
  order: number;
}

export interface ProjectManifest {
  schemaVersion: number;
  projectId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  sheets: SheetMeta[];
}

export interface ProjectMeta {
  manifest: ProjectManifest;
  path: string;
}

export type Theme = 'dark' | 'light' | 'system';

export interface LlmPreset {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  keyRef: string | null;
}

export interface Config {
  schemaVersion: number;
  theme: Theme;
  projects: { name: string; path: string; projectId?: string }[];
  defaultRoot: string | null;
  activePresetId: string | null;
  promptTemplateOverride: string | null;
  presets: LlmPreset[];
}

export const contentHashOf = (content: string): string => sha256(content);

// Derived stale (PLAN.md §R): `stale` is never stored — computed from the
// hash stamp vs current content.
export function isStale(node: CalciteNode): boolean {
  return node.statusHash !== null && sha256(node.content) !== node.statusHash;
}

// Display name for an attachment (schema has no explicit name field).
export function attachmentName(a: { path?: string; url?: string; assetFile?: string }): string {
  if (a.path) return a.path.split(/[\\/]/).pop() ?? a.path;
  if (a.assetFile) return a.assetFile;
  if (a.url) {
    try { return new URL(a.url).pathname.split('/').filter(Boolean).pop() ?? a.url; }
    catch { return a.url; }
  }
  return '(unnamed attachment)';
}

export function newCalciteNode(
  position: { x: number; y: number },
  defaults?: { type?: CalciteNodeType; shape?: NodeShape },
): CalciteNode {
  const now = new Date().toISOString();
  return {
    id: uuid(),
    type: defaults?.type ?? 'logic',
    shape: defaults?.shape ?? 'rect',
    title: 'Untitled',
    content: '',
    status: 'draft',
    statusHash: null,
    priority: null,
    changeRequests: [],
    todoDone: [],
    attachments: [],
    mediaOnly: false,
    nodeLinks: [],
    position,
    size: { w: 220, h: 120 },
    createdAt: now,
    updatedAt: now,
  };
}

export function newCalciteEdge(
  source: string,
  target: string,
  defaults?: { edgeType?: EdgeType; path?: EdgePath; style?: EdgeStyle },
): CalciteEdge {
  return {
    id: uuid(),
    source,
    target,
    edgeType: defaults?.edgeType ?? 'depends-on',
    path: defaults?.path ?? 'curved',
    style: defaults?.style ?? 'solid',
    label: '',
  };
}

// crypto.randomUUID() requires a secure context; WebKitGTK serving the dev
// server over plain http may not provide one. Fallback keeps UUIDs (ground
// rule 5) working everywhere.
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const hex = Array.from({ length: 16 }, () =>
    Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0'),
  );
  hex[6] = ((parseInt(hex[6], 16) & 0x0f) | 0x40).toString(16).padStart(2, '0');
  hex[8] = ((parseInt(hex[8], 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
