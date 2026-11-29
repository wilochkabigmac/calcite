import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';
import type {
  CalciteNodeType,
  EdgePath,
  EdgeType,
  NodeShape,
} from '../types';
import {
  ChevronDownIcon,
  CursorIcon,
  FreehandIcon,
  HandIcon,
  PathCurvedIcon,
  PathStepIcon,
  PathStraightIcon,
  PromptIcon,
  ShapeCircleIcon,
  ShapeDiamondIcon,
  ShapeRectIcon,
  ShapeRoundedIcon,
  ShapesIcon,
  StyleSolidIcon,
  StyleDashedIcon,
} from './icons';

// Top toolbar below the sheet tabs (PLAN.md §R): icon tool buttons.
// Node and Arrow are split buttons: clicking the icon activates the tool;
// clicking the chevron opens the shape/path popover under the same button.
// Dropdown items are icon-only (tooltip carries the name). Type dropdowns and
// fill stay inline. Freehand + Shapes are reserved deferred slots.

const NODE_TYPES: CalciteNodeType[] = ['logic', 'note', 'todo', 'media', 'group'];
const EDGE_TYPES: EdgeType[] = ['depends-on', 'blocks', 'references', 'implements'];

const SHAPES: { id: NodeShape; label: string; icon: () => React.ReactElement }[] = [
  { id: 'rect', label: 'Rectangle', icon: ShapeRectIcon },
  { id: 'rounded', label: 'Rounded', icon: ShapeRoundedIcon },
  { id: 'diamond', label: 'Diamond', icon: ShapeDiamondIcon },
  { id: 'circle', label: 'Circle', icon: ShapeCircleIcon },
];

const EDGE_PATHS: { id: EdgePath; label: string; icon: () => React.ReactElement }[] = [
  { id: 'curved', label: 'Curved', icon: PathCurvedIcon },
  { id: 'straight', label: 'Straight', icon: PathStraightIcon },
  { id: 'step', label: 'L / S step', icon: PathStepIcon },
];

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
  const selectedNodeIds = useStore((s) => s.selectedNodeIds);
  const openReview = useStore((s) => s.openReview);

  const shapeMenu = usePopover();
  const pathMenu = usePopover();

  const ShapeGlyph = SHAPES.find((s) => s.id === nodeTool.shape)!.icon;
  const PathGlyph = EDGE_PATHS.find((p) => p.id === arrowTool.path)!.icon;

  return (
    <div className="calcite-toolbar">
      <div className="calcite-tool-wrap">
        <button
          className={`calcite-tool-btn ${tool === 'select' ? 'active' : ''}`}
          onClick={() => setTool('select')}
          title="Cursor — select & move (LMB never pans; middle-drag pans)"
          aria-label="Cursor"
        >
          <CursorIcon />
        </button>
      </div>

      <div className="calcite-tool-wrap">
        <button
          className={`calcite-tool-btn ${tool === 'hand' ? 'active' : ''}`}
          onClick={() => setTool('hand')}
          title="Hand — pan canvas with LMB"
          aria-label="Hand"
        >
          <HandIcon />
        </button>
      </div>

      <div className="calcite-tool-wrap" ref={shapeMenu.ref}>
        <div
          className={`calcite-split-btn ${tool === 'node' ? 'active' : ''}`}
          title="Node — drag on canvas to create (chevron: shape)"
        >
          <button
            className="calcite-split-main"
            onClick={() => setTool('node')}
            aria-label="Node tool"
          >
            <ShapeGlyph />
          </button>
          <button
            className="calcite-split-chevron"
            onClick={() => {
              setTool('node');
              pathMenu.setOpen(false);
              shapeMenu.setOpen(!shapeMenu.open);
            }}
            aria-label="Node shape"
          >
            <ChevronDownIcon />
          </button>
        </div>
        {shapeMenu.open && (
          <div className="calcite-popover icons">
            {SHAPES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={nodeTool.shape === id ? 'active' : ''}
                title={label}
                aria-label={label}
                onClick={() => {
                  setNodeTool({ shape: id });
                  shapeMenu.setOpen(false);
                }}
              >
                <Icon />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="calcite-tool-wrap" ref={pathMenu.ref}>
        <div
          className={`calcite-split-btn ${tool === 'arrow' ? 'active' : ''}`}
          title="Arrow — drag node to node (chevron: path)"
        >
          <button
            className="calcite-split-main"
            onClick={() => setTool('arrow')}
            aria-label="Arrow tool"
          >
            <PathGlyph />
          </button>
          <button
            className="calcite-split-chevron"
            onClick={() => {
              setTool('arrow');
              shapeMenu.setOpen(false);
              pathMenu.setOpen(!pathMenu.open);
            }}
            aria-label="Arrow path"
          >
            <ChevronDownIcon />
          </button>
        </div>
        {pathMenu.open && (
          <div className="calcite-popover icons">
            {EDGE_PATHS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={arrowTool.path === id ? 'active' : ''}
                title={label}
                aria-label={label}
                onClick={() => {
                  setArrowTool({ path: id });
                  pathMenu.setOpen(false);
                }}
              >
                <Icon />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="calcite-toolbar-sep" />

      <button
        className={`calcite-tool-btn ${selectedNodeIds.size ? '' : 'disabled'}`}
        disabled={!selectedNodeIds.size}
        onClick={() => openReview()}
        title="Compile prompt from the selection (Ctrl+Enter)"
        aria-label="Compile prompt"
        data-testid="compile-btn"
      >
        <PromptIcon />
      </button>

      <div className="calcite-toolbar-sep" />

      <button className="calcite-tool-btn disabled" disabled title="Freehand (deferred)">
        <FreehandIcon />
      </button>
      <button className="calcite-tool-btn disabled" disabled title="Shapes (deferred)">
        <ShapesIcon />
      </button>

      {tool === 'node' && (
        <div className="calcite-toolbar-group">
          <label>
            Type
            <select
              value={nodeTool.type}
              onChange={(e) => setNodeTool({ type: e.target.value as CalciteNodeType })}
              title="Type used for newly drawn nodes"
            >
              {NODE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {tool === 'arrow' && (
        <div className="calcite-toolbar-group">
          <label>
            Edge
            <select
              value={arrowTool.edgeType}
              onChange={(e) => setArrowTool({ edgeType: e.target.value as EdgeType })}
              title="Edge type used for newly drawn arrows"
            >
              {EDGE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <div
            className="calcite-style-toggle"
            role="group"
            title="Line style for newly drawn arrows"
          >
            <button
              className={arrowTool.style === 'solid' ? 'active' : ''}
              onClick={() => setArrowTool({ style: 'solid' })}
              title="Solid line"
              aria-label="Solid line"
            >
              <StyleSolidIcon />
            </button>
            <button
              className={arrowTool.style === 'dashed' ? 'active' : ''}
              onClick={() => setArrowTool({ style: 'dashed' })}
              title="Dashed line"
              aria-label="Dashed line"
            >
              <StyleDashedIcon />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}