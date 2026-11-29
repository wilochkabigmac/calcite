// Media body (PLAN.md Step 5): renders a media node's primary attachment.
// Images/GIFs inline (resizable via the node's outline resize), .txt/.md
// read-only text preview, URLs rendered directly, other files as a chip
// with open-externally. Read failures flip the attachment to `broken`.
import { useEffect, useState } from 'react';
import { resolveDisplaySrc, readTextPreview } from '../io/attachments';
import { api } from '../io/api';
import { attachmentName } from '../types';
import { useStore } from '../state/store';
import type { Attachment, CalciteNode } from '../types';

export function MediaBody({ node, att }: { node: CalciteNode; att: Attachment }) {
  const updateNode = useStore((s) => s.updateNode);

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
    return <MediaImage att={att} onFail={markBroken} />;
  }

  if (att.kind === 'textfile') {
    return <MediaText att={att} onFail={markBroken} />;
  }

  // otherfile / url-as-file: chip with open-externally.
  const currentPath = useStore((s) => s.current?.path ?? '');
  return (
    <button
      className="calcite-media-filechip nodrag"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={() => {
        if (att.source === 'asset' && att.assetFile) {
          // Asset files live in <project>/assets/.
          void api.revealInFileManager(`${currentPath}/assets/${att.assetFile}`);
        } else if (att.path) {
          void api.openPathExternal(att.path).catch(markBroken);
        } else if (att.url) {
          void api.openPathExternal(att.url).catch(markBroken);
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

function MediaImage({ att, onFail }: { att: Attachment; onFail: () => void }) {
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
