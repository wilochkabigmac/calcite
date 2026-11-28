import { useState } from 'react';
import { useStore } from '../state/store';
import { NewProjectDialog } from './NewProjectDialog';

// Full-area view replacing the work area (PLAN.md §R). Selected from the rail.
export function ProjectsView() {
  const projects = useStore((s) => s.config.projects);
  const current = useStore((s) => s.current);
  const setView = useStore((s) => s.setView);
  const openProject = useStore((s) => s.openProject);
  const removeProject = useStore((s) => s.removeProject);
  const setError = useStore((s) => s.setError);
  const [dialogOpen, setDialogOpen] = useState(false);

  const open = async (path: string) => {
    try {
      await openProject(path);
      setView('work');
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="calcite-page">
      <header className="calcite-page-header">
        <h2>Projects</h2>
        <button className="primary" onClick={() => setDialogOpen(true)}>
          + New project
        </button>
      </header>

      {current && (
        <div className="calcite-open-now">
          Open now: <strong>{current.manifest.name}</strong> (
          {current.manifest.sheets.length} sheet
          {current.manifest.sheets.length === 1 ? '' : 's'})
          <button className="small" onClick={() => setView('work')}>
            Back to canvas
          </button>
        </div>
      )}

      {projects.length === 0 ? (
        <div className="calcite-empty">
          No projects yet. Create one to start placing nodes.
        </div>
      ) : (
        <ul className="calcite-project-grid">
          {projects.map((p) => (
            <li
              key={p.path}
              className={`calcite-project-card ${current?.path === p.path ? 'current' : ''}`}
              onClick={() => void open(p.path)}
              title={p.path}
            >
              <div className="calcite-project-card-name">{p.name}</div>
              <button
                className="small ghost"
                title="Remove from list (files are not deleted)"
                onClick={(e) => {
                  e.stopPropagation();
                  void removeProject(p.path);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {dialogOpen && <NewProjectDialog onClose={() => setDialogOpen(false)} />}
    </div>
  );
}