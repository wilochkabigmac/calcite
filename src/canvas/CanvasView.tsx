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
import type { CalciteNode, CalciteEdge, EdgePath, NodeShape, SheetFile, Attachment } from '../types';
import {
  CalciteNodeView,
  type CalciteRFNode,
} from './CalciteNodeView';
import { NodeSettings, GearIcon } from './NodeSettings';
import { attachmentFromAssetFile, attachmentFromFilePath, bytesToBase64, extFromImageMime } from '../io/attachments';
import { api } from '../io/api';

const nodeTypes = { calcite: CalciteNodeView };
const MIN_PREVIEW = 30;
const MIN_NODE_W = 60;
const MIN_NODE_H = 40;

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
  const dashed = calcite?.style === 'dashed';
  const dashStyle = dashed ? { ...style, strokeDasharray: '7 5' } : style;

  if (edgePath === 'curved') {
    return <BezierEdge {...props} style={dashStyle} />;
  }
  const [path, labelX, labelY] = edgePathFor(edgePath, {
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  });
  const label = calcite?.label;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={dashStyle} />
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
  const setTool = useStore((s) => s.setTool);
  const nodeTool = useStore((s) => s.nodeTool);
  const arrowTool = useStore((s) => s.arrowTool);
  const selectedNodeIds = useStore((s) => s.selectedNodeIds);
  const selectedEdgeId = useStore((s) => s.selectedEdgeId);
  const setSelectedNodes = useStore((s) => s.setSelectedNodes);
  const setSelectedEdge = useStore((s) => s.setSelectedEdge);
  const startEditing = useStore((s) => s.startEditing);
  const stopEditing = useStore((s) => s.stopEditing);
  const setStatus = useStore((s) => s.setStatus);
  const markDone = useStore((s) => s.markDone);
  const duplicateNodes = useStore((s) => s.duplicateNodes);
  const deleteNodes = useStore((s) => s.deleteNodes);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const openReview = useStore((s) => s.openReview);
  const setError = useStore((s) => s.setError);
  const updateNode = useStore((s) => s.updateNode);

  const { screenToFlowPosition, setViewport, getViewport, getNodes } = useReactFlow();

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    /** Set when the menu was opened ON an attachment chip. */
    att?: { nodeId: string; attId: string };
  } | null>(null);

  // Hover-driven per-node gear → settings popover (PLAN.md §R Editing).
  // The gear is always mounted but hidden; its position is driven directly
  // from mousemove to avoid re-rendering the canvas on every move.
  const gearRef = useRef<HTMLButtonElement>(null);
  const hoverNodeRef = useRef<string | null>(null);
  const [settingsFor, setSettingsFor] = useState<{ id: string; x: number; y: number } | null>(null);

  // Selection lives in the store (the inspector + shortcuts need it).
  // RF v13 applies selection through node objects; we mirror it here and
  // stamp it onto rendered nodes.
  const selectedIds = useStore((s) => s.selectedNodeIds);
  const setSelectedIds = useStore((s) => s.setSelectedNodes);
  const historyFocus = useStore((s) => s.historyFocus);
  const clearHistoryFocus = useStore((s) => s.clearHistoryFocus);
  const viewHistoryPrompt = useStore((s) => s.viewHistoryPrompt);
  const markHistoryTargetsDone = useStore((s) => s.markHistoryTargetsDone);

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
  const lastPressRef = useRef<{ x: number; y: number; t: number; onNode: boolean } | null>(null);
  const gestureRef = useRef<{
    creating: { x0: number; y0: number } | null;
    arrowFrom: { id: string; x: number; y: number } | null;
    marquee: { x1: number; y1: number } | null;
    resized: {
      id: string;
      handle: ResizeHandle;
      shape: NodeShape;
      x0: number; y0: number; // screen px at press
      w0: number; h0: number; // node size at press (flow px)
      px0: number; py0: number; // node position at press (flow px)
    } | null;
    dragged: boolean;
  }>({ creating: null, arrowFrom: null, marquee: null, resized: null, dragged: false });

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
        gestureRef.current.resized = null;
        setPreview(null);
        setArrowPreview(null);
        setMarquee(null);
        setContextMenu(null);
        setSettingsFor(null);
        stopEditing();
        document.querySelector('.react-flow__node.calcite-resizing')?.classList.remove('calcite-resizing');
        setSelectedNodes(new Set());
        setSelectedEdge(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPreview, setSelectedNodes, setSelectedEdge, stopEditing]);

  const rfNodes = useMemo<CalciteRFNode[]>(() => {
    if (!sheet) return [];
    const cache = rfCacheRef.current;
    const nextCache = new Map<string, CalciteRFNode>();
    // RF's internal nodes carry the last measured size. Re-created user
    // objects must carry it forward: without `measured` + width/height, RF
    // hides the node (visibility: hidden) until re-measured, and clicks
    // during that window fall through to the pane (the "vanishing node"
    // class of bugs in webviews).
    const internals = new Map(getNodes().map((n) => [n.id, n]));
    // History focus (Step 4): targets get a strong ring, context a dim one.
    const histFocus = useStore.getState().historyFocus;
    const histTargetIds = new Set(histFocus?.entry.targetNodeIds ?? []);
    const histContextIds = new Set(histFocus?.entry.contextNodeIds ?? []);
    const base = sheet.nodes.map((n) => {
      const sel = selectedIds.has(n.id);
      const histClass = histTargetIds.has(n.id)
        ? 'calcite-hist-target'
        : histContextIds.has(n.id)
          ? 'calcite-hist-context'
          : '';
      const prev = cache.get(n.id);
      if (prev && prev.data === n && prev.selected === sel && prev.className === histClass) {
        nextCache.set(n.id, prev);
        return prev;
      }
      const measured = prev?.measured ?? internals.get(n.id)?.measured;
      const rf: CalciteRFNode = {
        ...toRFNode(n),
        selected: sel,
        ...(histClass ? { className: histClass } : {}),
        ...(measured
          ? { measured, width: measured.width, height: measured.height }
          : {}),
      };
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
  }, [sheet, previewNode, selectedIds, getNodes, historyFocus]);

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
      updateSheet(activeSheetId, (draft: SheetFile) => {
        // Connecting two already-connected nodes again cancels the edge
        // (toggle) instead of duplicating it.
        const existing = draft.edges.find(
          (e) => e.source === source && e.target === target,
        );
        if (existing) {
          return { ...draft, edges: draft.edges.filter((e) => e.id !== existing.id) };
        }
        const edge = newCalciteEdge(source, target, arrowTool);
        return { ...draft, edges: [...draft.edges, edge] };
      });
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

  // React Flow renders the pane over the canvas and routes events itself;
  // find nodes under a screen point geometrically instead of trusting event
  // targets. (Node CONTENT does receive pointer events — inputs in nodes
  // work — but pane-level gestures still need geometric hit-testing.)
  function nodeRectAt(clientX: number, clientY: number): { id: string; rect: DOMRect; el: HTMLElement } | null {
    for (const el of document.querySelectorAll<HTMLElement>('.react-flow__node')) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return { id: el.getAttribute('data-id')!, rect: r, el };
      }
    }
    return null;
  }

  function nodeAtPoint(clientX: number, clientY: number): string | null {
    return nodeRectAt(clientX, clientY)?.id ?? null;
  }

  // Shape of a node id (read through the store, not the closure).
  function shapeOf(id: string): NodeShape {
    const st = useStore.getState();
    const n = st.sheets[st.activeSheetId!]?.nodes.find((m) => m.id === id);
    return n?.shape ?? 'rect';
  }

  // --- outline-based resizing (PLAN.md §R): the grab zone is a band hugging
  // the shape's outline — an "octagon" per shape: 8 direction sectors (E, SE,
  // S, SW, W, NW, N, NE) around the outline, adapted to the actual shape.
  // Dragging E/W/S/N resizes that side; diagonals resize two sides (for
  // circle/diamond proportionally, anchored at the opposite point).
  type ResizeHandle = 'e' | 'w' | 's' | 'n' | 'se' | 'sw' | 'ne' | 'nw';

  const RESIZE_GRIP = 8;

  const RESIZE_CURSORS: Record<ResizeHandle, string> = {
    e: 'ew-resize', w: 'ew-resize',
    s: 'ns-resize', n: 'ns-resize',
    se: 'nwse-resize', nw: 'nwse-resize',
    ne: 'nesw-resize', sw: 'nesw-resize',
  };

  // Is the local point (lx, ly) within ~GRIP px of the shape's outline?
  function nearOutline(lx: number, ly: number, w: number, h: number, shape: NodeShape): boolean {
    const M = RESIZE_GRIP + 3;
    if (shape === 'circle') {
      const rx = w / 2, ry = h / 2;
      const dx = lx - rx, dy = ly - ry;
      const d = Math.hypot(dx, dy);
      if (d === 0) return false;
      const theta = Math.atan2(dy, dx);
      const c = Math.cos(theta), s = Math.sin(theta);
      // Ray–ellipse intersection along the pointer's geometric angle (the
      // parameter-angle point would be rotated away on squashed ellipses).
      const t = 1 / Math.sqrt((c / rx) ** 2 + (s / ry) ** 2);
      const bx = rx + c * t;
      const by = ry + s * t;
      return Math.hypot(lx - bx, ly - by) <= M;
    }
    if (shape === 'diamond') {
      const rx = w / 2, ry = h / 2;
      const dx = lx - rx, dy = ly - ry;
      const denom = Math.abs(dx) / rx + Math.abs(dy) / ry;
      if (denom === 0) return false;
      const t = 1 / denom;
      const bx = rx + dx * t;
      const by = ry + dy * t;
      return Math.hypot(lx - bx, ly - by) <= M;
    }
    // rect / rounded: band along the four edges (corner regions included).
    return (
      lx >= -M && lx <= w + M && ly >= -M && ly <= h + M &&
      (Math.abs(lx) <= M || Math.abs(lx - w) <= M || Math.abs(ly) <= M || Math.abs(ly - h) <= M)
    );
  }

  // Which resize direction does the pointer map to? The shape's outline is
  // divided into eight 45° sectors radiating from the center.
  function resizeHandleAt(
    clientX: number,
    clientY: number,
    rect: DOMRect,
    shape: NodeShape,
  ): ResizeHandle | null {
    const w = rect.width, h = rect.height;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    if (!nearOutline(lx, ly, w, h, shape)) return null;
    const deg = (Math.atan2(ly - h / 2, lx - w / 2) * 180) / Math.PI;
    const sector = Math.floor(((deg + 22.5 + 360) % 360) / 45);
    return (['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'] as const)[sector];
  }

  // Is the point inside the triangle (a, b, c)? (barycentric sign method.)
  function pointInTriangle(
    px: number, py: number,
    a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number },
  ): boolean {
    const sign = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
      (p.x - r.x) * (q.y - r.y) - (q.x - r.x) * (p.y - r.y);
    const d1 = sign({ x: px, y: py }, a, b);
    const d2 = sign({ x: px, y: py }, b, c);
    const d3 = sign({ x: px, y: py }, c, a);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  }

  // Mouse mode orchestration per PLAN.md. Native CAPTURE-phase listener on
  // the canvas wrapper, so RF's own pane routing never swallows our gestures.
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    if (tool !== 'node' && tool !== 'arrow' && tool !== 'select') return;

    // Element whose inline resize cursor we set last (cleared on leave).
    let lastCursorEl: HTMLElement | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element;
      if (target.closest('.calcite-canvas-controls')) return;
      if (target.closest('.calcite-context-menu')) return;
      if (target.closest('.calcite-node-gear')) return;
      if (target.closest('.calcite-settings-popover')) return;
      if (target.closest('.calcite-hist-banner')) return;

      if (tool === 'select') {
        // Double-click detection (geometric, immune to RF's brief
        // visibility:hidden re-measure window that swallows the DOM
        // dblclick's second press): two presses within 400ms and 4px.
        const now = performance.now();
        const last = lastPressRef.current;
        lastPressRef.current = { x: e.clientX, y: e.clientY, t: now, onNode: false };
        const hit0 = nodeRectAt(e.clientX, e.clientY);
        if (hit0) lastPressRef.current.onNode = true;
        if (
          hit0 &&
          last &&
          last.onNode &&
          now - last.t < 400 &&
          Math.abs(e.clientX - last.x) < 4 &&
          Math.abs(e.clientY - last.y) < 4
        ) {
          lastPressRef.current = null;
          e.preventDefault();
          e.stopPropagation();
          setSelectedNodes(new Set([hit0.id]));
          const onContent = !!(e.target as Element).closest('.calcite-node-content');
          startEditing(hit0.id, onContent ? 'content' : 'title');
          return;
        }

        // Resize outline wins over node drag and marquee.
        const hit = nodeRectAt(e.clientX, e.clientY);
        if (hit) {
          const handle = resizeHandleAt(e.clientX, e.clientY, hit.rect, shapeOf(hit.id));
          if (handle) {
            e.preventDefault();
            e.stopPropagation();
            // Layer promotion during resize: without it, WebKitGTK leaves
            // paint trails of the selection ring while the size changes.
            hit.el.classList.add('calcite-resizing');
            const node = useStore.getState().sheets[useStore.getState().activeSheetId!]?.nodes.find((n) => n.id === hit.id);
            if (!node) return;
            gestureRef.current = {
              creating: null,
              arrowFrom: null,
              marquee: null,
              resized: {
                id: hit.id,
                handle,
                shape: shapeOf(hit.id),
                x0: e.clientX,
                y0: e.clientY,
                w0: node.size.w,
                h0: node.size.h,
                px0: node.position.x,
                py0: node.position.y,
              },
              dragged: false,
            };
            setSelectedNodes(new Set([hit.id]));
            return;
          }
        }
        // Pressing on a node: ctrl/meta+click toggles multi-select (app-owned:
        // RF's multiSelectionKeyCode tracking misses held-modifier clicks in
        // the webview); plain press lets RF handle click-select/drag; empty
        // canvas starts the app-owned marquee.
        const hitNode = nodeAtPoint(e.clientX, e.clientY);
        if (hitNode) {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            const next = new Set(useStore.getState().selectedNodeIds);
            if (next.has(hitNode)) next.delete(hitNode);
            else next.add(hitNode);
            setSelectedNodes(next);
          }
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const r = el.getBoundingClientRect();
        gestureRef.current = {
          creating: null,
          arrowFrom: null,
          marquee: { x1: e.clientX - r.left, y1: e.clientY - r.top },
          resized: null,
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
          resized: null,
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
      gestureRef.current = { creating: null, arrowFrom: { id: sourceId, x: from.x, y: from.y }, marquee: null, resized: null, dragged: false };
      setArrowPreview({ sourceId, from, to: from });
    };

    const onMove = (e: MouseEvent) => {
      const g = gestureRef.current;

      // Node resizing (select mode): the outline band determines the handle.
      // E/W/S/N resize one side; diagonals resize two sides — all anchored at
      // the opposite edge/corner (W/N also move the node). Shapes deform with
      // the drag: a circle becomes an ellipse, the diamond stretches.
      if (g.resized) {
        const rz = g.resized;
        const vp = getViewport();
        const dx = (e.clientX - rz.x0) / vp.zoom;
        const dy = (e.clientY - rz.y0) / vp.zoom;
        let w = rz.w0;
        let h = rz.h0;
        let x = rz.px0;
        let y = rz.py0;
        const H = rz.handle;
        if (H.includes('e')) w = rz.w0 + dx;
        if (H.includes('w')) { w = rz.w0 - dx; x = rz.px0 + dx; }
        if (H.includes('s')) h = rz.h0 + dy;
        if (H.includes('n')) { h = rz.h0 - dy; y = rz.py0 + dy; }

        w = Math.max(MIN_NODE_W, Math.round(w));
        h = Math.max(MIN_NODE_H, Math.round(h));
        const sid = useStore.getState().activeSheetId;
        if (sid) {
          updateSheet(sid, (draft: SheetFile) => ({
            ...draft,
            nodes: draft.nodes.map((n) =>
              n.id === rz.id
                ? withUpdated({ ...n, position: { x, y }, size: { w, h } })
                : n,
            ),
          }));
        }
        g.dragged = true;
        return;
      }

      // Hover feedback (select mode, no active gesture): resize cursors near
      // node edges + the settings gear beside the hovered node.
      if (tool === 'select' && !g.creating && !g.arrowFrom && !g.marquee) {
        const hit = nodeRectAt(e.clientX, e.clientY);
        // Keep-alive zone: the node itself, the gear button, or the wedge
        // between the node's right edge and the gear — so moving the pointer
        // from the node to the settings button never drops the gear.
        let hoverId = hit?.id ?? null;
        if (!hoverId && hoverNodeRef.current && gearRef.current) {
          const gr = gearRef.current.getBoundingClientRect();
          const overGear =
            e.clientX >= gr.left && e.clientX <= gr.right &&
            e.clientY >= gr.top && e.clientY <= gr.bottom;
          const nodeEl = document.querySelector<HTMLElement>(
            `.react-flow__node[data-id="${hoverNodeRef.current}"]`,
          );
          let inWedge = false;
          if (nodeEl) {
            const nr = nodeEl.getBoundingClientRect();
            const gearCx = gr.left + gr.width / 2;
            const gearCy = gr.top + gr.height / 2;
            inWedge = pointInTriangle(
              e.clientX, e.clientY,
              { x: nr.right, y: nr.top },
              { x: nr.right, y: nr.bottom },
              { x: gearCx, y: gearCy },
            );
          }
          if (overGear || inWedge) hoverId = hoverNodeRef.current;
        }
        if (hoverId) {
          const nodeEl = document.querySelector<HTMLElement>(
            `.react-flow__node[data-id="${hoverId}"]`,
          );
          if (nodeEl) {
            if (hit) {
              const handle = resizeHandleAt(e.clientX, e.clientY, hit.rect, shapeOf(hit.id));
              if (lastCursorEl !== nodeEl) {
                if (lastCursorEl) lastCursorEl.style.cursor = '';
                lastCursorEl = nodeEl;
              }
              nodeEl.style.cursor = handle ? RESIZE_CURSORS[handle] : '';
            } else if (lastCursorEl) {
              // Pointer in the gear wedge — clear any leftover resize cursor.
              lastCursorEl.style.cursor = '';
              lastCursorEl = null;
            }
            hoverNodeRef.current = hoverId;
            if (gearRef.current) {
              const r = nodeEl.getBoundingClientRect();
              gearRef.current.style.display = '';
              gearRef.current.style.left = `${r.right + 6}px`;
              gearRef.current.style.top = `${r.top + r.height / 2 - 13}px`;
            }
          }
        } else {
          if (lastCursorEl) {
            lastCursorEl.style.cursor = '';
            lastCursorEl = null;
          }
          hoverNodeRef.current = null;
          if (gearRef.current) gearRef.current.style.display = 'none';
        }
      }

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
        // NOTE: marquee coords are canvas-relative; node rects are viewport
        // coords — bring them into the same space before intersecting.
        const mL = Math.min(g.marquee.x1, x2);
        const mT = Math.min(g.marquee.y1, y2);
        const mR = Math.max(g.marquee.x1, x2);
        const mB = Math.max(g.marquee.y1, y2);
        const cr = el.getBoundingClientRect();
        const ids = new Set<string>();
        for (const nodeEl of el.querySelectorAll<HTMLElement>('.react-flow__node')) {
          const nr = nodeEl.getBoundingClientRect();
          const nl = nr.left - cr.left;
          const nt = nr.top - cr.top;
          const nR = nr.right - cr.left;
          const nB = nr.bottom - cr.top;
          if (nl < mR && nR > mL && nt < mB && nB > mT) {
            const id = nodeEl.getAttribute('data-id');
            if (id) ids.add(id);
          }
        }
        setSelectedIds(ids);
      }
    };

    const onUp = (e: MouseEvent) => {
      const g = gestureRef.current;

      // Node resizing: size was already committed live; nothing else to do.
      if (g.resized) {
        document
          .querySelector(`.react-flow__node[data-id="${g.resized.id}"]`)
          ?.classList.remove('calcite-resizing');
        g.resized = null;
        return;
      }

      // Node creation: release commits the previewed size; a bare click
      // (no drag) creates the default size. Per the Editing rule, creation
      // immediately opens the inline title editor.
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
          setSelectedNodes(new Set([node.id]));
          startEditing(node.id, 'title');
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
      const target = e.target as Element;
      if (target.closest('.calcite-canvas-controls')) return;
      if (target.closest('.calcite-hist-banner')) return;
      // Ctrl/meta+click multi-select is handled on mousedown (app-owned); RF's
      // click handler must not fire afterwards — its key tracking misses
      // held-modifier clicks in the webview, so it would re-select ONLY the
      // clicked node and wipe the toggle.
      if ((e.ctrlKey || e.metaKey) && nodeAtPoint(e.clientX, e.clientY)) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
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
  }, [tool, nodeTool, activeSheetId, updateSheet, addEdgeWith, screenToFlowPosition, setPreview, getViewport, setSelectedNodes, startEditing]);

  // (Double-click detection lives in the gesture mousedown handler above —
  // the DOM dblclick event is unreliable here: RF's brief visibility:hidden
  // re-measure window after selection makes the second press hit the pane.)

  // Context menu (PLAN.md Step 2): status set/reset, mark done, duplicate,
  // delete — applies to the selection.
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      // Right-click ON an attachment chip → attachment menu (reveal, open,
      // localize, remove) instead of the node menu.
      const attEl = (e.target as Element).closest<HTMLElement>('[data-att-id]');
      if (attEl) {
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          att: { nodeId: attEl.dataset.nodeId!, attId: attEl.dataset.attId! },
        });
        return;
      }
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

  // Close context menu / settings popover on outside mousedown. CAPTURE
  // phase: RF's drag machinery stops mousedown propagation on nodes, so a
  // bubble-phase listener would never see presses that start on a node.
  useEffect(() => {
    if (!contextMenu && !settingsFor) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!t.closest('.calcite-context-menu')) setContextMenu(null);
      if (!t.closest('.calcite-settings-popover') && !t.closest('.calcite-node-gear')) {
        setSettingsFor(null);
      }
    };
    window.addEventListener('mousedown', close, true);
    return () => window.removeEventListener('mousedown', close, true);
  }, [contextMenu, settingsFor]);

  // Keyboard (PLAN.md §R Keyboard map): Ctrl+D mark done, Ctrl+Enter review,
  // Ctrl+Z/Shift+Z/Ctrl+Y undo/redo, 1-4 switch tools, F fit view.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod) {
        if (key === 'd') {
          e.preventDefault();
          if (selectedNodeIds.size) markDone([...selectedNodeIds]);
        } else if (key === 'enter') {
          e.preventDefault();
          if (selectedNodeIds.size) openReview();
        } else if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          void undo();
        } else if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          void redo();
        }
        return;
      }
      if (key === '1') setTool('select');
      else if (key === '2') setTool('hand');
      else if (key === '3') setTool('node');
      else if (key === '4') setTool('arrow');
      else if (key === 'f') setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 200 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedNodeIds, markDone, undo, redo, openReview, setTool, setViewport]);

  const fitView = useCallback(() => {
    setViewport({ x: 0, y: 0, zoom: 1 }, { duration: 200 });
  }, [setViewport]);

  // History focus (Step 4): center the viewport on the entry's surviving
  // target nodes. A plain geometric fit — no RF fitView (it considers all
  // nodes and the moment's measured sizes).
  useEffect(() => {
    if (!historyFocus || !sheet) return;
    const ids = new Set(historyFocus.entry.targetNodeIds);
    const existing = sheet.nodes.filter((n) => ids.has(n.id));
    if (!existing.length) return;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const n of existing) {
      x1 = Math.min(x1, n.position.x);
      y1 = Math.min(y1, n.position.y);
      x2 = Math.max(x2, n.position.x + n.size.w);
      y2 = Math.max(y2, n.position.y + n.size.h);
    }
    const el = wrapperRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 80;
    const zoom = Math.min(
      1.5,
      Math.max(
        0.2,
        Math.min(
          (r.width - pad * 2) / (x2 - x1),
          (r.height - pad * 2) / (y2 - y1),
        ),
      ),
    );
    setViewport(
      {
        x: r.width / 2 - ((x1 + x2) / 2) * zoom,
        y: r.height / 2 - ((y1 + y2) / 2) * zoom,
        zoom,
      },
      { duration: 300 },
    );
  }, [historyFocus, sheet, setViewport]);

  // File drops (Step 5): Tauri's webview drag-drop events carry real paths
  // (HTML5 File objects don't in this webview). Positions arrive in physical
  // pixels — divide by devicePixelRatio to get client coords. Guarded: the
  // mocked backend in headless tests has no event API.
  useEffect(() => {
    if (!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void import('@tauri-apps/api/webview').then(async ({ getCurrentWebview }) => {
      const stop = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type !== 'drop') return;
        const { paths, position } = event.payload;
        if (!paths.length) return;
        const dpr = window.devicePixelRatio || 1;
        const client = { x: position.x / dpr, y: position.y / dpr };
        const flow = screenToFlowPosition(client);
        const st = useStore.getState();
        for (const p of paths) {
          st.createMediaNode(flow, attachmentFromFilePath(p));
        }
      });
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => { /* no event api — nothing to wire */ });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [screenToFlowPosition]);

  // Image paste (Ctrl+V): an image in the system clipboard becomes a media
  // node at the viewport center — the bytes are saved straight into assets/
  // (Rust command), so pasted images are localized from the start. Ignored
  // while typing in a field; no clipboard image → default paste behaviour.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if (t instanceof HTMLElement && t.closest('input, textarea, [contenteditable="true"]')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (!item.type.startsWith('image/')) continue;
        e.preventDefault();
        void (async () => {
          try {
            const file = item.getAsFile();
            if (!file) return;
            const buf = await file.arrayBuffer();
            const b64 = bytesToBase64(new Uint8Array(buf));
            const ext = extFromImageMime(item.type);
            const { assetFile } = await api.saveImageAsset(`pasted.${ext}`, b64);
            const el = wrapperRef.current;
            if (!el) return;
            const r = el.getBoundingClientRect();
            const jiggle = () => Math.random() * 60 - 30;
            const center = screenToFlowPosition({
              x: r.left + r.width / 2 + jiggle(),
              y: r.top + r.height / 2 + jiggle(),
            });
            useStore.getState().createMediaNode(
              center,
              attachmentFromAssetFile(assetFile, item.type.includes('gif') ? 'gif' : 'image'),
            );
          } catch (err) {
            setError(String(err));
          }
        })();
        break;
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [screenToFlowPosition, setError]);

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
      {sheet.nodes.length === 0 && (
        <div className="calcite-canvas-empty" data-testid="canvas-empty">
          Empty sheet — press <b>3</b> for the Node tool and drag to create,
          or paste an image with <b>Ctrl+V</b>.
        </div>
      )}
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
        multiSelectionKeyCode={['Control']}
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
      {contextMenu?.att && (() => {
        // Attachment menu (right-click on a chip): reveal / open / localize /
        // remove for THAT attachment.
        const { nodeId, attId } = contextMenu.att;
        const owner = sheet.nodes.find((n) => n.id === nodeId);
        const att = owner?.attachments.find((a) => a.id === attId);
        if (!owner || !att) return null;
        const projectPath = useStore.getState().current?.path ?? '';
        const patch = (a: Partial<Attachment>) =>
          updateNode(nodeId, {
            attachments: owner.attachments.map((x) => (x.id === attId ? { ...x, ...a } : x)),
          });
        const remove = () =>
          updateNode(nodeId, { attachments: owner.attachments.filter((x) => x.id !== attId) });
        const revealTarget =
          att.source === 'asset' && att.assetFile
            ? `${projectPath}/assets/${att.assetFile}`
            : att.path ?? null;
        const close = () => setContextMenu(null);
        return (
          <div className="calcite-context-menu calcite-att-menu" style={{ left: contextMenu.x, top: contextMenu.y }}>
            <div className="calcite-context-menu-header">
              📎 {owner.title || 'Untitled'}
            </div>
            {revealTarget && (
              <button data-testid="att-menu-reveal" onClick={() => {
                void api.revealInFileManager(revealTarget).catch((e) => setError(String(e)));
                close();
              }}>
                Reveal in file manager
              </button>
            )}
            {att.url && (
              <button data-testid="att-menu-open-link" onClick={() => {
                void api.openPathExternal(att.url!).catch((e) => setError(String(e)));
                close();
              }}>
                Open link in browser
              </button>
            )}
            {att.path && (
              <button onClick={() => {
                void api.openPathExternal(att.path!).catch((e) => setError(String(e)));
                close();
              }}>
                Open externally
              </button>
            )}
            {att.state !== 'asset' && att.state !== 'broken' && (
              <button data-testid="att-menu-copy-in" onClick={() => {
                void (att.source === 'path'
                  ? api.localizeAttachment(att)
                  : api.downloadAttachment(att)
                ).then((u) => patch(u as Partial<Attachment>)).catch((e) => setError(String(e)));
                close();
              }}>
                Copy into project
              </button>
            )}
            <button className="danger" data-testid="att-menu-remove" onClick={() => { remove(); close(); }}>
              Remove attachment
            </button>
          </div>
        );
      })()}
      {contextMenu && !contextMenu.att && (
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
      <button
        ref={gearRef}
        className="calcite-node-gear"
        style={{ display: 'none' }}
        title="Node settings"
        onClick={() => {
          const id = hoverNodeRef.current;
          if (!id) return;
          const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
          const r = el?.getBoundingClientRect();
          const x = r ? Math.min(r.right + 26, window.innerWidth - 300) : 0;
          const y = r ? Math.min(r.top, window.innerHeight - 470) : 0;
          setSettingsFor({ id, x, y });
        }}
      >
        <GearIcon />
      </button>
      {settingsFor &&
        (() => {
          const n = sheet.nodes.find((m) => m.id === settingsFor.id);
          return n ? <NodeSettings node={n} at={settingsFor} onClose={() => setSettingsFor(null)} /> : null;
        })()}
      <div className="calcite-canvas-controls">
        <button onClick={() => zoomBy(1.2)} title="Zoom in">+</button>
        <button onClick={() => zoomBy(1 / 1.2)} title="Zoom out">−</button>
        <button onClick={fitView} title="Fit / reset view">::</button>
      </div>
      {historyFocus && (
        <div className="calcite-hist-banner" data-testid="hist-banner">
          <span className="calcite-hist-banner-text">
            Prompt from{' '}
            {new Date(historyFocus.entry.createdAt).toLocaleString()}
            {historyFocus.entry.comment.trim() ? ` — “${historyFocus.entry.comment.trim()}”` : ''}
          </span>
          {historyFocus.missing > 0 && (
            <span className="calcite-hist-banner-missing" data-testid="hist-missing">
              {historyFocus.missing} of {historyFocus.total} nodes missing
            </span>
          )}
          <button
            onClick={() => viewHistoryPrompt(historyFocus.entry)}
            data-testid="hist-view-prompt"
          >
            View prompt
          </button>
          <button
            onClick={() => void markHistoryTargetsDone()}
            data-testid="hist-mark-done"
            title="Flip all non-done targets to done (with hash snapshot)"
          >
            Mark targets done
          </button>
          <button className="calcite-hist-banner-close" onClick={clearHistoryFocus} aria-label="Dismiss">✕</button>
        </div>
      )}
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