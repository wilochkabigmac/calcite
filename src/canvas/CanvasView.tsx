import { useCallback, useMemo } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  useReactFlow,
  type Edge as RFEdge,
  type EdgeChangeset,
  type NodeChangeset,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useStore } from '../state/store';
import { newCalciteEdge, newCalciteNode } from '../types';
import type { CalciteNode, CalciteEdge, SheetFile } from '../types';
import {
  CalciteNodeView,
  type CalciteRFNode,
} from './CalciteNodeView';

const nodeTypes = { calcite: CalciteNodeView };

function toRFNode(n: CalciteNode): CalciteRFNode {
  return { id: n.id, type: 'calcite', position: n.position, data: n };
}

function toRFEdge(e: CalciteEdge): RFEdge {
  return {
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label || undefined,
    animated: e.style === 'dashed',
  };
}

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
  const { screenToFlowPosition } = useReactFlow();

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

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!activeSheetId || !connection.source || !connection.target) return;
      const edge = newCalciteEdge(connection.source, connection.target);
      updateSheet(activeSheetId, (draft: SheetFile) => ({
        ...draft,
        edges: [...draft.edges, edge],
      }));
    },
    [activeSheetId, updateSheet],
  );

  const onMoveEnd = useCallback(
    (_: unknown, viewport: { x: number; y: number; zoom: number }) => {
      if (!activeSheetId) return;
      updateSheet(activeSheetId, (draft: SheetFile) => ({ ...draft, viewport }));
    },
    [activeSheetId, updateSheet],
  );

  const onPaneDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (!activeSheetId) return;
      const target = e.target as HTMLElement;
      if (!target.classList.contains('react-flow__pane')) return;
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      const node = newCalciteNode({ x: position.x - 110, y: position.y - 40 });
      updateSheet(activeSheetId, (draft: SheetFile) => ({
        ...draft,
        nodes: [...draft.nodes, node],
      }));
    },
    [activeSheetId, screenToFlowPosition, updateSheet],
  );

  if (!current || !sheet) return null;

  return (
    <div className="calcite-canvas" onDoubleClick={onPaneDoubleClick}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onMoveEnd={onMoveEnd}
        defaultViewport={sheet.viewport}
        fitView={false}
        minZoom={0.1}
        maxZoom={4}
        deleteKeyCode={['Delete']}
      >
        <Background />
        <Controls showInteractive={false} />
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
