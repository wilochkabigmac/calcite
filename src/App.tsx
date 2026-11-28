import { useEffect } from 'react';
import './App.css';
import { useStore } from './state/store';
import { applyTheme, watchSystemTheme } from './theme';
import { Sidebar } from './app/Sidebar';
import { TabBar } from './app/TabBar';
import { CanvasView } from './canvas/CanvasView';

export default function App() {
  const ready = useStore((s) => s.ready);
  const error = useStore((s) => s.error);
  const setError = useStore((s) => s.setError);
  const config = useStore((s) => s.config);
  const current = useStore((s) => s.current);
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
            {current ? (
              <>
                <TabBar />
                <CanvasView />
              </>
            ) : (
              <div className="calcite-welcome">
                <h1>Calcite</h1>
                <p>
                  Open a project from the sidebar, or create a new one to start
                  placing nodes.
                </p>
                <p className="calcite-hint">
                  Double-click the canvas to add a node. Drag between node
                  handles to connect them.
                </p>
              </div>
            )}
          </main>
          {error && (
            <div className="calcite-error-bar" onClick={() => setError(null)}>
              {error} <span className="calcite-dismiss">×</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
