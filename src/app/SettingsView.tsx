import { useStore } from '../state/store';
import { applyTheme } from '../theme';
import type { Theme } from '../types';

// Settings (PLAN.md §R). Theme live now; LLM presets + template editor in
// Step 6.
export function SettingsView() {
  const theme = useStore((s) => s.config.theme);
  const setTheme = useStore((s) => s.setTheme);

  const change = (t: Theme) => {
    applyTheme(t);
    void setTheme(t);
  };

  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Settings</h2>
      </header>
      <label className="calcite-label">
        Theme
        <select value={theme} onChange={(e) => change(e.target.value as Theme)}>
          <option value="system">System</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </label>
      <div className="calcite-empty">
        LLM presets and the prompt template editor arrive in Step 6 (PLAN.md).
      </div>
    </div>
  );
}