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
  NodeChangeset,
  EdgeChangeset,
  useReactFlow,
  type Edge as RFEdge,
  type EdgeProps,
  type NodeChangeset as NodeChangesetT,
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
  const selectedNodeIds = useStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useStore((s) => s.selectedEdgeId);
  const setSelectedNodes = useStore((s) => s.setSelectedNodes);
  const setSelectedEdge = useStore((s) => s.setSelectedEdge);
  const focusInspector = useStore((s) => s.focusInspector);
  const setStatus = useStore((s) => s.setStatus);
  const markDone = useStore((s) => s.markDone);
  const duplicateNodes = useStore((s) => s.duplicateNodes);
  const deleteNodes = useStore((s) => s.deleteNodes);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);

  const { screenToFlowPosition, setViewport, getViewport } = useReactFlow();

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  // Selection lives in the store (the inspector + shortcuts need it).
  // RF v13 applies selection through node objects; we mirror it here and
  // stamp it onto rendered nodes.
  const selectedIds = useStore((s) => s.selectedNodeIds);
  const setSelectedIds = useStore((s) => s.setSelectedNodes);

  // Stable RF node identities. RF v13 hides nodes (`visibility: hidden`)
  // until measured; handing it fresh objects on every store update resets
  // measurement and makes nodes vanish in webviews where ResizeObserver
  // timing differs. Reuse the previous RF object unless the node or its
  // selection actually changed.
  const rfCacheRef = useRef(new Map<string, CalciteRFNode>());

  const [previewNode, setPreviewNode] = useState<CalciteNode | null>(null);
  const [arrowPreview, setArrowPreview] = useState<ArrowPreview | null>(null);

  // Gesture state: refs mirror the preview states so window-level handlers
  // always read fresh values without re-binding on every mousemove.
  const previewRef = useRef<CalciteNode | null>(null);
  const gestureRef = useRef<{
    creating: { x0: number; y0: number } | null;
    arrowFrom: { id: string; x: number; y: number } | null;
    marquee: { x1: number; y1: number } | null;
    dragged: boolean;
  }>({ creating: null, arrowFrom: null, marquee: null, dragged: false });

  // App-owned marquee selection rect (screen coords, relative to the canvas
  // wrapper). PLAN.md: a node is selected iff its rect intersects the marquee.
  const [marquee, setMarquee] = useState<{ left: number; top: number; w: number; h: number } | null>(null);

  const setPreview = useCallback((n: CalciteNode | null) => {
    previewRef.current = n;
    setPreviewNode(n);
  }, []);

  // Cancel any in-progress gesture on Escape.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        gestureRef.current.creating = null;
        gestureRef.current.arrowFrom = null;
        gestureRef.current.marquee = null;
        setPreview(null);
        setArrowPreview(null);
        setMarquee(null);
        setContextMenu(null);
        setSelectedNodes(new Set());
        setSelectedEdge(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPreview, setSelectedNodes, setSelectedEdge]);

  const rfNodes = useMemo<CalciteRFNode[]>(() => {
    if (!sheet) return [];
    const cache = rfCacheRef.current;
    const nextCache = new Map<string, CalciteRFNode>();
    const base = sheet.nodes.map((n) => {
      const sel = selectedIds.has(n.id);
      const prev = cache.get(n.id);
      if (prev && prev.data === n && prev.selected === sel) {
        nextCache.set(n.id, prev);
        return prev;
      }
      const rf: CalciteRFNode = { ...toRFNode(n), selected: sel };
      nextCache.set(n.id, rf);
      return rf;
    });
    rfCacheRef.current = nextCache;
    if (previewNode) {
      base.push({
        id: previewNode.id,
        type: 'calcite',
        position: previewNode.position,
        data: previewNode,
        className: 'calcite-preview-node',
        style: { height: previewNode.size.h },
        selected: false,
        draggable: false,
        selectable: false,
      });
    }
    return base;
  }, [sheet, previewNode, selectedIds]);

  const rfEdges = useMemo<RFEdge[]>(
    () => (sheet ? sheet.edges.map((e) => ({ ...toRFEdge(e), selected: e.id === selectedEdgeId })) : []),
    [sheet, selectedEdgeId],
  );

  const onNodesChange = useCallback(
    (changes: NodeChangesetT<CalciteRFNode>) => {
      if (!activeSheetId || changes.isEmpty()) return;

      // Selection is component state, not persisted sheet data. Guard: when
      // nothing actually changes, return `prev` so no re-render happens —
      // prevents select-echo loops between us and RF.
      const selectChanges = changes.getByType('select');
      if (selectChanges.length) {
        const current = useStore.getState().selectedNodeIds;
        const next = new Set(current);
        let changed = false;
        for (const c of selectChanges) {
          if (c.selected ? !next.has(c.id) : next.has(c.id)) {
            changed = true;
            if (c.selected) next.add(c.id);
            else next.delete(c.id);
          }
        }
        if (changed) setSelectedIds(next);
      }

      // Only position and removal reach the store. Ignoring dimension/select
      // changes is critical: rebuilding sheet state for RF's internal churn
      // re-triggers RF's measuring loop and the debounced save never settles.
      const list = changes.toArray();
      const meaningful = list.filter(
        (c) => c.type === 'position' || c.type === 'remove',
      );
      if (!meaningful.length) return;

      updateSheet(activeSheetId, (draft: SheetFile) => {
        const rf = draft.nodes.map(toRFNode);
        const subset = new NodeChangeset<CalciteRFNode>([]);
        for (const c of meaningful) subset.add(c);
        const next = subset.applyTo(rf);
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

      const selectChanges = changes.getByType('select');
      if (selectChanges.length) {
        const last = selectChanges[selectChanges.length - 1];
        setSelectedEdge(last.selected ? last.id : null);
      }

      const meaningful = changes
        .toArray()
        .filter((c) => c.type === 'remove');
      if (!meaningful.length) return;
      updateSheet(activeSheetId, (draft: SheetFile) => {
        const subset = new EdgeChangeset<RFEdge>([]);
        for (const c of meaningful) subset.add(c);
        const next = subset.applyTo(draft.edges.map(toRFEdge));
        const kept = new Set(next.map((e) => e.id));
        return { ...draft, edges: draft.edges.filter((e) => kept.has(e.id)) };
      });
    },
    [activeSheetId, updateSheet, setSelectedEdge],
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

  // React Flow v13 renders the pane as the topmost layer and routes events
  // itself; node wrappers never receive pointer events. Find the node under a
  // screen point geometrically instead of trusting event targets.
  function nodeAtPoint(clientX: number, clientY: number): string | null {
    for (const el of document.querySelectorAll<HTMLElement>('.react-flow__node')) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return el.getAttribute('data-id');
      }
    }
    return null;
  }

  // Mouse mode orchestration per PLAN.md. Native CAPTURE-phase listener on
  // the canvas wrapper, so RF's own pane routing never swallows our gestures.
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    if (tool !== 'node' && tool !== 'arrow' && tool !== 'select') return;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if ((e.target as Element).closest('.calcite-canvas-controls')) return;
      if ((e.target as Element).closest('.calcite-context-menu')) return;

      if (tool === 'select') {
        // Pressing on a node lets RF handle click-select/drag; empty canvas
        // starts the app-owned marquee.
        if (nodeAtPoint(e.clientX, e.clientY)) return;
        e.preventDefault();
        e.stopPropagation();
        const r = el.getBoundingClientRect();
        gestureRef.current = {
          creating: null,
          arrowFrom: null,
          marquee: { x1: e.clientX - r.left, y1: e.clientY - r.top },
          dragged: false,
        };
        setMarquee({ left: e.clientX - r.left, top: e.clientY - r.top, w: 0, h: 0 });
        return;
      }

      if (tool === 'node') {
        // Pressing on an existing node lets RF move it; only empty canvas
        // starts the drag-to-size creation preview.
        if (nodeAtPoint(e.clientX, e.clientY)) return;
        e.preventDefault();
        e.stopPropagation();
        const start = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        gestureRef.current = {
          creating: { x0: start.x, y0: start.y },
          arrowFrom: null,
          marquee: null,
          dragged: false,
        };
        const node = newCalciteNode({ x: start.x, y: start.y }, nodeTool);
        node.size = { w: MIN_PREVIEW, h: MIN_PREVIEW };
        setPreview(node);
        return;
      }

      // tool === 'arrow': press on a node to arm the source.
      const sourceId = nodeAtPoint(e.clientX, e.clientY);
      if (!sourceId) return;
      e.preventDefault();
      e.stopPropagation();
      const nodeEl = document.querySelector<HTMLElement>(
        `.react-flow__node[data-id="${sourceId}"]`,
      );
      const r = nodeEl?.getBoundingClientRect();
      const from = r
        ? screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
        : screenToFlowPosition({ x: e.clientX, y: e.clientY });
      gestureRef.current = { creating: null, arrowFrom: { id: sourceId, x: from.x, y: from.y }, marquee: null, dragged: false };
      setArrowPreview({ sourceId, from, to: from });
    };

    const onMove = (e: MouseEvent) => {
      const g = gestureRef.current;
      if (g.creating) {
        const cur = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        const p = previewRef.current;
        if (p) {
          setPreview({
            ...p,
            position: { x: Math.min(g.creating.x0, cur.x), y: Math.min(g.creating.y0, cur.y) },
            size: {
              w: Math.max(MIN_PREVIEW, Math.abs(cur.x - g.creating.x0)),
              h: Math.max(MIN_PREVIEW, Math.abs(cur.y - g.creating.y0)),
            },
          });
        }
        g.dragged = true;
      }
      if (g.arrowFrom) {
        const to = screenToFlowPosition({ x: e.clientX, y: e.clientY });
        setArrowPreview((prev) => (prev ? { ...prev, to } : prev));
      }
      if (g.marquee) {
        const r = el.getBoundingClientRect();
        const x2 = e.clientX - r.left;
        const y2 = e.clientY - r.top;
        setMarquee({
          left: Math.min(g.marquee.x1, x2),
          top: Math.min(g.marquee.y1, y2),
          w: Math.abs(x2 - g.marquee.x1),
          h: Math.abs(y2 - g.marquee.y1),
        });
        if (Math.abs(x2 - g.marquee.x1) > 2 || Math.abs(y2 - g.marquee.y1) > 2) {
          g.dragged = true;
        }
        // Live selection: a node is selected iff its rect intersects.
        const mL = Math.min(g.marquee.x1, x2);
        const mT = Math.min(g.marquee.y1, y2);
        const mR = Math.max(g.marquee.x1, x2);
        const mB = Math.max(g.marquee.y1, y2);
        const ids = new Set<string>();
        for (const nodeEl of el.querySelectorAll<HTMLElement>('.react-flow__node')) {
          const nr = nodeEl.getBoundingClientRect();
          if (nr.left < mR && nr.right > mL && nr.top < mB && nr.bottom > mT) {
            const id = nodeEl.getAttribute('data-id');
            if (id) ids.add(id);
          }
        }
        setSelectedIds(ids);
      }
    };

    const onUp = (e: MouseEvent) => {
      const g = gestureRef.current;

      // Node creation: release commits the previewed size; a bare click
      // (no drag) creates the default size.
      if (g.creating) {
        const start = g.creating;
        const p = previewRef.current;
        g.creating = null;
        if (p && activeSheetId) {
          const node: CalciteNode = g.dragged
            ? p
            : newCalciteNode({ x: start.x0, y: start.y0 }, nodeTool);
          updateSheet(activeSheetId, (draft: SheetFile) => ({
            ...draft,
            nodes: [...draft.nodes, node],
          }));
        }
        setPreview(null);
        return;
      }

      // Arrow creation: finalize only when released on another node.
      if (g.arrowFrom) {
        const sourceId = g.arrowFrom.id;
        g.arrowFrom = null;
        setArrowPreview(null);
        const targetId = nodeAtPoint(e.clientX, e.clientY);
        if (targetId && targetId !== sourceId && activeSheetId) {
          addEdgeWith(sourceId, targetId);
        }
      }

      // Marquee: keep the selection; a bare click on empty canvas clears it.
      if (g.marquee) {
        g.marquee = null;
        setMarquee(null);
        if (!g.dragged) setSelectedIds(new Set());
        suppressNextClick = true;
      }
    };

    // RF's pane click handler deselects everything ("clicked empty canvas").
    // A marquee drag ends with a click event on the pane — without this
    // suppressor, RF emits a select:false echo that wipes the marquee result.
    let suppressNextClick = false;
    const onClick = (e: MouseEvent) => {
      if (!suppressNextClick) return;
      suppressNextClick = false;
      e.stopPropagation();
      e.preventDefault();
    };
    const disarm = () => { suppressNextClick = false; };

    el.addEventListener('mousedown', onMouseDown, true);
    el.addEventListener('click', onClick, true);
    el.addEventListener('dblclick', disarm, true);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      el.removeEventListener('mousedown', onMouseDown, true);
      el.removeEventListener('click', onClick, true);
      el.removeEventListener('dblclick', disarm, true);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [tool, nodeTool, activeSheetId, updateSheet, addEdgeWith, screenToFlowPosition, setPreview]);

  // Double-click on a node (Cursor mode) → select it + focus the inspector
  // (PLAN.md Editing rule; inline on-node editing postponed).
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const onDblClick = (e: MouseEvent) => {
      if (tool !== 'select') return;
      const id = nodeAtPoint(e.clientX, e.clientY);
      if (!id) return;
      setSelectedNodes(new Set([id]));
      focusInspector('title');
    };
    el.addEventListener('dblclick', onDblClick, true);
    return () => el.removeEventListener('dblclick', onDblClick, true);
  }, [tool, setSelectedNodes, focusInspector]);

  // Context menu (PLAN.md Step 2): status set/reset, mark done, duplicate,
  // delete — applies to the selection.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const id = nodeAtPoint(e.clientX, e.clientY);
      if (!id) {
        setContextMenu(null);
        return;
      }
      if (!selectedNodeIds.has(id)) setSelectedNodes(new Set([id]));
      setContextMenu({ x: e.clientX, y: e.clientY });
    };
    el.addEventListener('contextmenu', onContextMenu, true);
    return () => el.removeEventListener('contextmenu', onContextMenu, true);
  }, [selectedNodeIds, setSelectedNodes]);

  // Close context menu on outside mousedown.
  useEffect(() => {
    if (!contextMenu) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.calcite-context-menu')) setContextMenu(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [contextMenu]);

  // Keyboard: Ctrl+D mark done, Ctrl+Z/Ctrl+Shift+Z undo/redo (PLAN.md Step 2).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'd') {
        e.preventDefault();
        if (selectedNodeIds.size) markDone([...selectedNodeIds]);
      } else if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        void redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedNodeIds, markDone, undo, redo]);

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
      ref={wrapperRef}
      className={`calcite-canvas tool-${tool}`}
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
        // Marquee is app-owned (PLAN.md §R) — deterministic partial-overlap.
        selectionOnDrag={false}
        nodesDraggable={tool !== 'hand' && tool !== 'arrow'}
        minZoom={0.1}
        maxZoom={4}
        deleteKeyCode={['Delete']}
        connectionLineStyle={{ stroke: 'var(--accent)', strokeWidth: 2 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
      </ReactFlow>
      {arrowOverlay}
      {marquee && (
        <div
          className="calcite-marquee"
          style={{ left: marquee.left, top: marquee.top, width: marquee.w, height: marquee.h }}
        />
      )}
      {contextMenu && (
        <div
          className="calcite-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <div className="calcite-context-menu-header">
            {selectedNodeIds.size > 1
              ? `${selectedNodeIds.size} nodes`
              : sheet.nodes.find((n) => n.id === [...selectedNodeIds][0])?.title || 'Node'}
          </div>
          {(['draft', 'ready', 'done', 'rework'] as const).map((st) => (
            <button
              key={st}
              onClick={() => {
                setStatus([...selectedNodeIds], st);
                setContextMenu(null);
              }}
            >
              Set status: {st}
            </button>
          ))}
          <button
            onClick={() => {
              setStatus([...selectedNodeIds], 'draft');
              setContextMenu(null);
            }}
          >
            Reset status
          </button>
          <button
            onClick={() => {
              markDone([...selectedNodeIds]);
              setContextMenu(null);
            }}
          >
            Mark done (Ctrl+D)
          </button>
          <button
            onClick={() => {
              duplicateNodes([...selectedNodeIds]);
              setContextMenu(null);
            }}
          >
            Duplicate
          </button>
          <button
            className="danger"
            onClick={() => {
              deleteNodes([...selectedNodeIds]);
              setContextMenu(null);
            }}
          >
            Delete
          </button>
        </div>
      )}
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