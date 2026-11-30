import { useEffect } from 'react';
import './App.css';
import { useStore } from './state/store';
import { api } from './io/api';
import { applyTheme, watchSystemTheme } from './theme';
import { Sidebar } from './app/Sidebar';
import { TabBar } from './app/TabBar';
import { Toolbar } from './app/Toolbar';
import { Inspector } from './inspector/Inspector';
import { ProjectsView } from './app/ProjectsView';
import { HistoryView } from './app/HistoryView';
import { SettingsView } from './app/SettingsView';
import { CanvasView } from './canvas/CanvasView';
import { ReviewDialog } from './prompt/ReviewDialog';
import { PromptView } from './prompt/PromptView';

export default function App() {
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  const errorFolder = useStore((s) => s.errorFolder);
  const setError = useStore((s) => s.setError);
  const config = useStore((s) => s.config);
  const current = useStore((s) => s.current);
  const view = useStore((s) => s.view);
  const reviewOpen = useStore((s) => s.reviewOpen);
  const init = useStore((s) => s.init);

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    applyTheme(config.theme);
    return watchSystemTheme(() => applyTheme(config.theme));
  }, [config.theme]);

  return (
    <div className="calcite-shell">
      {!ready ? null : (
        <>
          <Sidebar />
          <main className="calcite-main">
            {view === 'projects' && <ProjectsView />}
            {view === 'history' && <HistoryView />}
            {view === 'settings' && <SettingsView />}
            {view === 'prompt' && <PromptView />}
            {view === 'work' && (
              current ? (
                <div className="calcite-work">
                  <div className="calcite-work-main">
                    <TabBar />
                    <Toolbar />
                    <CanvasView />
                  </div>
                  <Inspector />
                </div>
              ) : (
                <div className="calcite-welcome">
                  <h1>Calcite</h1>
                  <p>
                    Open a project from Projects, or create a new one to start
                    placing nodes.
                  </p>
                </div>
              )
            )}
            {reviewOpen && <ReviewDialog />}
          </main>
          {error && (
            <div className="calcite-error-bar">
              <span onClick={() => setError(null)}>{error}</span>
              {errorFolder && (
                <button
                  className="small"
                  data-testid="error-open-folder"
                  onClick={(e) => {
                    e.stopPropagation();
                    void api.revealInFileManager(errorFolder).catch(() => {});
                  }}
                >
                  Open folder
                </button>
              )}
              <span className="calcite-dismiss" onClick={() => setError(null)}>×</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}