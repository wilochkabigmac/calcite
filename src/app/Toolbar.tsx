import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import type {
  CalciteNodeType,
  EdgePath,
  EdgeType,
  NodeShape,
} from '../types';
import {
  ArrowToolIcon,
  ChevronDownIcon,
  CursorIcon,
  FreehandIcon,
  HandIcon,
  NodeToolIcon,
  ShapesIcon,
} from './icons';

// Top toolbar below the sheet tabs (PLAN.md §R): icon tool buttons.
// Shape (node) and Path (arrow) dropdowns open as popovers under their tool
// button; type dropdowns and fill stay inline. Freehand + Shapes are reserved
// deferred slots.

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const SHAPES: { id: NodeShape; label: string }[] = [
  { id: 'rect', label: 'Rectangle' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'circle', label: 'Circle' },
];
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

const SHAPE_ICON: Record<NodeShape, string> = {
  rect: '▢',
  rounded: '▣',
  diamond: '◇',
  circle: '○',
};

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as HTMLElement)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  return { open, setOpen, ref };
}

export function Toolbar() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const nodeTool = useStore((s) => s.nodeTool);
  const setNodeTool = useStore((s) => s.setNodeTool);
  const arrowTool = useStore((s) => s.arrowTool);
  const setArrowTool = useStore((s) => s.setArrowTool);

  const shapeMenu = usePopover();
  const pathMenu = usePopover();

  const tools: {
    id: typeof tool;
    label: string;
    icon: () => React.ReactElement;
  }[] = [
    { id: 'select', label: 'Cursor — select & move', icon: CursorIcon },
    { id: 'hand', label: 'Hand — pan canvas', icon: HandIcon },
    { id: 'node', label: 'Node — drag to create', icon: NodeToolIcon },
    { id: 'arrow', label: 'Arrow — drag node to node', icon: ArrowToolIcon },
  ];

  return (
    <div className="calcite-toolbar">
      {tools.map(({ id, label, icon: Icon }) => (
        <div key={id} className="calcite-tool-wrap">
          <button
            className={`calcite-tool-btn ${tool === id ? 'active' : ''}`}
            onClick={() => {
              setTool(id);
              shapeMenu.setOpen(false);
              pathMenu.setOpen(false);
            }}
            title={label}
            aria-label={label}
          >
            <Icon />
          </button>
        </div>
      ))}

      <div className="calcite-tool-wrap" ref={shapeMenu.ref}>
        <button
          className={`calcite-tool-btn with-chevron ${tool === 'node' ? 'active' : ''}`}
          onClick={() => {
            if (tool !== 'node') setTool('node');
            shapeMenu.setOpen(!shapeMenu.open);
          }}
          title={`Shape: ${nodeTool.shape}`}
        >
          <span className="calcite-shape-glyph">{SHAPE_ICON[nodeTool.shape]}</span>
          <ChevronDownIcon />
        </button>
        {shapeMenu.open && (
          <div className="calcite-popover">
            {SHAPES.map((s) => (
              <button
                key={s.id}
                className={nodeTool.shape === s.id ? 'active' : ''}
                onClick={() => {
                  setNodeTool({ shape: s.id });
                  shapeMenu.setOpen(false);
                }}
              >
                <span className="calcite-shape-glyph">{SHAPE_ICON[s.id]}</span>
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="calcite-tool-wrap" ref={pathMenu.ref}>
        <button
          className={`calcite-tool-btn with-chevron ${tool === 'arrow' ? 'active' : ''}`}
          onClick={() => {
            if (tool !== 'arrow') setTool('arrow');
            pathMenu.setOpen(!pathMenu.open);
          }}
          title={`Path: ${arrowTool.path}`}
        >
          <ArrowToolIcon />
          <ChevronDownIcon />
        </button>
        {pathMenu.open && (
          <div className="calcite-popover">
            {EDGE_PATHS.map((p) => (
              <button
                key={p.id}
                className={arrowTool.path === p.id ? 'active' : ''}
                onClick={() => {
                  setArrowTool({ path: p.id });
                  pathMenu.setOpen(false);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="calcite-toolbar-sep" />

      <button className="calcite-tool-btn disabled" disabled title="Freehand (deferred)">
        <FreehandIcon />
      </button>
      <button className="calcite-tool-btn disabled" disabled title="Shapes (deferred)">
        <ShapesIcon />
      </button>

      <div className="calcite-toolbar-sep" />

      <div className="calcite-toolbar-group">
        <label>
          Type
          <select
            value={nodeTool.type}
            onChange={(e) => setNodeTool({ type: e.target.value as CalciteNodeType })}
            title="Node type"
          >
            {NODE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label title="Fill colour">
          Fill
          <input
            type="color"
            value={nodeTool.color ?? '#ffffff'}
            onChange={(e) => setNodeTool({ color: e.target.value })}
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
        <label>
          Edge
          <select
            value={arrowTool.edgeType}
            onChange={(e) => setArrowTool({ edgeType: e.target.value as EdgeType })}
            title="Edge type"
          >
            {EDGE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}