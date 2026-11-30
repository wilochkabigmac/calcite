import { memo, useEffect, useRef, useState } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { attachmentName, isStale, type CalciteNode } from '../types';
import { useStore } from '../state/store';
import { MediaBody } from './MediaBody';

export type CalciteRFNode = Node<CalciteNode, 'calcite'>;

const STATUS_COLORS: Record<string, string> = {
  draft: 'var(--status-draft)',
  ready: 'var(--status-ready)',
  prompted: 'var(--status-prompted)',
  done: 'var(--status-done)',
  rework: 'var(--status-rework)',
};

// Full node renderer (PLAN.md §R Editing rule): inline editing happens
// directly in the node card — double-click title/body turns it into an
// input/textarea; creation auto-focuses the title. Editing events are
// isolated from the canvas (nodrag + stopPropagation) so typing never
// drags, pans, or deletes the node.
export const CalciteNodeView = memo(function CalciteNodeView({
  data,
}: NodeProps<CalciteRFNode>) {
  const node = data;
  const stale = isStale(node);
  const updateNode = useStore((s) => s.updateNode);
  const editingNode = useStore((s) => s.editingNode);
  const stopEditing = useStore((s) => s.stopEditing);

  // Todo paragraphs: each non-empty content line carries a checkbox; its
  // checked state lives in node.todoDone (indices).
  const todoLines = node.type === 'todo'
    ? node.content.split('\n')
    : null;
  const toggleTodoItem = (idx: number) => (e: React.MouseEvent) => {
    e.stopPropagation();
    const done = new Set(node.todoDone ?? []);
    if (done.has(idx)) done.delete(idx);
    else done.add(idx);
    updateNode(node.id, { todoDone: [...done] });
  };

  const editing = editingNode?.id === node.id;
  const editingTitle = editing && editingNode!.field === 'title';
  const editingContent = editing && editingNode!.field === 'content';

  // Draft buffer for the editing session. Changes stay LOCAL while typing —
  // pushing every keystroke into the store recreates the RF node object,
  // which unmounts the focused input mid-edit (blur with no relatedTarget).
  // One commit happens when the session ends.
  const [draft, setDraft] = useState<{ title: string; content: string } | null>(null);
  const wasEditingRef = useRef(false);
  useEffect(() => {
    if (editing && !wasEditingRef.current) {
      setDraft({ title: node.title, content: node.content });
    }
    if (!editing && wasEditingRef.current) setDraft(null);
    wasEditingRef.current = editing;
  }, [editing, node.title, node.content]);

  // Finish the session: commit the draft once, then close.
  const finishEditing = () => {
    if (draft) updateNode(node.id, { title: draft.title, content: draft.content });
    setDraft(null);
    stopEditing();
  };

  const titleRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLTextAreaElement>(null);

  // Focus the session's initial field (creation starts on the title).
  // RF mounts brand-new nodes with visibility:hidden until measured, and a
  // focus() call on a hidden element is a SILENT NO-OP — so retry each frame
  // until focus actually lands (or give up after ~1s).
  useEffect(() => {
    if (!editing) return;
    const el = (editingTitle ? titleRef : contentRef).current;
    if (!el) return;
    let raf = 0;
    const start = performance.now();
    const tryFocus = () => {
      el.focus();
      if (document.activeElement === el) {
        if (editingTitle) el.select();
        else el.setSelectionRange(el.value.length, el.value.length);
        return;
      }
      if (performance.now() - start < 1000) raf = requestAnimationFrame(tryFocus);
    };
    tryFocus();
    return () => cancelAnimationFrame(raf);
  }, [editing, editingTitle, editingContent]);

  // Title: Enter moves to the body; Escape commits and closes.
  const onTitleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const el = contentRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      } else {
        finishEditing();
      }
    } else if (e.key === 'Escape') {
      finishEditing();
    }
  };

  // Body: Enter finishes (single-line commit); Ctrl+Enter inserts a
  // newline for multiline content; Escape commits and closes.
  const onContentKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      finishEditing();
    } else if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const pos = el.selectionStart ?? el.value.length;
      const val = draft?.content ?? el.value;
      const next = val.slice(0, pos) + '\n' + val.slice(el.selectionEnd ?? pos);
      setDraft((d) => ({ title: d?.title ?? node.title, content: next }));
      requestAnimationFrame(() => {
        el.setSelectionRange(pos + 1, pos + 1);
      });
    } else if (e.key === 'Escape') {
      finishEditing();
    }
  };

  // Commit on blur, unless focus moved to the other field of this same
  // editing session (Enter in title → body must not close the session).
  const onBlurField = (e: React.FocusEvent) => {
    const next = e.relatedTarget as Element | null;
    if (next && (next === titleRef.current || next === contentRef.current)) return;
    finishEditing();
  };

  // Isolate editing clicks/keys from the canvas and RF.
  const swallow = (e: React.SyntheticEvent) => e.stopPropagation();

  // Inscribed content rectangle per shape (PLAN.md §R): all node contents
  // must fit INSIDE the shape, so non-rectangular shapes get a smaller
  // centered body — circle: inscribed ellipse rect (1/√2 each axis),
  // diamond: half-width/half-height, rect/rounded: full minus padding.
  const shapeFactor =
    node.shape === 'circle' ? Math.SQRT1_2 : node.shape === 'diamond' ? 0.5 : 1;
  const PAD = { x: 10, y: 8 };
  const bodyW =
    node.shape === 'rect' || node.shape === 'rounded'
      ? node.size.w - PAD.x * 2
      : Math.max(40, node.size.w * shapeFactor - PAD.x * 2);
  const bodyH =
    node.shape === 'rect' || node.shape === 'rounded'
      ? node.size.h - PAD.y * 2
      : Math.max(30, node.size.h * shapeFactor - PAD.y * 2);

  const bareMedia = node.type === 'media' && node.mediaOnly && node.attachments.length > 0;

  return (
    <div
      className={`calcite-node shape-${node.shape} status-${node.status} type-${node.type} ${editing ? 'editing' : ''} ${bareMedia ? 'media-only' : ''}`}
      style={{ width: node.size.w, height: node.size.h }}
    >
      {node.shape === 'diamond' && (
        <svg
          className="calcite-diamond-frame"
          viewBox={`0 0 ${node.size.w} ${node.size.h}`}
          preserveAspectRatio="none"
          aria-hidden
        >
          {/* Rotated-square outline drawn as SVG: clip-path clipped away the
              border, the handles, and half of every connector endpoint. */}
          <polygon
            vectorEffect="non-scaling-stroke"
            points={`${node.size.w / 2},1 ${node.size.w - 1},${node.size.h / 2} ${node.size.w / 2},${node.size.h - 1} 1,${node.size.h / 2}`}
          />
        </svg>
      )}
      <Handle type="target" position={Position.Top} />
      {node.priority != null && !bareMedia && (
        <span
          className="calcite-priority-badge"
          title={`Priority ${node.priority}`}
        >
          {node.priority}
        </span>
      )}
      {bareMedia ? (
        // Media-only: the node IS the image/file — no title, status pill,
        // type label, or content. The selection ring and handles still
        // follow the shape (the card stays unclipped for them).
        <div className="calcite-node-body calcite-bare-body">
          <MediaBody node={node} />
        </div>
      ) : (
      <>
      <div className="calcite-node-body" style={{ width: bodyW, height: bodyH }}>
      <div className="calcite-node-header">
        {editing ? (
          <input
            ref={titleRef}
            className="calcite-inline-title nodrag nowheel"
            data-testid="node-title-input"
            value={draft?.title ?? node.title}
            onChange={(e) =>
              setDraft((d) => ({ title: e.target.value, content: d?.content ?? node.content }))
            }
            onKeyDown={onTitleKey}
            onBlur={onBlurField}
            onMouseDown={swallow}
            onClick={swallow}
            placeholder="Title"
          />
        ) : (
          <span className="calcite-node-title">
            {node.title || 'Untitled'}
          </span>
        )}
        <span
          className="calcite-node-status"
          style={{ background: STATUS_COLORS[node.status] }}
          title={node.status}
        >
          {node.status}
        </span>
        {stale && (
          <span
            className="calcite-stale-badge"
            title="Changed since it was marked done/prompted — treat as stale context"
          >
            !
          </span>
        )}
      </div>
      {node.type !== 'group' && (editing || node.content) && (
        editing ? (
          <textarea
            ref={contentRef}
            className="calcite-inline-content nodrag nowheel"
            data-testid="node-content-input"
            value={draft?.content ?? node.content}
            rows={Math.max(2, (draft?.content ?? node.content).split('\n').length)}
            onChange={(e) =>
              setDraft((d) => ({ title: d?.title ?? node.title, content: e.target.value }))
            }
            onKeyDown={onContentKey}
            onBlur={onBlurField}
            onMouseDown={swallow}
            onClick={swallow}
            placeholder="Content…"
          />
        ) : (
          <div className="calcite-node-content">
            {todoLines ? (
              todoLines.map((line, i) =>
                line.trim() === '' ? (
                  <div key={i} className="calcite-todo-gap" />
                ) : (
                  <label key={i} className="calcite-todo-line nodrag" onMouseDown={swallow}>
                    <input
                      type="checkbox"
                      checked={(node.todoDone ?? []).includes(i)}
                      onClick={toggleTodoItem(i)}
                      onMouseDown={swallow}
                      readOnly
                      title="Toggle item"
                    />
                    <span className={(node.todoDone ?? []).includes(i) ? 'done' : ''}>
                      {line}
                    </span>
                  </label>
                ),
              )
            ) : (
              node.content
            )}
          </div>
        )
      )}
      {node.type === 'media' && !editingContent && (
        node.attachments.length ? (
          <div className="calcite-media-body nodrag nowheel" data-testid="media-body">
            <MediaBody node={node} />
          </div>
        ) : (
          <div className="calcite-node-media-placeholder">
            media — drop a file on the canvas, or add one via the gear
          </div>
        )
      )}
      {node.type !== 'media' && node.attachments.length > 0 && (
        <div className="calcite-att-chips nodrag">
          {node.attachments.map((a) => (
            <span
              key={a.id}
              className={`calcite-att-chip state-${a.state}`}
              title={attachmentName(a)}
              data-att-id={a.id}
              data-node-id={node.id}
            >
              📎 {attachmentName(a)}
            </span>
          ))}
        </div>
      )}
      {node.type === 'group' && (
        <div className="calcite-node-group-hint">group</div>
      )}
      <div className="calcite-node-type">{node.type}</div>
      </div>
      </>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
});
