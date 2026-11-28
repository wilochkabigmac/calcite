import { useCallback, useMemo, useRef } from 'react';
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

function toRFNode(n: CalciteNode): CalciteRFNode {
  return { id: n.id, type: 'calcite', position: n.position, data: n };
}

// toRFEdge keeps type/data so edges round-trip through the store.
function toRFEdge(e: CalciteEdge): RFEdge {
  return { id: e.id, source: e.source, target: e.target, type: 'calcite', data: e };
}

type PathParams = Parameters<typeof getBezierPath>[0];

// Edge path per PLAN.md: straight | curved | step.
function edgePathFor(
  path: EdgePath,
  p: PathParams,
): [string, number, number] {
  const [d, lx, ly] = path === 'straight'
    ? getStraightPath(p)
    : path === 'step'
      ? getSmoothStepPath(p)
      : getBezierPath(p);
  return [d, lx, ly];
}

// Custom edge renderer: curved = bezier, straight = straight, step = smoothstep.
function CalciteEdgeView(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    data,
    markerEnd,
    style,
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
  // Arrow-tool source tracking: click node to arm, click target to connect.
  const arrowSourceRef = useRef<string | null>(null);

  const rfNodes = useMemo<CalciteRFNode[]>(
    () => (sheet ? sheet.nodes.map(toRFNode) : []),
    [sheet],
  );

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

  const onNodeClick = useCallback(
    (_e: React.MouseEvent, node: CalciteRFNode) => {
      if (tool !== 'arrow') return;
      const armed = arrowSourceRef.current;
      if (armed && armed !== node.id) {
        addEdgeWith(armed, node.id);
        arrowSourceRef.current = null;
      } else {
        arrowSourceRef.current = node.id;
      }
    },
    [tool, addEdgeWith],
  );

  const onPaneClick = useCallback(() => {
    if (tool === 'arrow') arrowSourceRef.current = null;
  }, [tool]);

  const onMoveEnd = useCallback(
    (_: unknown, viewport: { x: number; y: number; zoom: number }) => {
      if (!activeSheetId) return;
      updateSheet(activeSheetId, (draft: SheetFile) => ({ ...draft, viewport }));
    },
    [activeSheetId, updateSheet],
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
        { x: position.x - 110, y: position.y - 40 },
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

  if (!current || !sheet) return null;

  return (
    <div
      className={`calcite-canvas tool-${tool}`}
      onDoubleClick={onPaneDoubleClick}
      onClick={onPaneClick}
      onKeyDown={(e) => {
        if (e.key === 'Escape') arrowSourceRef.current = null;
      }}
      tabIndex={0}
    >
      <div className="calcite-canvas-controls">
        <button onClick={() => zoomBy(1.2)} title="Zoom in">+</button>
        <button onClick={() => zoomBy(1 / 1.2)} title="Zoom out">−</button>
        <button onClick={fitView} title="Fit / reset view">::</button>
      </div>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onMoveEnd={onMoveEnd}
        defaultViewport={sheet.viewport}
        fitView={false}
        zoomOnDoubleClick={false}
        minZoom={0.1}
        maxZoom={4}
        deleteKeyCode={['Delete']}
        connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
      </ReactFlow>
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