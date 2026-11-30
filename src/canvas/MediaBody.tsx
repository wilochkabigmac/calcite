// Media body (PLAN.md Step 5 + extensions): renders a media node's
// attachments. ALL of them (fix: only the first used to show) stacked as a
// gallery. Images/GIFs inline with the node auto-sized to the first image's
// aspect ratio; .txt/.md read-only text preview; URLs rendered directly;
// other files as chips with open-externally. Read failures flip the
// attachment to `broken`.
import { useEffect, useState } from 'react';
import { resolveDisplaySrc, readTextPreview } from '../io/attachments';
import { api } from '../io/api';
import { attachmentName } from '../types';
import { useStore } from '../state/store';
import type { Attachment, CalciteNode } from '../types';

// Auto-size bookkeeping: each (node, attachment) pair is sized exactly once
// so a later manual resize never snaps back on re-render.
const sizedFor = new Set<string>();

export function MediaBody({ node }: { node: CalciteNode }) {
  return (
    <div className="calcite-media-gallery" data-testid="media-gallery">
      {node.attachments.map((att) => (
        <div
          key={att.id}
          className="calcite-media-item"
          data-att-id={att.id}
          data-node-id={node.id}
        >
          <MediaItem node={node} att={att} />
        </div>
      ))}
    </div>
  );
}

function MediaItem({ node, att }: { node: CalciteNode; att: Attachment }) {
  const updateNode = useStore((s) => s.updateNode);
  const setError = useStore((s) => s.setError);

  const markBroken = () => {
    if (att.state === 'broken') return;
    updateNode(node.id, {
      attachments: node.attachments.map((a) => (a.id === att.id ? { ...a, state: 'broken' as const } : a)),
    });
  };

  if (att.state === 'broken') {
    return (
      <div className="calcite-media-broken">
        <span className="calcite-media-broken-icon">⚠</span>
        <span>Couldn't load “{attachmentName(att)}”</span>
        <span className="calcite-media-broken-hint">relink it in the node settings (gear)</span>
      </div>
    );
  }

  if (att.kind === 'image' || att.kind === 'gif') {
    return <MediaImage node={node} att={att} onFail={markBroken} />;
  }

  if (att.kind === 'textfile') {
    return <MediaText att={att} onFail={markBroken} />;
  }

  // otherfile / url-as-file: chip with open-externally.
  const currentPath = useStore.getState().current?.path ?? '';
  return (
    <button
      className="calcite-media-filechip nodrag"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => {
        if (att.source === 'asset' && att.assetFile) {
          // Asset files live in <project>/assets/.
          void api.revealInFileManager(`${currentPath}/assets/${att.assetFile}`);
        } else if (att.path) {
          void api.openPathExternal(att.path).catch((e) => setError(String(e)));
        } else if (att.url) {
          void api.openPathExternal(att.url).catch((e) => setError(String(e)));
        }
      }}
      title="Open externally"
      data-testid="media-filechip"
    >
      📄 {attachmentName(att)}
      <span className={`calcite-att-state state-${att.state}`}>{att.state}</span>
    </button>
  );
}

function MediaImage({
  node,
  att,
  onFail,
}: {
  node: CalciteNode;
  att: Attachment;
  onFail: () => void;
}) {
  const updateNode = useStore((s) => s.updateNode);
  const [src, setSrc] = useState<string | null>(
    att.source === 'url' && att.url ? att.url : null,
  );
  useEffect(() => {
    if (att.source === 'url') return; // direct src already set
    let alive = true;
    void resolveDisplaySrc(att).then((s) => {
      if (!alive) return;
      if (s) setSrc(s);
      else onFail();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [att.source, att.path, att.assetFile, att.url]);

  // Auto-size once per (node, attachment): fit the image's aspect ratio at a
  // sensible size — max side 480 px, never below the node minimums.
  const onLoaded = (img: HTMLImageElement) => {
    const key = `${node.id}:${att.id}`;
    if (sizedFor.has(key)) return;
    sizedFor.add(key);
    const natW = img.naturalWidth || 220;
    const natH = img.naturalHeight || 120;
    const scale = Math.min(1, 480 / Math.max(natW, natH));
    const w = Math.max(60, Math.round(natW * scale));
    const h = Math.max(40, Math.round(natH * scale));
    if (w !== node.size.w || h !== node.size.h) {
      updateNode(node.id, { size: { w, h } });
    }
  };

  if (!src) {
    return <div className="calcite-media-loading">loading…</div>;
  }
  return (
    <img
      className="calcite-media-img"
      src={src}
      alt={attachmentName(att)}
      draggable={false}
      onError={onFail}
      onLoad={(e) => onLoaded(e.currentTarget)}
      data-testid="media-img"
    />
  );
}

function MediaText({ att, onFail }: { att: Attachment; onFail: () => void }) {
  const [preview, setPreview] = useState<{ text: string; truncated: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    void readTextPreview(att).then((p) => {
      if (!alive) return;
      if (p) setPreview(p);
      else onFail();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [att.source, att.path, att.assetFile]);

  if (!preview) return <div className="calcite-media-loading">loading…</div>;
  return (
    <div className="calcite-media-text" data-testid="media-text">
      {preview.text}
      {preview.truncated && <span className="calcite-media-truncated"> … (truncated)</span>}
    </div>
  );
}
