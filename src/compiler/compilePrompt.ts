// Deterministic prompt compiler (PLAN.md §R) — a pure function, fully
// unit-testable. Same inputs → byte-identical prompt, every time.
import type {
  CalciteNode,
  Config,
  ProjectMeta,
  PromptEntry,
  SheetFile,
} from '../types';
import { contentHashOf, attachmentName } from '../types';

// Default prompt template (PLAN.md §R). Overridable in Settings.
export const DEFAULT_TEMPLATE = `# Task

## User intent
{comment}

## Implement now
{implement}

## Existing context (already implemented — do not reimplement)
{context}

## Relationships
{relationships}

## Suggested order
{suggestedOrder}

## Relevant assets
{assets}

## Constraints
- Treat "Existing context" as already implemented unless user intent says otherwise.
- Only implement "Implement now" nodes.
- If context is insufficient, list assumptions before proposing changes.
- If existing components appear broken, report discrepancies; do not silently rebuild them.`;

// Short ID: first 4 chars of the UUID prefixed with N (e.g. `Na3f9`).
export function shortId(id: string): string {
  return `N${id.replace(/-/g, '').slice(0, 4)}`;
}

// Rough token estimate (~4 chars per token).
export function estimateTokens(text: string): number {  return Math.ceil(text.length / 4);
}

export interface CompileInput {
  /** Explicitly selected node ids. */
  selection: string[];
  /** User-excluded ids (review dialog, Exclude group). */
  excluded?: string[];
  /** Review dialog: nodes forced to Implement (overrides done-demotion). */
  implement?: string[];
  /** Review dialog: nodes forced to Context only. */
  contextOnly?: string[];
  /** User intent comment (review dialog). */
  comment?: string;
  sheet: SheetFile;
  /** Other sheets of the project — cross-sheet `[[links]]` resolve here. */
  allSheets?: Record<string, SheetFile>;
  project: ProjectMeta;
  config: Config;
  /** Template override; empty/undefined → config override → default. */
  template?: string;
  /** Prior prompts of this project — for duplicate-coverage warnings. */
  priorPrompts?: PromptEntry[];
}

export interface CompileResult {
  promptText: string;
  targets: CalciteNode[];
  /** Context nodes; `fromSheet` set for cross-sheet links. */
  contexts: { node: CalciteNode; fromSheet?: string }[];
  excluded: CalciteNode[];
  warnings: string[];
  /** Upstream/downstream relationships rendered into the prompt. */
  relationships: { source: string; target: string; edgeType: string; label: string }[];
}

export const MAX_TOKENS = 15000;

