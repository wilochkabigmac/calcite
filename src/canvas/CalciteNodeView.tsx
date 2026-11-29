import { memo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import { isStale, type CalciteNode } from '../types';
import { useStore } from '../state/store';

export type CalciteRFNode = Node<CalciteNode, 'calcite'>;

const STATUS_COLORS: Record<string, string> = {
  draft: 'var(--status-draft)',
  ready: 'var(--status-ready)',
  prompted: 'var(--status-prompted)',
  done: 'var(--status-done)',
  rework: 'var(--status-rework)',
};

// Full node renderer (Step 2, PLAN.md §R): type-specific bodies, status chip,
// derived-stale badge, priority badge. Editing happens in the inspector.
export const CalciteNodeView = memo(function CalciteNodeView({
  data,
}: NodeProps<CalciteRFNode>) {
  const node = data;
  const stale = isStale(node);
  const markDone = useStore((s) => s.markDone);
  const setStatus = useStore((s) => s.setStatus);

  const toggleTodo = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Todo toggle: done <-> ready (never clobbers rework/draft intent).
    if (node.status === 'done') setStatus([node.id], 'ready');
    else if (node.status !== 'rework') markDone([node.id]);
  };

  return (
    <div
      className={`calcite-node shape-${node.shape} type-${node.type}`}
      style={{
        width: node.size.w,
        background: node.color ?? undefined,
      }}
    >
      <Handle type="target" position={Position.Top} />
      {node.priority != null && (
        <span
          className="calcite-priority-badge"
          title={`Priority ${node.priority}`}
        >
          {node.priority}
        </span>
      )}
      <div className="calcite-node-header">
        {node.type === 'todo' && (
          <input
            type="checkbox"
            className="calcite-todo-check nodrag"
            checked={node.status === 'done'}
            onClick={toggleTodo}
            onMouseDown={(e) => e.stopPropagation()}
            readOnly
            title="Toggle done"
          />
        )}
        <span className="calcite-node-title">{node.title || 'Untitled'}</span>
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
      <div className="calcite-node-type">{node.type}</div>
      {node.type !== 'group' && node.content && (
        <div className="calcite-node-content">{node.content}</div>
      )}
      {node.type === 'media' && !node.content && (
        <div className="calcite-node-media-placeholder">
          media (attachments in Step 5)
        </div>
      )}
      {node.type === 'group' && (
        <div className="calcite-node-group-hint">group</div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
});
