import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  BaseEdge,
  BezierEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useReactFlow,
  type Edge as RFEdge,
  type EdgeProps,
  type EdgeChangeset,
  type NodeChangeset,
  type Connection,
  type Viewport,
  Position,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useStore } from '../state/store';
import { newCalciteEdge, newCalciteNode } from '../types';
import type { CalciteNode, CalciteEdge, EdgePath, SheetFile } from '../types';
import {
  CalciteNodeView,
  type CalciteRFNode,
} from './CalciteNodeView';

const nodeTypes = { calcite: CalciteNodeView };
const DEFAULT_NODE = { w: 220, h: 120 };
const MIN_PREVIEW = 30;

function toRFNode(n: CalciteNode): CalciteRFNode {
  return { id: n.id, type: 'calcite', position: n.position, data: n };
}

function toRFEdge(e: CalciteEdge): RFEdge {
  return { id: e.id, source: e.source, target: e.target, type: 'calcite', data: e };
}

type PathParams = Parameters<typeof getBezierPath>[0];

function edgePathFor(path: EdgePath, p: PathParams): [string, number, number] {
  const [d, lx, ly] =
    path === 'straight'
      ? getStraightPath(p)
      : path === 'step'
        ? getSmoothStepPath(p)
        : getBezierPath(p);
  return [d, lx, ly];
}

