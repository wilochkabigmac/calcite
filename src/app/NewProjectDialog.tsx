import { useState } from 'react';
import { useStore } from '../state/store';

export function NewProjectDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const createProject = useStore((s) => s.createProject);
  const defaultRoot = useStore((s) => s.config.defaultRoot);
  const setView = useStore((s) => s.setView);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createProject(name);
      setView('work');
      onClose();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="calcite-overlay" onMouseDown={onClose}>
      <div className="calcite-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <h3>New project</h3>
        <label className="calcite-label">
          Name
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="My project"
          />
        </label>
        <div className="calcite-hint">Location: {defaultRoot}</div>
        {error && <div className="calcite-error">{error}</div>}
      <div className="calcite-dialog-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={submit} disabled={busy}>
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
