import { useStore } from '../state/store';
import type { CompileResult } from '../compiler/compilePrompt';

// Full-area prompt view (PLAN.md §R Prompt flow): the compiled prompt with
// Copy. Shown after Generate; reachable again later via history (Step 4).

// Clipboard without a secure context: navigator.clipboard is gated in the
// WebKitGTK dev webview (plain http) — fall back to execCommand.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function PromptView() {
  const result = useStore((s) => s.promptResult);
  const viewingEntry = useStore((s) => s.viewingEntry);
  const closePrompt = useStore((s) => s.closePrompt);
  const closeHistoryPrompt = useStore((s) => s.closeHistoryPrompt);

  if (result) return <PromptViewInner result={result} onBack={closePrompt} />;
  if (viewingEntry) {
    return (
      <PromptViewInner
        result={{
          promptText: viewingEntry.promptText,
          targets: [],
          contexts: [],
          excluded: [],
          warnings: [],
          relationships: [],
        }}
        onBack={closeHistoryPrompt}
        meta={viewingEntry.createdAt ? new Date(viewingEntry.createdAt).toLocaleString() : ''}
        historyEntry
      />
    );
  }
  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Prompt</h2>
      </header>
      <div className="calcite-empty" data-testid="prompt-empty">
        No prompt yet. Select nodes on the canvas and press Ctrl+Enter to
        review and generate one.
      </div>
    </div>
  );
}

function PromptViewInner({
  result,
  onBack,
  meta,
  historyEntry,
}: {
  result: CompileResult;
  onBack: () => void;
  /** Override the default "N targets · M context" meta line. */
  meta?: string;
  /** Re-viewing a past prompt: no target flips happened just now. */
  historyEntry?: boolean;
}) {
  const hasWarnings = result.warnings.length > 0;
  return (
    <div className="calcite-prompt-view" data-testid="prompt-view">
      <div className="calcite-prompt-header">
        <span className="calcite-prompt-title">Compiled prompt</span>
        <span className="calcite-prompt-meta">
          {meta ?? `${result.targets.length} target${result.targets.length === 1 ? '' : 's'} · ${result.contexts.length} context`}
          {historyEntry ? ' · from history' : ''}
        </span>
        <div className="calcite-prompt-header-actions">
          <button onClick={() => void copyText(result.promptText)} data-testid="prompt-copy">
            Copy
          </button>
          <button onClick={onBack} data-testid="prompt-back">
            Back
          </button>
        </div>
      </div>
      {hasWarnings && (
        <div className="calcite-prompt-warnings" data-testid="prompt-warnings">
          {result.warnings.map((w, i) => (
            <div key={i} className="calcite-prompt-warning">{w}</div>
          ))}
        </div>
      )}
      <pre className="calcite-prompt-text" data-testid="prompt-text">
        {result.promptText}
      </pre>
    </div>
  );
}