function CalciteEdgeView(props: EdgeProps) {
  const {
    id, sourceX, sourceY, targetX, targetY,
    sourcePosition, targetPosition, data, markerEnd, style,
  } = props;
  const calcite = data as unknown as CalciteEdge | undefined;
  const edgePath = calcite?.path ?? 'curved';

  if (edgePath === 'curved') {
    return <BezierEdge {...props} />;
  }
  const [path, labelX, labelY] = edgePathFor(edgePath, {
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  });
  const label = calcite?.label;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {label && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan"
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              background: 'var(--panel)',
              padding: '1px 4px',
              fontSize: 11,
              borderRadius: 4,
              pointerEvents: 'all',
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const edgeTypes = { calcite: CalciteEdgeView };

function withUpdated(node: CalciteNode): CalciteNode {
  return { ...node, updatedAt: new Date().toISOString() };
}

// --- interaction state (PLAN.md §R "Toolbar modes & mouse interaction rules") ---
interface ArrowPreview {
  sourceId: string;
  from: { x: number; y: number }; // flow coords
  to: { x: number; y: number };   // flow coords
}

function CanvasInner() {
  const current = useStore((s) => s.current);
  const activeSheetId = useStore((s) => s.activeSheetId);
  const sheet = useStore((s) =>
    s.activeSheetId ? s.sheets[s.activeSheetId] : undefined,
  );
  const updateSheet = useStore((s) => s.updateSheet);
  const tool = useStore((s) => s.tool);
  const nodeTool = useStore((s) => s.nodeTool);
  const arrowTool = useStore((s) => s.arrowTool);

  const { screenToFlowPosition, setViewport, getViewport } = useReactFlow();

  const arrowSourceRef = useRef<string | null>(null);
  const [previewNode, setPreviewNode] = useState<CalciteNode | null>(null);
  const [arrowPreview, setArrowPreview] = useState<ArrowPreview | null>(null);
  const creatingRef = useRef<{ x0: number; y0: number } | null>(null);

  // Cancel any in-progress gesture on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        creatingRef.current = null;
        setPreviewNode(null);
        setArrowPreview(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Global mousemove/mouseup for live previews (attached only while a gesture
  // is in flight, so idle cost is zero).
  useEffect(() => {
    if (!previewNode && !arrowPreview) return;

    const onMove = (e: MouseEvent) => {
      if (creatingRef.current) {
        const cur = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const { x0, y0 } = creatingRef.current;
        setPreviewNode((p) =>
          p
            ? {
                ...p,
                position: { x: Math.min(x0, cur.x), y: Math.min(y0, cur.y) },
                size: {
                  w: Math.max(MIN_PREVIEW, Math.abs(cur.x - x0)),
                  h: Math.max(MIN_PREVIEW, Math.abs(cur.y - y0)),
                },
              }
            : p,
        );
      }
      if (arrowSourceRef.current) {
        const to = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        setArrowPreview((p) => (p ? { ...p, to } : p));
      }
    };

    const onUp = (e: MouseEvent) => {
      // Node creation: release commits the previewed size; a bare click
      // (below threshold) creates the default size.
      if (creatingRef.current) {
        const start = creatingRef.current;
        creatingRef.current = null;
        if (previewNode && activeSheetId) {
          const clicked =
            Math.abs(previewNode.size.w - MIN_PREVIEW) < 1 &&
            Math.abs(previewNode.size.h - MIN_PREVIEW) < 1;
          const node: CalciteNode = clicked
            ? newCalciteNode({ x: start.x0, y: start.y0 }, nodeTool)
            : previewNode;
          updateSheet(activeSheetId, (draft: SheetFile) => ({
            ...draft,
            nodes: [...draft.nodes, node],
          }));
        }
        setPreviewNode(null);
        return;
      }
      // Arrow creation: finalize only when released on a node.
      if (arrowSourceRef.current) {
        const sourceId = arrowSourceRef.current;
        arrowSourceRef.current = null;
        setArrowPreview(null);
        const el = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest('.react-flow__node');
        const targetId = el?.getAttribute('data-id');
        if (targetId && targetId !== sourceId && activeSheetId) {
          const edge = newCalciteEdge(sourceId, targetId, arrowTool);
          updateSheet(activeSheetId, (draft: SheetFile) => ({
            ...draft,
            edges: [...draft.edges, edge],
          }));
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [previewNode, arrowPreview, activeSheetId, nodeTool, arrowTool, updateSheet, screenToFlowPosition]);

  const rfNodes = useMemo<CalciteRFNode[]>(() => {
    if (!sheet) return [];
    const base = sheet.nodes.map(toRFNode);
    if (previewNode) {
      base.push({
        id: previewNode.id,
        type: 'calcite',
        position: previewNode.position,
        data: previewNode,
        className: 'calcite-preview-node',
        style: { height: previewNode.size.h },
        draggable: false,
        selectable: false,
      });
    }
    return base;
  }, [sheet, previewNode]);

  const rfEdges = useMemo<RFEdge[]>(
    () => (sheet ? sheet.edges.map(toRFEdge) : []),
    [sheet],
  );

  const onNodesChange = useCallback(
    (changes: NodeChangeset<CalciteRFNode>) => {
      if (!activeSheetId || changes.isEmpty()) return;
      updateSheet(activeSheetId, (draft: SheetFile) => {
        const next = changes.applyTo(draft.nodes.map(toRFNode));
        const nextById = new Map(next.map((n) => [n.id, n]));
        return {
          ...draft,
          nodes: draft.nodes
            .filter((n) => nextById.has(n.id))
            .map((n) => {
              const rfn = nextById.get(n.id)!;
              const moved =
                rfn.position.x !== n.position.x ||
                rfn.position.y !== n.position.y;
              return moved ? withUpdated({ ...n, position: rfn.position }) : n;
            }),
        };
      });
    },
    [activeSheetId, updateSheet],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<RFEdge>) => {
      if (!activeSheetId || changes.isEmpty()) return;
      updateSheet(activeSheetId, (draft: SheetFile) => {
        const next = changes.applyTo(draft.edges.map(toRFEdge));
        const kept = new Set(next.map((e) => e.id));
        return { ...draft, edges: draft.edges.filter((e) => kept.has(e.id)) };
      });
    },
    [activeSheetId, updateSheet],
  );

  const addEdgeWith = useCallback(
    (source: string, target: string) => {
      if (!activeSheetId || source === target) return;
      const edge = newCalciteEdge(source, target, arrowTool);
      updateSheet(activeSheetId, (draft: SheetFile) => ({
        ...draft,
        edges: [...draft.edges, edge],
      }));
    },
    [activeSheetId, arrowTool, updateSheet],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      addEdgeWith(connection.source, connection.target);
    },
    [addEdgeWith],
  );

  const onMoveEnd = useCallback(
    (_: unknown, viewport: { x: number; y: number; zoom: number }) => {
      if (!activeSheetId) return;
      updateSheet(activeSheetId, (draft: SheetFile) => ({ ...draft, viewport }));
    },
    [activeSheetId, updateSheet],
  );

  // Mouse mode orchestration per PLAN.md:
  // node tool: LMB down on empty pane -> drag-to-size preview.
  // arrow tool: LMB down on a node -> drag arrow preview.
  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element;

      if (tool === 'node') {
        if (target.closest('.react-flow__node')) return; // let RF move it
        if (!target.classList.contains('react-flow__pane')) return;
        const start = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        creatingRef.current = { x0: start.x, y0: start.y };
        const node = newCalciteNode(
          { x: start.x, y: start.y },
          nodeTool,
        );
        node.size = { w: MIN_PREVIEW, h: MIN_PREVIEW };
        setPreviewNode(node);
        e.preventDefault();
        return;
      }

      if (tool === 'arrow') {
        const nodeEl = target.closest('.react-flow__node');
        if (!nodeEl) return; // click on pane cancels / does nothing
        const sourceId = nodeEl.getAttribute('data-id');
        if (!sourceId) return;
        const rect = nodeEl.getBoundingClientRect();
        const from = screenToFlowPosition({
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
        });
        arrowSourceRef.current = sourceId;
        setArrowPreview({ sourceId, from, to: from });
        e.preventDefault();
      }
    },
    [tool, nodeTool, screenToFlowPosition],
  );

  const onPaneDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (!activeSheetId || tool !== 'node') return;
      const target = e.target as HTMLElement;
      if (
        !target.classList.contains('react-flow__pane') &&
        !target.closest('.react-flow__pane')
      )
        return;
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const node = newCalciteNode(
        { x: position.x - DEFAULT_NODE.w / 2, y: position.y - DEFAULT_NODE.h / 2 },
        nodeTool,
      );
      updateSheet(activeSheetId, (draft: SheetFile) => ({
        ...draft,
        nodes: [...draft.nodes, node],
      }));
    },
    [activeSheetId, tool, nodeTool, screenToFlowPosition, updateSheet],
  );

  const fitView = useCallback(() => {
    setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 200 });
  }, [setViewport]);

  const zoomBy = useCallback(
    (factor: number) => {
      const vp = getViewport();
      setViewport(
        { ...vp, zoom: Math.min(4, Math.max(0.1, vp.zoom * factor)) },
        { duration: 150 },
      );
    },
    [getViewport, setViewport],
  );

  // Live preview arrow overlay (screen coords from flow coords + viewport).
  const arrowOverlay = useMemo(() => {
    if (!arrowPreview) return null;
    const vp: Viewport = getViewport();
    const sx = arrowPreview.from.x * vp.zoom + vp.x;
    const sy = arrowPreview.from.y * vp.zoom + vp.y;
    const tx = arrowPreview.to.x * vp.zoom + vp.x;
    const ty = arrowPreview.to.y * vp.zoom + vp.y;
    const [d] = edgePathFor(arrowTool.path, {
      sourceX: sx,
      sourceY: sy,
      targetX: tx,
      targetY: ty,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
    });
    return (
      <svg className="calcite-arrow-overlay">
        <path d={d} className="calcite-arrow-preview" />
      </svg>
    );
  }, [arrowPreview, arrowTool.path, getViewport]);

  if (!current || !sheet) return null;

  return (
    <div
      className={`calcite-canvas tool-${tool}`}
      onDoubleClick={onPaneDoubleClick}
      onMouseDown={onMouseDown}
      tabIndex={0}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onMoveEnd={onMoveEnd}
        defaultViewport={sheet.viewport}
        fitView={false}
        zoomOnDoubleClick={false}
        // Global rule: LMB never pans except Hand mode; middle-drag pans always.
        panOnDrag={tool === 'hand' ? true : [1]}
        selectionOnDrag={tool === 'select'}
        nodesDraggable={tool !== 'hand' && tool !== 'arrow'}
        minZoom={0.1}
        maxZoom={4}
        deleteKeyCode={['Delete']}
        connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
      </ReactFlow>
      {arrowOverlay}
      <div className="calcite-canvas-controls">
        <button onClick={() => zoomBy(1.2)} title="Zoom in">+</button>
        <button onClick={() => zoomBy(1 / 1.2)} title="Zoom out">−</button>
        <button onClick={fitView} title="Fit / reset view">::</button>
      </div>
    </div>
  );
}

export function CanvasView() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}