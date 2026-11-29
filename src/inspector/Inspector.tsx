import { useStore } from '../state/store';
import type { EdgePath, EdgeType, EdgeStyle } from '../types';

// Edge-only panel (PLAN.md §R Editing): node content is edited inline in the
// node card and via the per-node settings popover; edges still get this panel
// when selected. Renders nothing when no edge is selected.

const EDGE_TYPES: EdgeType[] = ['depends-on', 'blocks', 'references', 'implements'];
const EDGE_PATHS: EdgePath[] = ['curved', 'straight', 'step'];
const EDGE_STYLES: EdgeStyle[] = ['solid', 'dashed'];

export function Inspector() {
  const selectedEdgeId = useStore((s) => s.selectedEdgeId);
  const sheet = useStore((s) =>
    s.activeSheetId ? s.sheets[s.activeSheetId] : undefined,
  );
  const updateSheet = useStore((s) => s.updateSheet);
  const activeSheetId = useStore((s) => s.activeSheetId);

  if (!sheet || !selectedEdgeId) return null;

  const edge = sheet.edges.find((e) => e.id === selectedEdgeId);
  if (!edge) return null;

  const updateEdge = (patch: Partial<typeof edge>) => {
    if (!activeSheetId) return;
    updateSheet(activeSheetId, (draft) => ({
      ...draft,
      edges: draft.edges.map((e) => (e.id === edge.id ? { ...e, ...patch } : e)),
    }));
  };

  return (
    <aside className="calcite-inspector calcite-edge-panel">
      <div className="calcite-panel-header">
        <span>Edge</span>
      </div>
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
    </aside>
  );
}
