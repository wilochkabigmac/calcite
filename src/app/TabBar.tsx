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
  const inputRef = useRef<HTMLInputElement>(null);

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
      {sheets.map((s, i) => (
        <div
          key={s.sheetId}
          className={`calcite-tab ${s.sheetId === activeSheetId ? 'active' : ''}`}
          onClick={() => void setActiveSheet(s.sheetId)}
          onDoubleClick={() => {
            setEditing(s.sheetId);
            setEditValue(s.name);
          }}
          title="Double-click to rename"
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
          <span className="calcite-tab-movers">
            <button
              className="small ghost"
              title="Move left"
              disabled={i === 0}
              onClick={(e) => {
                e.stopPropagation();
                void moveSheet(s.sheetId, -1);
              }}
            >
              ‹
            </button>
            <button
              className="small ghost"
              title="Move right"
              disabled={i === sheets.length - 1}
              onClick={(e) => {
                e.stopPropagation();
                void moveSheet(s.sheetId, 1);
              }}
            >
              ›
            </button>
          </span>
        </div>
      ))}
      <button className="calcite-tab-add" onClick={() => void addSheet()} title="New sheet">
        +
      </button>
    </div>
  );
}
