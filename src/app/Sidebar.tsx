import { useState } from 'react';
import { useStore } from '../state/store';
import { applyTheme } from '../theme';
import type { Theme } from '../types';
import { NewProjectDialog } from './NewProjectDialog';

type Panel = 'projects' | 'history' | 'settings';

export function Sidebar() {
  const [expanded, setExpanded] = useState(true);
  const [panel, setPanel] = useState<Panel>('projects');
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <aside className={`calcite-sidebar ${expanded ? 'expanded' : 'collapsed'}`}>
      <button
        className="calcite-sidebar-toggle"
        onClick={() => setExpanded((e) => !e)}
        title={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
      >
        {expanded ? '‹' : '›'}
      </button>
      <nav className="calcite-sidebar-nav">
        <button
          className={panel === 'projects' ? 'active' : ''}
          onClick={() => setPanel('projects')}
          title="Projects"
        >
          {expanded ? 'Projects' : 'P'}
        </button>
        <button
          className={panel === 'history' ? 'active' : ''}
          onClick={() => setPanel('history')}
          title="Prompt History"
        >
          {expanded ? 'Prompt History' : 'H'}
        </button>
        <button
          className={panel === 'settings' ? 'active' : ''}
          onClick={() => setPanel('settings')}
          title="Settings"
        >
          {expanded ? 'Settings' : 'S'}
        </button>
      </nav>
      {expanded && (
        <div className="calcite-sidebar-body">
          {panel === 'projects' && <ProjectsPanel onNew={() => setDialogOpen(true)} />}
          {panel === 'history' && <HistoryPanel />}
          {panel === 'settings' && <SettingsPanel />}
        </div>
      )}
      {dialogOpen && <NewProjectDialog onClose={() => setDialogOpen(false)} />}
    </aside>
  );
}

function ProjectsPanel({ onNew }: { onNew: () => void }) {
  const projects = useStore((s) => s.config.projects);
  const current = useStore((s) => s.current);
  const openProject = useStore((s) => s.openProject);
  const closeProject = useStore((s) => s.closeProject);
  const removeProject = useStore((s) => s.removeProject);
  const setError = useStore((s) => s.setError);

  const open = async (path: string) => {
    try {
      await openProject(path);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="calcite-panel">
      <div className="calcite-panel-header">
        <span>Projects</span>
        <button className="small" onClick={onNew}>
          + New
        </button>
      </div>
      {current && (
        <div className="calcite-current-project">
          <div className="calcite-current-name">{current.manifest.name}</div>
          <button className="small" onClick={closeProject}>
            Close project
          </button>
        </div>
      )}
      <ul className="calcite-project-list">
        {projects.length === 0 && (
          <li className="calcite-empty">No projects yet.</li>
        )}
        {projects.map((p) => (
          <li
            key={p.path}
            className={current?.path === p.path ? 'active' : ''}
            onClick={() => current?.path !== p.path && open(p.path)}
            title={p.path}
          >
            <span className="calcite-project-name">{p.name}</span>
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
    </div>
  );
}

function HistoryPanel() {
  return (
    <div className="calcite-panel">
      <div className="calcite-panel-header">Prompt History</div>
      <div className="calcite-empty">
        Prompt history arrives in Step 4 (PLAN.md). Nothing is generated yet.
      </div>
    </div>
  );
}

function SettingsPanel() {
  const theme = useStore((s) => s.config.theme);
  const setTheme = useStore((s) => s.setTheme);

  const change = (t: Theme) => {
    applyTheme(t);
    void setTheme(t);
  };

  return (
    <div className="calcite-panel">
      <div className="calcite-panel-header">Settings</div>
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