export function compilePrompt(input: CompileInput): CompileResult {
  const { selection, sheet, config } = input;
  const warnings: string[] = [];
  const byId = new Map(sheet.nodes.map((n) => [n.id, n]));

  // 1. Targets: selection minus excluded. Hash-fresh done nodes demote to
  // context (unless the review dialog forces them to Implement); the review
  // dialog's contextOnly group forces nodes to context regardless of status.
  const implementIds = new Set(input.implement ?? []);
  const contextOnlyIds = new Set(input.contextOnly ?? []);
  const excludedIds = new Set(input.excluded ?? []);
  const selectedIds = selection.filter((id) => byId.has(id) && !excludedIds.has(id));
  const excluded = selection
    .filter((id) => excludedIds.has(id))
    .map((id) => byId.get(id))
    .filter((n): n is CalciteNode => !!n);

  // 1. Targets: selection minus excluded, minus hash-fresh done (demote).
  const targets: CalciteNode[] = [];
  const contexts = new Map<string, CalciteNode>();

  for (const id of selectedIds) {
    const node = byId.get(id)!;
    const forcedImplement = implementIds.has(id);
    const forcedContext = contextOnlyIds.has(id);
    const freshDone =
      node.status === 'done' &&
      node.statusHash !== null &&
      contentHashOf(node.content) === node.statusHash;
    const staleDone = node.status === 'done' && !freshDone;

    if (forcedImplement) {
      // User override: implement even if fresh done.
      if (staleDone) {
        warnings.push(
          `${shortId(id)} "${node.title}" is marked ${node.status} but its content changed since — treated as stale; verify against existing work.`,
        );
      }
      targets.push(node);
      continue;
    }
    if (forcedContext) {
      contexts.set(id, node);
      continue;
    }
    if (freshDone) {
      // Fresh done → context; duplicate-coverage check against priors.
      const covered = (input.priorPrompts ?? []).some((p) =>
        p.targetNodeIds.includes(id) &&
        p.nodeSnapshots[id]?.contentHash === node.statusHash,
      );
      warnings.push(
        covered
          ? `${shortId(id)} "${node.title}" is already done and was targeted by a prior prompt with unchanged content — treated as existing context.`
          : `${shortId(id)} "${node.title}" is already done (content unchanged) — demoted to existing context.`,
      );
      contexts.set(id, node);
      continue;
    }
    if (staleDone) {
      // Derived-stale done → scope-eligible + warning.
      warnings.push(
        `${shortId(id)} "${node.title}" is marked ${node.status} but its content changed since — treated as stale; verify against existing work.`,
      );
    }
    targets.push(node);
  }

  // 2. Context: transitive upstream walk (depends-on, blocks) from targets,
  // deduped (diamonds collapse naturally in the visited set).
  const edges = sheet.edges;
  const upstreamOf = (id: string) =>
    edges.filter((e) => e.target === id && (e.edgeType === 'depends-on' || e.edgeType === 'blocks')).map((e) => e.source);
  const downstreamOf = (id: string) =>
    edges.filter((e) => e.source === id && (e.edgeType === 'depends-on' || e.edgeType === 'blocks')).map((e) => e.target);

  const visited = new Set<string>();
  const queue = [...targets.map((t) => t.id)];
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id) || excludedIds.has(id)) continue; // excluded: gone from the graph
    visited.add(id);
    for (const up of upstreamOf(id)) {
      if (!visited.has(up)) queue.push(up);
    }
    for (const down of downstreamOf(id)) {
      if (!visited.has(down)) queue.push(down);
    }
  }
  // Context = everything reachable except the targets themselves (and
  // excluded nodes, which never re-enter). Direct downstream dependents
  // become acceptance criteria (kept as context, tagged in the prompt).
  const acceptanceIds = new Set(
    targets.flatMap((t) => downstreamOf(t.id)).filter((id) => !targets.some((t) => t.id === id)),
  );
  for (const id of visited) {
    if (excludedIds.has(id) || targets.some((t) => t.id === id)) continue;
    const node = byId.get(id);
    if (node) contexts.set(id, node);
  }
  const excludedFinal = [...excluded];
  const contextList: { node: CalciteNode; fromSheet?: string; acceptance?: boolean }[] =
    [...contexts.values()].map((node) => ({ node, acceptance: acceptanceIds.has(node.id) }));

  // 3. Cycles: detect via DFS on the relationship graph (targets+context).
  const relevantEdges = edges.filter(
    (e) =>
      (targets.some((t) => t.id === e.source) || contexts.has(e.source)) &&
      (targets.some((t) => t.id === e.target) || contexts.has(e.target)),
  );
  const cycles = findCycles(sheet.nodes.map((n) => n.id), relevantEdges.map((e) => [e.source, e.target] as const));
  if (cycles.length) {
    warnings.push(
      `Cycles / ambiguities detected: ${cycles
        .map((c) => c.map(shortId).join(' -> '))
        .join('; ')} — resolve manually.`,
    );
  }

  // Cross-sheet links (nodeLinks) as context, tagged with sheet name. The
  // linked nodes live in other sheets (data model already supports them;
  // the linking UX lands in v1.5).
  const allSheets = input.allSheets ?? {};
  const sheetNameOf = (sheetId: string) =>
    input.project.manifest.sheets.find((s) => s.sheetId === sheetId)?.name ?? sheetId;
  for (const t of targets) {
    for (const link of t.nodeLinks) {
      if (contexts.has(link.nodeId) || targets.some((x) => x.id === link.nodeId)) continue;
      const otherSheet = allSheets[link.sheetId];
      const linked = otherSheet?.nodes.find((n) => n.id === link.nodeId);
      if (linked) {
        contextList.push({ node: linked, fromSheet: sheetNameOf(link.sheetId) });
        warnings.push(
          `${shortId(linked.id)} "${linked.title}" is linked from "${t.title}" (sheet: ${sheetNameOf(link.sheetId)}) — included as context.`,
        );
      } else {
        warnings.push(
          `Cross-sheet link in "${t.title}" points to a missing node (${shortId(link.nodeId)} in "${sheetNameOf(link.sheetId)}") — skipped.`,
        );
      }
    }
  }

  // 4. Render.
  const template =
    (input.template && input.template.trim()) ||
    (config.promptTemplateOverride ?? '') ||
    DEFAULT_TEMPLATE;

  const implementBlock = targets.length
    ? targets
        .map((n) => {
          const lines = [
            `- [${shortId(n.id)}|${n.type}|${n.status}] "${n.title}"`,
            `  - Content: ${n.content || '(empty)'}`,
          ];
          if (n.status === 'rework' && n.changeRequests.length) {
            lines.push(`  - Change requests:`);
            for (const cr of n.changeRequests) lines.push(`    - ${cr}`);
          }
          lines.push(`  - Attachments: ${n.attachments.length ? n.attachments.map((a) => attachmentName(a)).join(', ') : 'none'}`);
          return lines.join('\n');
        })
        .join('\n')
    : '(no nodes selected — select nodes on the canvas first)';

  const contextBlock = contextList.length
    ? contextList
        .map(({ node: n, fromSheet, acceptance }) => {
          const fromSheetTag = fromSheet ? `| from sheet ${fromSheet}` : '';
          const acceptanceTag = acceptance ? `| acceptance criterion` : '';
          return [
            `- [${shortId(n.id)}|${n.type}|${n.status}${fromSheetTag}${acceptanceTag}] "${n.title}"`,
            `  - Content: ${n.content || '(empty)'}`,
          ].join('\n');
        })
        .join('\n')
    : '(none)';

  const relIds = new Set([...targets, ...contextList.map((c) => c.node)].map((n) => n.id));
  const relationships = relevantEdges
    .filter((e) => relIds.has(e.source) && relIds.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, edgeType: e.edgeType, label: e.label }));
  // Direction-explicit prose (an arrow + type code is easy to misread as the
  // inverse): our convention is source = prerequisite/upstream, so a
  // depends-on edge A -> B means "B depends on A", and a blocks edge A -> B
  // means "A blocks B". Titles inline so the agent never maps bare ids.
  const nodeTitle = (id: string) => byId.get(id)?.title ?? '(unknown)';
  const relationshipsBlock = relationships.length
    ? relationships
        .map((r) => {
          const s = `${shortId(r.source)} "${nodeTitle(r.source)}"`;
          const t = `${shortId(r.target)} "${nodeTitle(r.target)}"`;
          const label = r.label ? ` (label: ${r.label})` : '';
          switch (r.edgeType) {
            case 'depends-on':
              return `- ${t} depends on ${s}${label}`;
            case 'blocks':
              return `- ${s} blocks ${t}${label}`;
            case 'references':
              return `- ${s} references ${t}${label}`;
            default:
              // implements / future types: keep the raw arrow + type, with titles.
              return `- ${s} -> ${t} (${r.edgeType})${label}`;
          }
        })
        .join('\n')
    : '(none)';

  const withPriority = targets.filter((n) => n.priority != null).sort((a, b) => (a.priority! - b.priority!));
  // Suggested order: priorities win. Without any, derive a deterministic
  // build order from the dependency edges among the targets (source =
  // prerequisite comes first; Kahn's algorithm, ties in selection order;
  // cycle members appended after, in selection order — cycles warn already).
  const targetIdx = new Map(targets.map((n, i) => [n.id, i] as const));
  const indeg = new Map<string, number>(targets.map((n) => [n.id, 0]));
  const dependents = new Map<string, string[]>(targets.map((n) => [n.id, []]));
  for (const e of relevantEdges) {
    if (e.edgeType !== 'depends-on' && e.edgeType !== 'blocks') continue;
    if (!targetIdx.has(e.source) || !targetIdx.has(e.target) || e.source === e.target) continue;
    // Already counted this dependency pair?
    if (!(dependents.get(e.source) ?? []).includes(e.target)) {
      dependents.get(e.source)!.push(e.target);
      indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
    }
  }
  const ready = targets.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id);
  const order: string[] = [];
  while (ready.length) {
    ready.sort((a, b) => targetIdx.get(a)! - targetIdx.get(b)!);
    const id = ready.shift()!;
    order.push(id);
    for (const d of dependents.get(id) ?? []) {
      indeg.set(d, (indeg.get(d) ?? 1) - 1);
      if ((indeg.get(d) ?? 0) === 0) ready.push(d);
    }
  }
  for (const n of targets) if (!order.includes(n.id)) order.push(n.id); // cycle members
  const hasTargetDeps = relevantEdges.some(
    (e) => (e.edgeType === 'depends-on' || e.edgeType === 'blocks') &&
      targetIdx.has(e.source) && targetIdx.has(e.target) && e.source !== e.target,
  );
  const suggestedOrderBlock = withPriority.length
    ? withPriority.map((n, i) => `${i + 1}. ${shortId(n.id)} "${n.title}" (priority ${n.priority})`).join('\n')
    : hasTargetDeps
      ? order.map((id, i) => {
          const n = byId.get(id)!;
          const prereqs = relevantEdges
            .filter((e) => e.target === id && (e.edgeType === 'depends-on' || e.edgeType === 'blocks') && targetIdx.has(e.source))
            .map((e) => shortId(e.source));
          return `${i + 1}. ${shortId(id)} "${n.title}"${prereqs.length ? ` (after ${prereqs.join(', ')})` : ''}`;
        }).join('\n')
      : '';

  const assets = targets.flatMap((n) =>
    n.attachments.map((a) => `- ${attachmentName(a)} (${a.originPath ?? a.originUrl ?? a.assetFile ?? a.path ?? a.url ?? 'no origin'})`),
  );
  const assetsBlock = assets.length ? assets.join('\n') : '(none)';

  let promptText = template
    .replace('{comment}', input.comment?.trim() || 'No comment provided.')
    .replace('{implement}', implementBlock)
    .replace('{context}', contextBlock)
    .replace('{relationships}', relationshipsBlock)
    .replace('{suggestedOrder}', suggestedOrderBlock || '(no priorities or dependencies)')
    .replace('{assets}', assetsBlock);

  if (cycles.length) {
    promptText += `\n\n## Cycles / ambiguities\n${cycles.map((c) => `- ${c.map(shortId).join(' -> ')}`).join('\n')}`;
  }

  if (estimateTokens(promptText) > MAX_TOKENS) {
    warnings.push(
      `Prompt is large (~${estimateTokens(promptText)} tokens). No truncation applied — consider splitting the selection into smaller batches.`,
    );
  }

  return { promptText, targets, contexts: contextList, excluded: excludedFinal, warnings, relationships };
}

// Cycle detection (DFS, Johnson-lite: just report found cycles, capped).
function findCycles(nodes: string[], edges: readonly (readonly [string, string])[]): string[][] {
  const adj = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const [s, t] of edges) adj.get(s)?.push(t);
  const state = new Map<string, 0 | 1 | 2>(); // 0 unvisited, 1 in-stack, 2 done
  const stack: string[] = [];
  const cycles: string[][] = [];

  const dfs = (id: string) => {
    if (cycles.length >= 5) return; // cap: enough to surface the problem
    state.set(id, 1);
    stack.push(id);
    for (const next of adj.get(id) ?? []) {
      const st = state.get(next) ?? 0;
      if (st === 1) {
        const from = stack.indexOf(next);
        cycles.push([...stack.slice(from), next]);
      } else if (st === 0) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const n of nodes) if ((state.get(n) ?? 0) === 0) dfs(n);
  return cycles;
}
