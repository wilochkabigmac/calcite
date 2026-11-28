import { memo } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';
import type { CalciteNode } from '../types';

export type CalciteRFNode = Node<CalciteNode, 'calcite'>;

const STATUS_COLORS: Record<string, string> = {
  draft: 'var(--status-draft)',
  ready: 'var(--status-ready)',
  prompted: 'var(--status-prompted)',
  done: 'var(--status-done)',
  rework: 'var(--status-rework)',
};

// Minimal node renderer for Step 1; inspector/editing lands in Step 2.
export const CalciteNodeView = memo(function CalciteNodeView({
  data,
}: NodeProps<CalciteRFNode>) {
  const node = data;
  return (
    <div
      className={`calcite-node shape-${node.shape} type-${node.type}`}
      style={{
        width: node.size.w,
        background: node.color ?? undefined,
      }}
    >
      <Handle type="target" position={Position.Top} />
      <div className="calcite-node-header">
        <span className="calcite-node-title">{node.title || 'Untitled'}</span>
        <span
          className="calcite-node-status"
          style={{ background: STATUS_COLORS[node.status] }}
          title={node.status}
        >
          {node.status}
        </span>
      </div>
      <div className="calcite-node-type">{node.type}</div>
      {node.content && (
        <div className="calcite-node-content">{node.content}</div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
});
