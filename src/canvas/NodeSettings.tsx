import { useEffect, useRef } from 'react';
import { useStore } from '../state/store';
import { isStale, type CalciteNode, type CalciteNodeType, type NodeShape, type NodeStatus } from '../types';

// Per-node settings popover (PLAN.md §R Editing): opened from the gear that
// appears beside the hovered node. Holds every field the old inspector had;
// title/content are usually edited inline in the node. Bottom row packs the
// actions as icons: mark-done (check), duplicate (two sheets), delete (bin).

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const SHAPES: NodeShape[] = ['rect', 'rounded', 'diamond', 'circle'];
const STATUSES: NodeStatus[] = ['draft', 'ready', 'done', 'rework']; // prompted is automatic-only

// Fill presets (swatch row) — replaces the native color picker, whose
// hex-presets dropdown panel cannot be themed.
const SWATCHES: { value: string; name: string }[] = [
  { value: '#4f6bed', name: 'Accent' },
  { value: '#2e9e5b', name: 'Green' },
  { value: '#b8860b', name: 'Amber' },
  { value: '#d0603c', name: 'Orange' },
  { value: '#c04545', name: 'Red' },
  { value: '#8e6ec8', name: 'Purple' },
  { value: '#e8e8ec', name: 'Light' },
  { value: '#111318', name: 'Dark' },
];

const GearIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export { GearIcon };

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
  const firstRef = useRef<HTMLInputElement>(null);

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

      <label className="calcite-label">
        Title
        <input
          ref={firstRef}
          value={node.title}
          onChange={(e) => updateNode(node.id, { title: e.target.value })}
          data-testid="settings-title"
        />
      </label>
      <label className="calcite-label">
        Content
        <textarea
          value={node.content}
          rows={5}
          onChange={(e) => updateNode(node.id, { content: e.target.value })}
          data-testid="settings-content"
        />
      </label>
      <div className="calcite-settings-row">
        <label className="calcite-label">
          Type
          <select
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
      <div className="calcite-label">
        Fill
        <div className="calcite-swatch-row">
          {SWATCHES.map((c) => (
            <button
              key={c.value}
              className={`calcite-swatch ${node.color === c.value ? 'active' : ''}`}
              style={{ background: c.value }}
              title={c.name}
              aria-label={c.name}
              onClick={() => updateNode(node.id, { color: c.value })}
            />
          ))}
          <button
            className={`calcite-swatch calcite-swatch-none ${node.color === null ? 'active' : ''}`}
            title="Default (no fill)"
            aria-label="Default (no fill)"
            onClick={() => updateNode(node.id, { color: null })}
          />
        </div>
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
