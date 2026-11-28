import { useStore } from '../state/store';
import type {
  CalciteNodeType,
  EdgePath,
  EdgeType,
  NodeShape,
} from '../types';

// Top toolbar below the sheet tabs (PLAN.md §R): Office-like tool model.
// Tool select: Select (default) | Node | Arrow, each with its options.
// Freehand + Shapes are reserved slots (deferred, per PLAN.md §8).

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const SHAPES: NodeShape[] = ['rect', 'diamond', 'circle', 'rounded'];
const EDGE_TYPES: EdgeType[] = ['depends-on', 'blocks', 'references', 'implements'];
const EDGE_PATHS: { id: EdgePath; label: string }[] = [
  { id: 'curved', label: 'Curved' },
  { id: 'straight', label: 'Straight' },
  { id: 'step', label: 'L / S step' },
];

const COLOR_PRESETS = [
  null,
  '#e8f0ff',
  '#e6f7e9',
  '#fff4e0',
  '#fbe9ff',
  '#e0f7f7',
  '#ffe9ea',
];

export function Toolbar() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const nodeTool = useStore((s) => s.nodeTool);
  const setNodeTool = useStore((s) => s.setNodeTool);
  const arrowTool = useStore((s) => s.arrowTool);
  const setArrowTool = useStore((s) => s.setArrowTool);

  return (
    <div className="calcite-toolbar">
      <div className="calcite-toolbar-group" role="toolbar">
        <button
          className={tool === 'select' ? 'active' : ''}
          onClick={() => setTool('select')}
          title="Select — move nodes, drag between handles to connect"
        >
          Select
        </button>
        <button
          className={tool === 'node' ? 'active' : ''}
          onClick={() => setTool('node')}
          title="Node — double-click the canvas to place a node"
        >
          Node
        </button>
        <button
          className={tool === 'arrow' ? 'active' : ''}
          onClick={() => setTool('arrow')}
          title="Arrow — click a node, then a target to connect"
        >
          Arrow
        </button>
        <button className="disabled" disabled title="Freehand (deferred, Step M8+)">
          Freehand
        </button>
        <button className="disabled" disabled title="Shapes (deferred, Step M8+)">
          Shapes
        </button>
      </div>

      {tool === 'node' && (
        <>
          <div className="calcite-toolbar-group">
            <label>
              Type
              <select
                value={nodeTool.type}
                onChange={(e) =>
                  setNodeTool({ type: e.target.value as CalciteNodeType })
                }
              >
                {NODE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Shape
              <select
                value={nodeTool.shape}
                onChange={(e) =>
                  setNodeTool({ shape: e.target.value as NodeShape })
                }
              >
                {SHAPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fill
              <input
                type="color"
                value={nodeTool.color ?? '#ffffff'}
                onChange={(e) => setNodeTool({ color: e.target.value })}
                title="Custom fill colour"
              />
              <select
                value={nodeTool.color ?? ''}
                onChange={(e) => setNodeTool({ color: e.target.value || null })}
                title="Preset fills"
              >
                {COLOR_PRESETS.map((c, i) => (
                  <option key={i} value={c ?? ''}>
                    {c ? c : 'default'}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}

      {tool === 'arrow' && (
        <div className="calcite-toolbar-group">
          <label>
            Type
            <select
              value={arrowTool.edgeType}
              onChange={(e) =>
                setArrowTool({ edgeType: e.target.value as EdgeType })
              }
            >
              {EDGE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label>
            Path
            <select
              value={arrowTool.path}
              onChange={(e) =>
                setArrowTool({ path: e.target.value as EdgePath })
              }
            >
              {EDGE_PATHS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}