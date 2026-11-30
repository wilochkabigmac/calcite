import { useMemo, useState } from 'react';
import { useStore } from '../state/store';
import { compilePrompt, estimateTokens, MAX_TOKENS, shortId } from '../compiler/compilePrompt';

// Review dialog (PLAN.md §R Prompt flow): the default grouping is computed
// by the compiler from the plain selection (fresh-done demotes to context,
// upstream/downstream walk) — the user then moves nodes between
// Implement / Context only / Exclude and adds a comment, then Generate.
type Group = 'implement' | 'context' | 'exclude';

const GROUP_ORDER: Record<Group, number> = { implement: 0, context: 1, exclude: 2 };

export function ReviewDialog() {
  const reviewOpen = useStore((s) => s.reviewOpen);
  const closeReview = useStore((s) => s.closeReview);
  const generatePrompt = useStore((s) => s.generatePrompt);
  const current = useStore((s) => s.current);
  const sheet = useStore((s) =>
    s.activeSheetId ? s.sheets[s.activeSheetId] : undefined,
  );
  const selectedNodeIds = useStore((s) => s.selectedNodeIds);

  const [comment, setComment] = useState('');
  const [generating, setGenerating] = useState(false);

  const selection = useMemo(() => [...selectedNodeIds], [selectedNodeIds]);

  // Default grouping straight from the compiler (plain run, no overrides).
  const defaultGroups = useMemo(() => {
    if (!sheet || !current) return null;
    const r = compilePrompt({
      selection,
      sheet,
      allSheets: useStore.getState().sheets,
      project: current,
      config: useStore.getState().config,
    });
    return r;
  }, [selection, sheet, current]);

  const [assignment, setAssignment] = useState<Record<string, Group>>({});  // Whether the user moved any node out of the compiler's default grouping.
  // If untouched, we pass EMPTY groups so the compiler re-runs its natural
  // logic — that keeps its warnings (done-demotion, duplicate coverage) in
  // the final prompt instead of treating the default as explicit choices.
  const [touched, setTouched] = useState(false);
  // Reset the assignment each time the dialog opens with a new selection.
  const selectionKey = useMemo(() => selection.join(','), [selection]);
  useMemo(() => {
    const map: Record<string, Group> = {};
    if (defaultGroups) {
      for (const t of defaultGroups.targets) map[t.id] = 'implement';
      for (const c of defaultGroups.contexts) map[c.node.id] = 'context';
    }
    setAssignment(map);
    setTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey, reviewOpen]);

  // Pre-flight size estimate for the CURRENT grouping (Step 8): the same
  // compiler run the Generate button would do, so the review dialog warns
  // before a prompt is created rather than only after.
  const tokenEstimate = useMemo(() => {
    if (!sheet || !current) return 0;
    const implement: string[] = [];
    const contextOnly: string[] = [];
    const excluded: string[] = [];
    if (touched) {
      for (const id of selection) {
        const g = assignment[id] ?? 'implement';
        if (g === 'implement') implement.push(id);
        else if (g === 'context') contextOnly.push(id);
        else excluded.push(id);
      }
    }
    const r = compilePrompt({
      selection,
      sheet,
      allSheets: useStore.getState().sheets,
      project: current,
      config: useStore.getState().config,
      ...(touched ? { implement, contextOnly, excluded } : {}),
    });
    return estimateTokens(r.promptText);
  }, [assignment, touched, selection, sheet, current]);
  const overLimit = tokenEstimate > MAX_TOKENS;

  if (!reviewOpen || !sheet || !current || !defaultGroups) return null;

  const all = sheet.nodes.filter((n) => selection.includes(n.id));
  if (!all.length) return null;

  const rows = [...all].sort((a, b) => {
    const ga = assignment[a.id] ?? 'implement';
    const gb = assignment[b.id] ?? 'implement';
    return GROUP_ORDER[ga] - GROUP_ORDER[gb];
  });

  const setGroup = (id: string, g: Group) => {
    setAssignment((a) => ({ ...a, [id]: g }));
    setTouched(true);
  };

  const onGenerate = async () => {
    setGenerating(true);
    let implement: string[] = [];
    let contextOnly: string[] = [];
    let excluded: string[] = [];
    if (touched) {
      for (const id of selection) {
        const g = assignment[id] ?? 'implement';
        if (g === 'implement') implement.push(id);
        else if (g === 'context') contextOnly.push(id);
        else excluded.push(id);
      }
    } // untouched: empty groups — the compiler applies its natural defaults.
    await generatePrompt(comment, { implement, contextOnly, excluded });
    setGenerating(false);
  };

  return (
    <div className="calcite-modal-backdrop" onMouseDown={(e) => e.stopPropagation()}>
      <div className="calcite-review-dialog" data-testid="review-dialog">
        <div className="calcite-review-header">
          <span>Review prompt scope</span>
          <span className="calcite-review-count">
            <span
              className={`calcite-review-estimate ${overLimit ? 'over' : ''}`}
              data-testid="review-estimate"
              title={overLimit ? `Over the ~${MAX_TOKENS}-token guideline — consider a smaller selection` : undefined}
            >
              ~{tokenEstimate} tokens{overLimit ? ' — large' : ''}
            </span>
            {' · '}
            {all.length} nodes
          </span>
        </div>
        <div className="calcite-review-body">
          <label className="calcite-label">
            User intent (what should the agent do?)
            <textarea
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="e.g. Implement the login flow; the rest is context."
              data-testid="review-comment"
            />
          </label>
          <div className="calcite-review-nodes">
            {rows.map((n) => (
              <div key={n.id} className={`calcite-review-row group-${assignment[n.id] ?? 'implement'}`}>
                <span className="calcite-review-id">{shortId(n.id)}</span>
                <span className="calcite-review-title">{n.title || 'Untitled'}</span>
                <span className="calcite-review-status">{n.status}</span>
                <select
                  value={assignment[n.id] ?? 'implement'}
                  onChange={(e) => setGroup(n.id, e.target.value as Group)}
                  aria-label={`Group for ${n.title || n.id}`}
                >
                  <option value="implement">Implement</option>
                  <option value="context">Context only</option>
                  <option value="exclude">Exclude</option>
                </select>
              </div>
            ))}
          </div>
        </div>
        <div className="calcite-review-actions">
          <button onClick={() => closeReview()}>Cancel</button>
          <button
            className="primary"
            onClick={() => void onGenerate()}
            disabled={generating || !selection.length}
            data-testid="review-generate"
          >
            {generating ? 'Generating…' : 'Generate'}
          </button>
        </div>
      </div>
    </div>
  );
}
