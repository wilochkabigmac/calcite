// Prompt History (PLAN.md §R). Entries arrive in Step 4; placeholder panel.
export function HistoryView() {
  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Prompt History</h2>
      </header>
      <div className="calcite-empty">
        Prompt history arrives in Step 4 (PLAN.md). Every prompt you generate
        will be listed here — click an entry to reopen its sheet and highlight
        the nodes it covered.
      </div>
    </div>
  );
}