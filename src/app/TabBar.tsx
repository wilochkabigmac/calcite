import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store';

export function TabBar() {
  const current = useStore((s) => s.current);
  const activeSheetId = useStore((s) => s.activeSheetId);
  const setActiveSheet = useStore((s) => s.setActiveSheet);
  const addSheet = useStore((s) => s.addSheet);
  const renameSheet = useStore((s) => s.renameSheet);
  const moveSheet = useStore((s) => s.moveSheet);

  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [menuFor, setMenuFor] = useState<{ sheetId: string; x: number; y: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const menuIdx = () =>
    menuFor ? sheets.findIndex((s) => s.sheetId === menuFor.sheetId) : -1;

  // Close the context menu on any outside click.
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menuFor]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  if (!current) return null;
  const sheets = [...current.manifest.sheets].sort((a, b) => a.order - b.order);

  const commitRename = async () => {
    if (editing) await renameSheet(editing, editValue);
    setEditing(null);
  };

  return (
    <div className="calcite-tabbar">
      {sheets.map((s) => (
        <div
          key={s.sheetId}
          className={`calcite-tab ${s.sheetId === activeSheetId ? 'active' : ''}`}
          onClick={() => void setActiveSheet(s.sheetId)}
          onDoubleClick={() => {
            setEditing(s.sheetId);
            setEditValue(s.name);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuFor({ sheetId: s.sheetId, x: e.clientX, y: e.clientY });
          }}
          title="Click to switch | double-click to rename | right-click to move"
        >
          {editing === s.sheetId ? (
            <input
              ref={inputRef}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRename();
                if (e.key === 'Escape') setEditing(null);
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <span className="calcite-tab-name">{s.name}</span>
          )}
        </div>
      ))}
      <button className="calcite-tab-add" onClick={() => void addSheet()} title="New sheet">
        +
      </button>
      {menuFor && (
        <div className="calcite-popover" style={{ position: 'fixed', left: menuFor.x, top: menuFor.y }}>
          <button disabled={menuIdx() === 0} onClick={() => { void moveSheet(menuFor.sheetId, -1); setMenuFor(null); }}>
            Move left
          </button>
          <button disabled={menuIdx() === sheets.length - 1} onClick={() => { void moveSheet(menuFor.sheetId, 1); setMenuFor(null); }}>
            Move right
          </button>
        </div>
      )}
    </div>
  );
}
