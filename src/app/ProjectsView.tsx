import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { api } from '../io/api';
import { pickDirectory } from '../io/attachments';
import { NewProjectDialog } from './NewProjectDialog';

// Full-area view replacing the work area (PLAN.md §R). Selected from the rail.
// Step 8: projects whose folder vanished show a "moved" state with a Relink
// flow that points the recent entry at the new location.
export function ProjectsView() {
  const projects = useStore((s) => s.config.projects);
  const current = useStore((s) => s.current);
  const setView = useStore((s) => s.setView);
  const openProject = useStore((s) => s.openProject);
  const relocateProject = useStore((s) => s.relocateProject);
  const removeProject = useStore((s) => s.removeProject);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [dialogOpen, setDialogOpen] = useState(false);

  // Probe each recent project's folder; a missing one shows "moved".
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const results = await Promise.all(
        projects.map(async (p) => [p.path, await api.pathExists(p.path).catch(() => false)] as const),
      );
      if (cancelled) return;
      setMissing(new Set(results.filter(([, ok]) => !ok).map(([path]) => path)));
    })();
    return () => {
      cancelled = true;
    };
  }, [projects]);

  const open = async (path: string) => {
    if (missing.has(path)) return;
    try {
      await openProject(path);
      setView('work');
    } catch {
      // Error (+ folder affordance) already surfaced by the store.
    }
  };

  const relink = async (oldPath: string) => {
    const newPath = await pickDirectory();
    if (!newPath || newPath === oldPath) return;
    try {
      await relocateProject(oldPath, newPath);
      setView('work');
    } catch (e) {
      useStore.getState().setError(String(e), newPath);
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
        <div className="calcite-empty" data-testid="projects-empty">
          No projects yet. Create one to start placing nodes.
        </div>
      ) : (
        <ul className="calcite-project-grid">
          {projects.map((p) => {
            const moved = missing.has(p.path);
            return (
              <li
                key={p.path}
                className={`calcite-project-card ${current?.path === p.path ? 'current' : ''} ${moved ? 'moved' : ''}`}
                onClick={() => void open(p.path)}
                title={p.path}
                data-testid={moved ? 'project-moved' : 'project-card'}
              >
                <div className="calcite-project-card-name">{p.name}</div>
                {moved ? (
                  <div className="calcite-project-moved">
                    <span className="calcite-moved-badge">moved or deleted</span>
                    <button
                      className="small"
                      data-testid="relink-button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void relink(p.path);
                      }}
                    >
                      Relink…
                    </button>
                  </div>
                ) : null}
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
            );
          })}
        </ul>
      )}

      {dialogOpen && <NewProjectDialog onClose={() => setDialogOpen(false)} />}
    </div>
  );
}
