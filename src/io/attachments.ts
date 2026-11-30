// Attachment helpers (PLAN.md Step 5): creation from files/urls, display
// resolution (assets and linked paths are read through Rust — the webview
// cannot open file:// from an http origin), broken marking, dialog picker.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import { uuid as newUuid } from '../types';
import type { Attachment, AttachmentKind } from '../types';

const imageExts = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']);
const textExts = new Set(['txt', 'md', 'markdown']);

export function kindForFile(name: string): AttachmentKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'gif') return 'gif';
  if (imageExts.has(ext)) return 'image';
  if (textExts.has(ext)) return 'textfile';
  return 'otherfile';
}

export function newAttachment(partial: Partial<Attachment> & { source: Attachment['source'] }): Attachment {
  return {
    id: newUuid(),
    kind: partial.kind ?? 'otherfile',
    source: partial.source,
    path: partial.path,
    url: partial.url,
    assetFile: partial.assetFile,
    originPath: partial.originPath,
    originUrl: partial.originUrl,
    state: partial.state ?? (partial.source === 'path' ? 'linked-path' : partial.source === 'url' ? 'linked-url' : 'asset'),
    width: null,
    height: null,
  };
}

export function attachmentFromFilePath(path: string): Attachment {
  const name = path.split(/[\\/]/).pop() ?? path;
  return newAttachment({ source: 'path', path, kind: kindForFile(name), originPath: path });
}

export function attachmentFromUrl(url: string): Attachment {
  const name = safeUrlName(url);
  return newAttachment({ source: 'url', url, kind: kindForFile(name), originUrl: url });
}

function safeUrlName(url: string): string {
  try {
    const p = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    return p || url;
  } catch {
    return url;
  }
}

// ---- display resolution ----

// Data-URL cache for asset/linked-path images: reading the same asset twice
// through IPC is waste, and <img> needs a URL, not bytes.
const dataUrlCache = new Map<string, string>();

export async function resolveDisplaySrc(att: Attachment): Promise<string | null> {
  if (att.source === 'url' && att.url) return att.url; // webview fetches directly
  if (att.source === 'asset' && att.assetFile) {
    const cached = dataUrlCache.get(att.assetFile);
    if (cached) return cached;
    try {
      const { base64, mime } = await api.readAttachmentBytes({ assetFile: att.assetFile });
      const src = `data:${mime};base64,${base64}`;
      dataUrlCache.set(att.assetFile, src);
      return src;
    } catch {
      return null; // asset file vanished → broken
    }
  }
  if (att.source === 'path' && att.path) {
    const cached = dataUrlCache.get(att.path);
    if (cached) return cached;
    try {
      const { base64, mime } = await api.readAttachmentBytes({ path: att.path });
      const src = `data:${mime};base64,${base64}`;
      dataUrlCache.set(att.path, src);
      return src;
    } catch {
      return null; // origin file removed → broken
    }
  }
  return null;
}

// ---- text preview ----

const textPreviewCache = new Map<string, { text: string; truncated: boolean }>();

export async function readTextPreview(att: Attachment): Promise<{ text: string; truncated: boolean } | null> {
  const key = att.source === 'asset' ? att.assetFile ?? '' : att.path ?? '';
  if (!key) return null;
  const cached = textPreviewCache.get(key);
  if (cached) return cached;
  try {
    const full = att.source === 'asset'
      ? undefined // read_text_file_preview takes absolute paths; resolve asset below
      : att.path!;
    if (att.source === 'asset') {
      // Small files: reuse the bytes reader, decode in TS.
      const { base64 } = await api.readAttachmentBytes({ assetFile: att.assetFile });
      const text = decodeBase64Utf8(base64);
      const out = { text: text.slice(0, 20000), truncated: text.length > 20000 };
      textPreviewCache.set(key, out);
      return out;
    }
    const out = await api.readTextFilePreview(full!);
    textPreviewCache.set(key, out);
    return out;
  } catch {
    return null;
  }
}

function decodeBase64Utf8(b64: string): string {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// ---- file picker (Tauri dialog plugin) ----

export async function pickFilePath(): Promise<string | null> {
  try {
    const picked = await openDialog({
      multiple: false,
      title: 'Attach a file',
    });
    if (typeof picked === 'string') return picked;
    return null;
  } catch (e) {
    console.error('file picker failed', e);
    return null;
  }
}

// Directory picker — used by the Projects panel's relink flow (Step 8).
export async function pickDirectory(): Promise<string | null> {
  try {
    const picked = await openDialog({
      multiple: false,
      directory: true,
      title: 'Relink project folder',
    });
    if (typeof picked === 'string') return picked;
    return null;
  } catch (e) {
    console.error('folder picker failed', e);
    return null;
  }
}

// ---- clipboard paste (images) ----

// An already-localized asset (pasted images are saved into assets/ on paste).
export function attachmentFromAssetFile(assetFile: string, kind: AttachmentKind): Attachment {
  return newAttachment({ source: 'asset', assetFile, kind });
}

// Base64 without the secure-context-only btoa streaming pitfalls; chunked so
// large images don't blow the argument limit.
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function extFromImageMime(mime: string): string {
  const sub = mime.split('/')[1] ?? 'png';
  return sub === 'jpeg' ? 'jpg' : sub;
}
