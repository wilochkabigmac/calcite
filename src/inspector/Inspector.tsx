import { useEffect, useRef } from 'react';
import { useStore } from '../state/store';
import { isStale } from '../types';
import type {
  CalciteNodeType,
  EdgePath,
  EdgeType,
  EdgeStyle,
  NodeShape,
  NodeStatus,
} from '../types';

// Right inspector panel (PLAN.md Step 2 / Editing rule): edits all fields of
// the selected node or edge; bulk status/delete/duplicate for multi-select.

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const SHAPES: NodeShape[] = ['rect', 'rounded', 'diamond', 'circle'];
const STATUSES: NodeStatus[] = ['draft', 'ready', 'done', 'rework']; // prompted is automatic-only
const EDGE_TYPES: EdgeType[] = ['depends-on', 'blocks', 'references', 'implements'];
const EDGE_PATHS: EdgePath[] = ['curved', 'straight', 'step'];
const EDGE_STYLES: EdgeStyle[] = ['solid', 'dashed'];

export function Inspector() {
  const selectedNodeIds = useStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useStore((s) => s.selectedEdgeId);
  const sheet = useStore((s) =>
    s.activeSheetId ? s.sheets[s.activeSheetId] : undefined,
  );
  const updateNode = useStore((s) => s.updateNode);
  const setStatus = useStore((s) => s.setStatus);
  const markDone = useStore((s) => s.markDone);
  const duplicateNodes = useStore((s) => s.duplicateNodes);
  const deleteNodes = useStore((s) => s.deleteNodes);
  const updateSheet = useStore((s) => s.updateSheet);
  const activeSheetId = useStore((s) => s.activeSheetId);
  const inspectorFocus = useStore((s) => s.inspectorFocus);

  const titleRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!inspectorFocus) return;
    const el = inspectorFocus.field === 'title' ? titleRef.current : contentRef.current;
    el?.focus();
    el?.select();
  }, [inspectorFocus]);

  if (!sheet) return null;

  const node =
    selectedNodeIds.size === 1
      ? sheet.nodes.find((n) => n.id === [...selectedNodeIds][0])
      : undefined;
  const edge = selectedEdgeId ? sheet.edges.find((e) => e.id === selectedEdgeId) : undefined;

  const updateEdge = (patch: Partial<typeof edge>) => {
    if (!edge || !activeSheetId) return;
    updateSheet(activeSheetId, (draft) => ({
      ...draft,
      edges: draft.edges.map((e) => (e.id === edge.id ? { ...e, ...patch } : e)),
    }));
  };

  return (
    <aside className="calcite-inspector">
      <div className="calcite-panel-header">
        <span>Inspector</span>
      </div>

      {node && (
        <div className="calcite-inspector-body">
          {isStale(node) && (
            <div className="calcite-stale-warning">
              Changed since marked {node.status === 'done' ? 'done' : 'prompted'} — stale
            </div>
          )}
          <label className="calcite-label">
            Title
            <input
              ref={titleRef}
              value={node.title}
              onChange={(e) => updateNode(node.id, { title: e.target.value })}
              data-testid="inspector-title"
            />
          </label>
          <label className="calcite-label">
            Content
            <textarea
              ref={contentRef}
              value={node.content}
              rows={6}
              onChange={(e) => updateNode(node.id, { content: e.target.value })}
              data-testid="inspector-content"
            />
          </label>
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
          <label className="calcite-label">
            Status
            <select
              value={node.status}
              onChange={(e) => setStatus([node.id], e.target.value as NodeStatus)}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
              <option value="prompted" disabled>prompted (automatic)</option>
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
          <label className="calcite-label">
            Fill
            <input
              type="color"
              value={node.color ?? '#ffffff'}
              onChange={(e) => updateNode(node.id, { color: e.target.value })}
            />
          </label>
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
          <div className="calcite-inspector-actions">
            {isStale(node) && (
              <button className="primary" onClick={() => markDone([node.id])}>
                Re-mark done
              </button>
            )}
            {node.status !== 'done' && !isStale(node) && (
              <button className="primary" onClick={() => markDone([node.id])}>
                Mark done
              </button>
            )}
            <button onClick={() => duplicateNodes([node.id])}>Duplicate</button>
            <button className="danger" onClick={() => deleteNodes([node.id])}>
              Delete
            </button>
          </div>
        </div>
      )}

      {!node && edge && (
        <div className="calcite-inspector-body">
          <label className="calcite-label">
            Type
            <select
              value={edge.edgeType}
              onChange={(e) => updateEdge({ edgeType: e.target.value as EdgeType })}
            >
              {EDGE_TYPES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="calcite-label">
            Path
            <select
              value={edge.path}
              onChange={(e) => updateEdge({ path: e.target.value as EdgePath })}
            >
              {EDGE_PATHS.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="calcite-label">
            Label
            <input
              value={edge.label}
              onChange={(e) => updateEdge({ label: e.target.value })}
            />
          </label>
          <label className="calcite-label">
            Style
            <select
              value={edge.style}
              onChange={(e) => updateEdge({ style: e.target.value as EdgeStyle })}
            >
              {EDGE_STYLES.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
          <div className="calcite-inspector-actions">
            <button
              className="danger"
              onClick={() =>
                activeSheetId &&
                updateSheet(activeSheetId, (draft) => ({
                  ...draft,
                  edges: draft.edges.filter((e) => e.id !== edge.id),
                }))
              }
            >
              Delete edge
            </button>
          </div>
        </div>
      )}

      {!node && !edge && selectedNodeIds.size > 1 && (
        <div className="calcite-inspector-body">
          <div className="calcite-hint">{selectedNodeIds.size} nodes selected</div>
          <label className="calcite-label">
            Set status for all
            <select
              value=""
              onChange={(e) => e.target.value && setStatus([...selectedNodeIds], e.target.value as NodeStatus)}
            >
              <option value="">choose…</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <div className="calcite-inspector-actions">
            <button className="primary" onClick={() => markDone([...selectedNodeIds])}>
              Mark all done
            </button>
            <button onClick={() => duplicateNodes([...selectedNodeIds])}>Duplicate all</button>
            <button className="danger" onClick={() => deleteNodes([...selectedNodeIds])}>
              Delete all
            </button>
          </div>
        </div>
      )}

      {!node && !edge && selectedNodeIds.size <= 1 && (
        <div className="calcite-empty">
          Select a node or edge to edit it. Double-click a node to jump here.
        </div>
      )}
    </aside>
  );
}