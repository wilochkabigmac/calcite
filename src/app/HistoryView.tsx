// Prompt History panel (PLAN.md Step 4). Entries list (comment, date, node
// count, project/sheet); click-through reopens the sheet with highlights;
// per-entry View re-reads the prompt text; broken references degrade.
import { useStore } from '../state/store';
import { shortId } from '../compiler/compilePrompt';
import type { PromptEntry } from '../types';

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function HistoryView() {
  const history = useStore((s) => s.history);
  const current = useStore((s) => s.current);
  const config = useStore((s) => s.config);
  const openHistoryEntry = useStore((s) => s.openHistoryEntry);
  const viewHistoryPrompt = useStore((s) => s.viewHistoryPrompt);

  // Resolve display names: project via config refs (or the open one), sheet
  // via the open manifest when the entry belongs to it — degrade to ids.
  const describe = (entry: PromptEntry) => {
    const projectName =
      current?.manifest.projectId === entry.projectId
        ? current.manifest.name
        : config.projects.find((p) => p.projectId === entry.projectId)?.name ?? shortId(entry.projectId);
    const sheetName =
      current?.manifest.projectId === entry.projectId
        ? current.manifest.sheets.find((s) => s.sheetId === entry.sheetId)?.name ?? '(deleted sheet)'
        : entry.sheetId.slice(0, 4);
    return { projectName, sheetName };
  };

  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Prompt History</h2>
      </header>
      {history.length === 0 ? (
        <div className="calcite-empty">
          No prompts yet. Select nodes on the canvas and press Ctrl+Enter to
          compile one — every prompt you generate is listed here.
        </div>
      ) : (
        <div className="calcite-history-list" data-testid="history-list">
          {history.map((entry) => {
            const { projectName, sheetName } = describe(entry);
            return (
              <div
                key={entry.promptId}
                className="calcite-history-row"
                data-testid="history-row"
                onClick={() => void openHistoryEntry(entry)}
              >
                <div className="calcite-history-main">
                  <span className="calcite-history-comment">
                    {entry.comment.trim() || '(no comment)'}
                  </span>
                  <span className="calcite-history-meta">
                    {fmtDate(entry.createdAt)} · {projectName} / {sheetName}
                  </span>
                </div>
                <div className="calcite-history-side">
                  <span className="calcite-history-counts">
                    {entry.targetNodeIds.length} target{entry.targetNodeIds.length === 1 ? '' : 's'}
                    {' · '}
                    {entry.contextNodeIds.length} context
                  </span>
                  <button
                    className="calcite-history-view"
                    onClick={(e) => {
                      e.stopPropagation();
                      viewHistoryPrompt(entry);
                    }}
                    title="View the prompt text"
                  >
                    View
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
