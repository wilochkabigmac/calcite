import { describe, expect, it, vi, beforeEach } from 'vitest';
import { kindForFile, attachmentFromFilePath, attachmentFromUrl, resolveDisplaySrc, bytesToBase64, extFromImageMime, attachmentFromAssetFile } from '../src/io/attachments';
import { attachmentName } from '../src/types';
import type { Attachment } from '../src/types';

// Mock the api layer: resolveDisplaySrc reads files through Rust.
const readAttachmentBytes = vi.fn();
vi.mock('../src/io/api', () => ({
  api: {
    readAttachmentBytes: (...args: unknown[]) => readAttachmentBytes(...args),
    readTextFilePreview: vi.fn(),
  },
}));

beforeEach(() => {
  readAttachmentBytes.mockReset();
});

describe('kindForFile', () => {
  it('classifies by extension', () => {
    expect(kindForFile('a.png')).toBe('image');
    expect(kindForFile('b.GIF')).toBe('gif');
    expect(kindForFile('notes.md')).toBe('textfile');
    expect(kindForFile('readme.txt')).toBe('textfile');
    expect(kindForFile('data.csv')).toBe('otherfile');
  });
});

describe('attachmentName', () => {
  it('derives a display name from any source field', () => {
    expect(attachmentName({ path: '/home/wilo/cat.png' })).toBe('cat.png');
    expect(attachmentName({ assetFile: 'a3f9-cat.png' })).toBe('a3f9-cat.png');
    expect(attachmentName({ url: 'https://x.io/imgs/cat.png' })).toBe('cat.png');
    expect(attachmentName({ url: 'not a url' })).toBe('not a url');
    expect(attachmentName({})).toBe('(unnamed attachment)');
  });
});

describe('attachmentFromFilePath / attachmentFromUrl', () => {
  it('builds a linked-path attachment with kind and origin', () => {
    const att = attachmentFromFilePath('/imgs/photo.png');
    expect(att.source).toBe('path');
    expect(att.state).toBe('linked-path');
    expect(att.kind).toBe('image');
    expect(att.originPath).toBe('/imgs/photo.png');
  });

  it('builds a linked-url attachment', () => {
    const att = attachmentFromUrl('https://x.io/a.gif');
    expect(att.source).toBe('url');
    expect(att.state).toBe('linked-url');
    expect(att.kind).toBe('gif');
    expect(att.originUrl).toBe('https://x.io/a.gif');
  });
});

describe('resolveDisplaySrc', () => {
  it('passes url sources straight through', async () => {
    const att = attachmentFromUrl('https://x.io/pic.png');
    expect(await resolveDisplaySrc(att)).toBe('https://x.io/pic.png');
    expect(readAttachmentBytes).not.toHaveBeenCalled();
  });

  it('reads path sources through the backend as a data url', async () => {
    readAttachmentBytes.mockResolvedValue({ base64: 'AAAA', mime: 'image/png' });
    const att = attachmentFromFilePath('/imgs/pic.png');
    expect(await resolveDisplaySrc(att)).toBe('data:image/png;base64,AAAA');
    expect(readAttachmentBytes).toHaveBeenCalledWith({ path: '/imgs/pic.png' });
  });

  it('reads asset sources by assetFile', async () => {
    readAttachmentBytes.mockResolvedValue({ base64: 'BBBB', mime: 'image/gif' });
    const att = { ...attachmentFromFilePath('/x/a.gif'), source: 'asset' as const, assetFile: 'a3f9-a.gif' };
    expect(await resolveDisplaySrc(att)).toBe('data:image/gif;base64,BBBB');
    expect(readAttachmentBytes).toHaveBeenCalledWith({ assetFile: 'a3f9-a.gif' });
  });

  it('returns null (→ broken) when the origin file is gone', async () => {
    readAttachmentBytes.mockRejectedValue(new Error('no such file'));
    const att = attachmentFromFilePath('/gone/pic.png');
    expect(await resolveDisplaySrc(att)).toBeNull();
  });
});

describe('paste helpers', () => {
  it('bytesToBase64 encodes chunked (matches atob round-trip)', () => {
    const bytes = Uint8Array.from({ length: 5000 }, (_, i) => i % 256);
    const b64 = bytesToBase64(bytes);
    const back = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(back).toEqual(bytes);
  });

  it('extFromImageMime maps jpeg→jpg, keeps the rest', () => {
    expect(extFromImageMime('image/jpeg')).toBe('jpg');
    expect(extFromImageMime('image/png')).toBe('png');
    expect(extFromImageMime('image/gif')).toBe('gif');
    expect(extFromImageMime('image/webp')).toBe('webp');
  });

  it('attachmentFromAssetFile builds a self-contained asset attachment', () => {
    const att = attachmentFromAssetFile('p4st3-pasted.png', 'image');
    expect(att.source).toBe('asset');
    expect(att.state).toBe('asset');
    expect(att.kind).toBe('image');
    expect(att.assetFile).toBe('p4st3-pasted.png');
  });
});
