import { useStore, type View } from '../state/store';
import { BookIcon, FileIcon, GearIcon, PencilIcon } from './icons';

// Left icon rail (PLAN.md §R "Key UI behaviors"): Work (pencil), Projects
// (file), Prompt History (book), Settings (gear). The rail is always visible
// with vector icons + tooltips; the selected view replaces the work area.

const ITEMS: { view: View; label: string; icon: () => React.ReactElement }[] = [
  { view: 'work', label: 'Work', icon: PencilIcon },
  { view: 'projects', label: 'Projects', icon: FileIcon },
  { view: 'history', label: 'Prompt History', icon: BookIcon },
  { view: 'settings', label: 'Settings', icon: GearIcon },
];

export function Sidebar() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);

  return (
    <aside className="calcite-rail">
      <nav className="calcite-rail-nav">
        {ITEMS.map(({ view: v, label, icon: Icon }) => (
          <button
            key={v}
            className={view === v ? 'active' : ''}
            onClick={() => setView(v)}
            title={label}
            aria-label={label}
          >
            <Icon />
          </button>
        ))}
      </nav>
    </aside>
  );
}