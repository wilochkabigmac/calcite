// Settings (PLAN.md Step 6): theme, LLM preset CRUD, active preset, key
// storage via the OS keychain (keys never touch config.json), prompt
// template editor with the placeholder list + reset to default. Presets are
// inert in v1 — no LLM calls anywhere; this page reserves that seam.
import { useRef, useState } from 'react';
import { useStore } from '../state/store';
import { applyTheme } from '../theme';
import { DEFAULT_TEMPLATE } from '../compiler/compilePrompt';
import { api } from '../io/api';
import type { Theme } from '../types';

// The tokens the compiler substitutes; click inserts at the cursor.
const PLACEHOLDERS: { token: string; hint: string }[] = [
  { token: '{comment}', hint: 'user intent from the review dialog' },
  { token: '{implement}', hint: 'target nodes' },
  { token: '{context}', hint: 'existing-context nodes' },
  { token: '{relationships}', hint: 'edges among the prompt nodes' },
  { token: '{suggestedOrder}', hint: 'priority or dependency order' },
  { token: '{assets}', hint: 'attachment names + origins' },
];

export function SettingsView() {
  const theme = useStore((s) => s.config.theme);
  const setTheme = useStore((s) => s.setTheme);
  const presets = useStore((s) => s.config.presets);
  const activePresetId = useStore((s) => s.config.activePresetId);
  const addPreset = useStore((s) => s.addPreset);
  const updatePreset = useStore((s) => s.updatePreset);
  const deletePreset = useStore((s) => s.deletePreset);
  const setActivePreset = useStore((s) => s.setActivePreset);
  const templateOverride = useStore((s) => s.config.promptTemplateOverride);
  const setTemplateOverride = useStore((s) => s.setTemplateOverride);
  const setError = useStore((s) => s.setError);

  const change = (t: Theme) => {
    applyTheme(t);
    void setTheme(t);
  };

  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Settings</h2>
      </header>
      <div className="calcite-settings-page">
        <label className="calcite-label">
          Theme
          <select value={theme} onChange={(e) => change(e.target.value as Theme)}>
            <option value="system">System</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </select>
        </label>

        <section className="calcite-settings-section">
          <div className="calcite-section-header">
            <h3>LLM presets</h3>
            <button className="small" data-testid="add-preset" onClick={addPreset}>
              + Add preset
            </button>
          </div>
          <p className="calcite-section-hint">
            Presets are inert in v1 — they store where a model would live and
            its API key (in the OS keychain, never in files). No calls are
            made anywhere.
          </p>
          <label className="calcite-label">
            Active preset
            <select
              value={activePresetId ?? ''}
              onChange={(e) => setActivePreset(e.target.value || null)}
              data-testid="active-preset"
            >
              <option value="">(none)</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          {presets.map((p) => (
            <PresetRow key={p.id} preset={p} onChange={updatePreset} onDelete={deletePreset} onError={setError} />
          ))}
        </section>

        <TemplateEditor
          override={templateOverride}
          onSave={setTemplateOverride}
        />
      </div>
    </div>
  );
}

function PresetRow({
  preset,
  onChange,
  onDelete,
  onError,
}: {
  preset: { id: string; name: string; baseUrl: string; model: string; keyRef: string | null };
  onChange: (p: typeof preset) => void;
  onDelete: (id: string) => void;
  onError: (msg: string) => void;
}) {
  const [keyInput, setKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const saveKey = async () => {
    const key = keyInput.trim();
    if (!key) return;
    setSavingKey(true);
    try {
      await api.storeSecret(preset.id, key);
      onChange({ ...preset, keyRef: preset.id });
      setKeyInput('');
    } catch (e) {
      onError(String(e));
    } finally {
      setSavingKey(false);
    }
  };

  const removeKey = async () => {
    try {
      await api.deleteSecret(preset.id);
      onChange({ ...preset, keyRef: null });
    } catch (e) {
      onError(String(e));
    }
  };

  return (
    <div className="calcite-preset-row" data-testid="preset-row">
      <div className="calcite-preset-fields">
        <label className="calcite-label">
          Name
          <input
            value={preset.name}
            onChange={(e) => onChange({ ...preset, name: e.target.value })}
            data-testid="preset-name"
          />
        </label>
        <label className="calcite-label">
          Base URL
          <input
            value={preset.baseUrl}
            placeholder="https://…"
            onChange={(e) => onChange({ ...preset, baseUrl: e.target.value })}
          />
        </label>
        <label className="calcite-label">
          Model
          <input
            value={preset.model}
            onChange={(e) => onChange({ ...preset, model: e.target.value })}
          />
        </label>
        <label className="calcite-label">
          API key
          {preset.keyRef ? (
            <span className="calcite-key-saved" data-testid="key-saved">
              stored in the OS keychain ✓{' '}
              <button className="small ghost" onClick={() => void removeKey()}>Remove</button>
            </span>
          ) : (
            <span className="calcite-key-input">
              <input
                type="password"
                value={keyInput}
                placeholder="sk-…"
                onChange={(e) => setKeyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void saveKey();
                }}
              />
              <button className="small" disabled={savingKey || !keyInput.trim()} onClick={() => void saveKey()}>
                Save key
              </button>
            </span>
          )}
        </label>
      </div>
      <button className="small danger" data-testid="preset-delete" onClick={() => onDelete(preset.id)}>
        Delete preset
      </button>
    </div>
  );
}

function TemplateEditor({
  override,
  onSave,
}: {
  override: string | null;
  onSave: (t: string | null) => void;
}) {
  const value = override ?? DEFAULT_TEMPLATE;
  const isOverridden = override != null && override.trim() !== '';
  const ref = useRef<HTMLTextAreaElement>(null);

  const insertAtCursor = (token: string) => {
    const ta = ref.current;
    if (!ta) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onSave(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <section className="calcite-settings-section">
      <div className="calcite-section-header">
        <h3>Prompt template</h3>
        <button
          className="small"
          data-testid="template-reset"
          disabled={!isOverridden}
          onClick={() => onSave(null)}
        >
          Reset to default
        </button>
      </div>
      <p className="calcite-section-hint">
        Used by the prompt compiler ({'{'}comment{'}'} etc. are substituted at
        compile time). Without an override the built-in template is used.
      </p>
      <div className="calcite-placeholder-row">
        {PLACEHOLDERS.map(({ token, hint }) => (
          <button
            key={token}
            className="small ghost"
            title={`Insert ${token} — ${hint}`}
            data-testid={`ph-${token.slice(1, -1)}`}
            onClick={() => insertAtCursor(token)}
          >
            {token}
          </button>
        ))}
      </div>
      <textarea
        ref={ref}
        className="calcite-template-editor"
        rows={14}
        value={value}
        onChange={(e) => onSave(e.target.value)}
        data-testid="template-editor"
      />
    </section>
  );
}
