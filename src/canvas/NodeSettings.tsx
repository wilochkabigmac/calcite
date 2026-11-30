import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { attachmentName, isStale, type CalciteNode, type CalciteNodeType, type NodeShape, type NodeStatus, type Attachment } from '../types';
import { api } from '../io/api';
import { attachmentFromFilePath, attachmentFromUrl, kindForFile, pickFilePath } from '../io/attachments';
// Per-node settings popover (PLAN.md §R Editing): opened from the gear that
// appears beside the hovered node. Holds the node's non-text fields (title/
// content are edited INLINE in the node). Bottom row packs the actions as
// icons: mark-done (check), duplicate (two sheets), delete (bin).

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const SHAPES: NodeShape[] = ['rect', 'rounded', 'diamond', 'circle'];
const STATUSES: NodeStatus[] = ['draft', 'ready', 'done', 'rework']; // prompted is automatic-only

// Fill presets (swatch row) — REMOVED per plan revision: node colour is
// derived from status.

const GearIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export { GearIcon };

// Attachments section (PLAN.md Step 5): every attachment row shows a state
// chip (linked-path | linked-url | asset | broken) plus actions — Copy into
// project (localize/download), Reveal, open, Relink (broken/path), Remove.
// New files via the dialog picker; URLs via a small input.
function AttachmentsSection({ node }: { node: CalciteNode }) {
  const updateNode = useStore((s) => s.updateNode);
  const currentPath = useStore((s) => s.current?.path ?? '');
  const setError = useStore((s) => s.setError);
  const [urlInput, setUrlInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const setAttachments = (atts: Attachment[]) => updateNode(node.id, { attachments: atts });

  const addFile = async () => {
    const path = await pickFilePath();
    if (path) setAttachments([...node.attachments, attachmentFromFilePath(path)]);
  };

  const addUrl = () => {
    const url = urlInput.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      setError('URL attachments must start with http:// or https://');
      return;
    }
    setAttachments([...node.attachments, attachmentFromUrl(url)]);
    setUrlInput('');
  };

  const replaceAttachment = async (att: Attachment, patch: Partial<Attachment>) => {
    setAttachments(node.attachments.map((a) => (a.id === att.id ? { ...a, ...patch } : a)));
  };

  // "Copy into project": fs-copy (path source) or download (url source) into
  // assets/, then the attachment becomes a self-contained asset.
  const localize = async (att: Attachment) => {
    setBusyId(att.id);
    try {
      const updated = att.source === 'path'
        ? await api.localizeAttachment(att)
        : await api.downloadAttachment(att);
      await replaceAttachment(att, updated as Partial<Attachment>);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyId(null);
    }
  };

  const reveal = (att: Attachment) => {
    const p = att.source === 'asset'
      ? `${currentPath}/assets/${att.assetFile}`
      : att.path ?? att.url ?? '';
    if (p) void api.revealInFileManager(p).catch((e) => setError(String(e)));
  };

  const relink = async (att: Attachment) => {
    const path = await pickFilePath();
    if (path) {
      await replaceAttachment(att, {
        path,
        source: 'path',
        kind: kindForFile(path.split(/[\\/]/).pop() ?? ''),
        state: 'linked-path',
        originPath: path,
      });
    }
  };

  return (
    <div className="calcite-label calcite-att-section">
      Attachments
      {node.attachments.length === 0 && (
        <div className="calcite-att-empty">none yet</div>
      )}
      {node.attachments.map((att) => (
        <div key={att.id} className={`calcite-att-row state-${att.state}`} data-testid="att-row">
          <span className="calcite-att-name" title={attachmentName(att)}>
            📎 {attachmentName(att)}
          </span>
          <span className={`calcite-att-state state-${att.state}`} data-testid="att-state">{att.state}</span>
          <span className="calcite-att-actions">
            {att.state !== 'asset' && att.state !== 'broken' && (
              <button
                className="small"
                disabled={busyId === att.id}
                title={att.source === 'path' ? 'Copy the file into the project (assets/)' : 'Download into the project (assets/)'}
                onClick={() => void localize(att)}
              >
                {busyId === att.id ? '…' : 'Copy in'}
              </button>
            )}
            {(att.state === 'broken' || att.source === 'path') && (
              <button className="small" title="Point at a file again" onClick={() => void relink(att)}>
                Relink
              </button>
            )}
            {att.state === 'broken' && att.source === 'url' && (
              <button className="small" title="Retry download" onClick={() => void localize(att)}>
                Retry
              </button>
            )}
            <button className="small ghost" title="Reveal in file manager" onClick={() => reveal(att)}>
              Reveal
            </button>
            <button
              className="small ghost"
              title="Remove attachment"
              aria-label={`Remove ${attachmentName(att)}`}
              onClick={() => setAttachments(node.attachments.filter((a) => a.id !== att.id))}
            >
              ×
            </button>
          </span>
        </div>
      ))}
      <div className="calcite-att-add">
        <button className="small" data-testid="att-add-file" onClick={() => void addFile()}>
          Add file…
        </button>
        <input
          className="calcite-att-url"
          placeholder="https://… (Enter)"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addUrl();
          }}
        />
      </div>
    </div>
  );
}

const CheckIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const DuplicateIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </svg>
);

export function NodeSettings({
  node,
  at,
  onClose,
}: {
  node: CalciteNode;
  at: { x: number; y: number };
  onClose: () => void;
}) {
  const updateNode = useStore((s) => s.updateNode);
  const setStatus = useStore((s) => s.setStatus);
  const markDone = useStore((s) => s.markDone);
  const duplicateNodes = useStore((s) => s.duplicateNodes);
  const deleteNodes = useStore((s) => s.deleteNodes);
  const firstRef = useRef<HTMLSelectElement>(null);

  // Focus the first field on open, like a small dialog.
  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  return (
    <div
      className="calcite-settings-popover"
      data-testid="settings-popover"
      style={{ left: at.x, top: at.y }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="calcite-settings-title">
        {node.title || 'Untitled node'}
        {isStale(node) && <span className="calcite-stale-badge" title="Stale">!</span>}
      </div>

      <div className="calcite-settings-row">
        <label className="calcite-label">
          Type
          <select
            ref={firstRef}
            value={node.type}
            onChange={(e) => updateNode(node.id, { type: e.target.value as CalciteNodeType })}
          >
            {NODE_TYPES.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="calcite-label">
          Shape
          <select
            value={node.shape}
            onChange={(e) => updateNode(node.id, { shape: e.target.value as NodeShape })}
          >
            {SHAPES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="calcite-settings-row">
        <label className="calcite-label">
          Status
          <select
            value={node.status}
            onChange={(e) => setStatus([node.id], e.target.value as NodeStatus)}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
            <option value="prompted" disabled>prompted (auto)</option>
          </select>
        </label>
        <label className="calcite-label">
          Priority
          <input
            type="number"
            value={node.priority ?? ''}
            onChange={(e) =>
              updateNode(node.id, {
                priority: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </label>
      </div>

      {node.status === 'rework' && (
        <div className="calcite-label">
          Change requests (bug list)
          {node.changeRequests.map((cr, i) => (
            <div key={i} className="calcite-cr-row">
              <span>{cr}</span>
              <button
                className="small ghost"
                onClick={() =>
                  updateNode(node.id, {
                    changeRequests: node.changeRequests.filter((_, j) => j !== i),
                  })
                }
              >
                ×
              </button>
            </div>
          ))}
          <input
            placeholder="Bug: … (Enter to add)"
            data-testid="cr-input"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const v = (e.target as HTMLInputElement).value.trim();
                if (v) {
                  updateNode(node.id, { changeRequests: [...node.changeRequests, v] });
                  (e.target as HTMLInputElement).value = '';
                }
              }
            }}
          />
        </div>
      )}

      {node.type === 'media' && (
        <label className="calcite-settings-check" title="Hide title/status/type chrome — the node is just the image or file, still connectable and resizable">
          <input
            type="checkbox"
            checked={node.mediaOnly}
            data-testid="media-only-toggle"
            onChange={(e) => updateNode(node.id, { mediaOnly: e.target.checked })}
          />
          Media only (bare image)
        </label>
      )}

      <AttachmentsSection node={node} />

      <div className="calcite-settings-actions">
        <button
          className={node.status === 'done' ? '' : 'primary'}
          title={node.status === 'done' ? 'Re-mark done' : 'Mark done (Ctrl+D)'}
          aria-label="Mark done"
          data-testid="settings-done"
          onClick={() => markDone([node.id])}
        >
          <CheckIcon />
        </button>
        <button
          title="Duplicate"
          aria-label="Duplicate"
          data-testid="settings-duplicate"
          onClick={() => duplicateNodes([node.id])}
        >
          <DuplicateIcon />
        </button>
        <button
          className="danger"
          title="Delete"
          aria-label="Delete"
          data-testid="settings-delete"
          onClick={() => {
            deleteNodes([node.id]);
            onClose();
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}
