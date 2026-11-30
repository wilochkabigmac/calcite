# Calcite — Build Plan & Step Prompts

**Calcite** — a Linux + Windows desktop canvas app (Tauri 2 + React + React Flow) for spatial thinking with logic nodes, whose core feature is compiling node selections into clean, structured, AI-agent-ready prompts.

This document is the authoritative spec AND the work queue. Work proceeds **step by step**: each numbered step below is a self-contained prompt to execute. A step is only done when its Acceptance criteria pass AND its commit is made. If code and this doc disagree, fix one of them; do not improvise.

---

## Ground rules (apply to every step)

1. **Commit after every step** (and after any meaningful sub-unit). Conventional commits: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `build:`. Never leave a step uncommitted.
2. Every structural decision made during work that is not in this doc → update this doc (`docs/PLAN.md` once the repo exists) in the same commit or a `docs:` follow-up.
3. **Linux (x86_64) and Windows (x86_64) are both first-class.** No platform-specific code without a `#[cfg]`/runtime branch + note in this doc. Never hardcode `/` — use Tauri path APIs.
4. No truncation, no stubs-with-TODO left behind in a committed step. If something is deferred, it must be listed in this doc's Deferred section.
5. IDs are UUID v4, generated at creation, never positional. All JSON writes are atomic (write `.tmp` → rename).
6. The app never talks to the user's agent, never writes outside its own project/config folders.

## Reference spec (the prompts below refer to these sections)

### R. Stack

| Decision | Choice |
|---|---|
| Shell | Tauri 2 (Rust backend, system webview) |
| Frontend | React + TypeScript, Vite |
| Canvas | `@xyflow/react` (React Flow), one canvas per sheet |
| State | Zustand |
| Styling | CSS modules (start simple; no UI kit) |
| Storage | Folder-per-project, JSON, UTF-8 |
| Prompt generation | Deterministic TS compiler in v1 (no LLM call). "Compress with LLM" button deferred to v2 |
| Secrets | OS keychain via `keyring` crate (Linux: libsecret, Windows: Credential Manager) — never plaintext JSON |
| Packaging | AppImage + `.deb` (Linux), NSIS + portable exe (Windows) |

### R. On-disk layout

```
<user-chosen-root>/Calcite/<ProjectName>/
  project.json          # manifest
  sheets/<sheetId>.json # one per sheet: nodes, edges, viewport
  assets/               # optional; localized attachments only
  history/<promptId>.json
```

App config: `~/.config/calcite/config.json` (Linux), `%APPDATA%\calcite\config.json` (Windows). Default project root: `~/Documents/Calcite/`.

### R. Schemas (all files carry `"schemaVersion": 1`; migrations run on load)

`project.json`:
```json
{ "schemaVersion": 1, "projectId": "uuid", "name": "string", "createdAt": "ISO", "updatedAt": "ISO",
  "sheets": [{ "sheetId": "uuid", "name": "string", "order": 0 }] }
```

Sheet file: `{ schemaVersion, sheetId, projectId, name, viewport: {x,y,zoom}, nodes: [Node], edges: [Edge] }`

`Node`:
```json
{
  "id": "uuid",
  "type": "logic | note | todo | media | group",
  "shape": "rect | diamond | circle | rounded",
  "color": removed — node tint derives from status (theme-aware),
  "title": "string",
  "content": "string (plain text v1; markdown render v1.5)",
  "todoDone": [0, 2] (todo nodes: indices of checked content paragraphs; mark-done checks all, reset clears),
  "status": "draft | ready | prompted | done | rework",
  "statusHash": "sha256(content) at the moment status became prompted/done, else null",
  "priority": 2,
  "changeRequests": ["string"],
  "attachments": [Attachment],
  "nodeLinks": [{ "type": "node-ref", "sheetId": "uuid", "nodeId": "uuid", "title": "cached" }],
  "position": { "x": 0, "y": 0 },
  "size": { "w": 220, "h": 120 },
  "createdAt": "ISO", "updatedAt": "ISO"
}
```

`Edge`: `{ id, source, target, edgeType: "depends-on | blocks | references | implements", path: "straight | curved | step", style: "solid | dashed", label }` — defaults `depends-on`, `curved`, `solid`. Edges are first-class stored objects. Cross-sheet edges do not exist (node links only).

`Attachment`:
```json
{ "id": "uuid", "kind": "image | gif | url | textfile | otherfile",
  "source": "path | url | asset",
  "path": "/abs (source=path)", "url": "https (source=url)",
  "assetFile": "a3f9-name.gif (relative to assets/)", "originPath": "...", "originUrl": "...",
  "state": "linked-path | linked-url | asset | broken", "width": null, "height": null }
```

`history/<promptId>.json`:
```json
{ "promptId": "uuid", "projectId": "uuid", "sheetId": "uuid", "createdAt": "ISO",
  "comment": "string", "targetNodeIds": [], "contextNodeIds": [], "excludedNodeIds": [],
  "nodeSnapshots": { "nodeId": { "title": "...", "contentHash": "..." } },
  "promptText": "exact compiled text", "presetId": null }
```

### R. Status rules (authoritative)

| From | To | Trigger |
|---|---|---|
| — | draft | node created |
| draft | ready | user |
| ready (or draft) | prompted | **automatic** on prompt generation where node ∈ targetNodeIds |
| prompted | done | user only (multi-select bulk, history chip, context menu, `Ctrl+D`) |
| done | rework | user found bugs; adds `changeRequests` |
| rework | done | user verified fix; change requests cleared or kept |
| any | draft | user "Reset status" |

**`stale` is never stored.** Derived at load/compile: `statusHash != null && sha256(content) != statusHash`. UI shows a stale badge ("changed since Prompt #P"). Compiler treats derived-stale `done` nodes as scope-eligible and warns.

### R. Prompt compiler spec

Pure TS function, fully unit-testable:
`compilePrompt(selection, sheet, project, config, template) -> { promptText, targets, contexts, excluded, warnings[] }`

1. **Targets** = explicitly selected nodes, minus user-excluded in review dialog, minus `done` (hash-fresh) nodes — those auto-demote to context unless user overrides to Implement.
2. **Context** = transitively walk upstream edges (`depends-on`, `blocks`) from targets, dedupe (diamonds); plus direct downstream dependents (marked as acceptance criteria); plus cross-sheet `nodeLinks` found in target contents (context only, tagged with sheet name); plus manually added.
3. `done` with fresh hash or covered by prior prompt with unchanged hash → context + duplicate-coverage warning.
4. Derived-stale → scope-eligible + warning "changed since Prompt #P".
5. Cycles → do not fail; emit "Cycles / ambiguities" section.
6. No silent truncation. Estimated tokens > 15000 → warning suggesting selection split; still output full text.

### R. Default prompt template (constant in code; overridable in Settings; "Reset to default")

```md
# Task

## User intent
{user comment, or "No comment provided."}

## Implement now
- [{id short}|{type}|{status}] "{title}"
  - Content: {content, or "(empty)"}
  - Change requests: {bullets — rework nodes only}
  - Attachments: {names, or none}

## Existing context (already implemented — do not reimplement)
- [{id short}|{type}|{status}{| from sheet X}] "{title}"
  - Content: {content, or "(empty)"}

## Relationships
- {src short} -> {tgt short} ({edgeType}){": " + label}

## Suggested order
{only if any node has priority: numbered list by priority}

## Relevant assets
{attachment names + paths/urls per node}

## Constraints
- Treat "Existing context" as already implemented unless user intent says otherwise.
- Only implement "Implement now" nodes.
- If context is insufficient, list assumptions before proposing changes.
- If existing components appear broken, report discrepancies; do not silently rebuild them.
```

Short-ID format: first 4 chars of the node UUID, prefixed `N` (e.g., `Na3f9`).

### R. Platform notes — WebKitGTK (Linux) vs WebView2 (Windows) divergence log (§10)

Recorded during Steps 0–7; Windows entries verified via the CI matrix (Step 7).

| # | Area | Linux (WebKitGTK) | Windows (WebView2) | Resolution |
|---|------|-------------------|--------------------|------------|
| 1 | Modifier+click tracking | RF key-tracking misses held-modifier clicks; ctrl/meta+click multi-select done in capture-phase mousedown (CanvasView) | WebView2 is Chromium-based; same capture-phase path works unchanged | shared capture-phase implementation |
| 2 | Opening external files | `xdg-open` exits non-zero/blocks for types without a mime handler; opener plugin trusts its exit → `gio open` first, detached `xdg-open` fallback | opener plugin (`explorer`/`start`) opens any registered extension reliably | `open_path_external` cfg-split (`commands.rs`) |
| 3 | Keychain | secret-service via keyring `sync-secret-service` (needs a running secret service, e.g. gnome-keyring) | keyring `windows-native` (Credential Manager) | single keyring crate, per-OS features |
| 4 | Distribution | AppImage + .deb; AppImage needs FUSE2 at runtime; deb depends auto-computed (webkit2gtk-4.1) | NSIS installer + zipped portable exe (raw binary, WebView2 auto-installs) | CI matrix + PKGBUILDs |
| 5 | Font/UI metrics | WebKitGTK renders slightly wider text; node minimums sized for the wider case | WebView2 slightly tighter; same layout holds | no action; minimums cover both |
| 6 | Building under makepkg (Arch) | makepkg.conf enables LTO by default → ring's C/asm compiles broken → undefined `ring_core_*` at link (also needs perl) | n/a | `options=('!lto')` + `perl` in makedepends (`packaging/arch/calcite-git`) |

### R. Backend (Tauri) command list

All return `Result<T, AppError>`: `create_project(rootPath, name)`, `open_project(path)`, `list_recent_projects()`, `save_sheet(sheetId, json)`, `load_sheet(sheetId)`, `save_project_manifest(json)`, `localize_attachment(projectPath, attachment)`, `download_attachment(projectPath, attachment)` (reqwest fetch in Rust — no CORS — infer ext from content-type), `read_text_file_preview(path)`, `read_asset(projectPath, assetFile)`, `store_secret(presetId, key)` / `get_secret(presetId)`, `reveal_in_file_manager(path)` (`xdg-open` / `explorer /select,`).

### R. Key UI behaviors

### R. Keyboard map (authoritative; Step 8)

| Key | Context | Action |
|-----|---------|--------|
| `1` / `2` / `3` / `4` | canvas focus | Switch tool: Cursor / Hand / Node / Arrow |
| `F` | canvas focus | Fit / reset view (origin, zoom 1) |
| `Esc` | anywhere | Close popover/context menu; clears selection if none open |
| `Delete` / `Backspace` | selection | Delete selected nodes/edges (React Flow) |
| `Ctrl`+click | canvas | Add to / remove from multi-selection (capture-phase, webview-safe) |
| `Ctrl`+`V` | canvas (not typing) | Paste: image clipboard → media node at viewport center |
| `Ctrl`+`Enter` | canvas selection | Open the review dialog |
| `Ctrl`+`D` | node selection | Mark selected nodes done |
| `Ctrl`+`Z` / `Ctrl`+`Shift`+`Z` / `Ctrl`+`Y` | canvas | Undo / redo (per-sheet snapshot stacks) |
| `Enter` | inline edit | Commit; `Esc` cancels |

Typing in an input/textarea/contenteditable never triggers canvas keys.

### R. Hardening notes (Step 8)

- **Atomic writes**: every project/config/history/asset write goes through `fsutil::atomic_write[_bytes]` — write to `<file>.tmp` sibling, `sync_all`, single `rename` (Windows: `MoveFileEx(REPLACE_EXISTING)`). A `kill -9` mid-save leaves either the old or the new file, never a partial one; stale `.tmp` files are inert. Verified by unit tests (`failed_tmp_write_leaves_original_intact`, `success_replaces_and_leaves_no_tmp`).
- **Corrupt files** surface in the error bar with an **Open folder** affordance (reveal in file manager) so the user can inspect/repair: corrupt `project.json`, corrupt sheet file, corrupt history entries (skipped and reported with filenames).
- **Moved projects**: a recent project whose folder no longer exists shows a dashed "moved or deleted" card with a **Relink…** directory picker; relinking points the recent entry at the new path and opens it.

- **Left icon rail** (always visible, vector icons + tooltips): Work (pencil), Projects (file), Prompt History (book), Settings (gear). Work shows the canvas; the other three **replace the work area** with full-area panels (not sidebar-embedded).
- **Top toolbar** (below the sheet tabs, Work view only, Office-like tool model, icon buttons):
  - Tools (icons): **Cursor** (select/move, default) | **Hand** (pan) | **Node** | **Arrow**; disabled placeholder slots for Freehand and Shapes (deferred per §8).
  - **Shape dropdown (node tool) and Path dropdown (arrow tool) open as popovers under their tool button.** Type (node) / Edge + line-style (arrow) dropdowns show ONLY while that tool is active.
  - Node tool options: node type dropdown, shape popover (rect/diamond/circle/rounded). No fill colour — node tint derives from status.
  - Arrow tool options: edge type dropdown, path popover (curved/straight/step), solid/dashed line-style toggle (dashed = "tentative/weak" convention).
- **Toolbar modes & mouse interaction rules (authoritative):**
  - **Global:** left-click NEVER pans the canvas unless in Hand mode. Middle-click drag pans in any mode.
  - **Cursor mode:** LMB drag on empty space draws a marquee selection box; LMB drag on a node moves it together with all other selected nodes.
  - **Hand mode:** LMB drag pans across the canvas.
  - **Node mode:** LMB drag on empty canvas renders a live resizing preview of the new node; releasing LMB creates the node at that size (a plain click creates the default size — this is also the quick-create).
  - **Arrow mode:** LMB press on a source node and drag renders a live preview arrow; releasing on the target node finalizes the connection with the current type/path defaults; releasing elsewhere cancels.
- **Canvas controls** (+ / − / fit-view) are positioned top-right.
- Sheet tabs: one per sheet; switching swaps React Flow data; sheets stay in memory. Double-click pane zoom is disabled (double-click is node placement).
- **Editing (Step 2, revised):** NO side inspector for nodes — all node editing is inline. Double-click a node (Cursor mode): on the title/body turns it into an input/textarea; Escape or outside click commits; Enter in title moves to body; Enter in body finishes; Ctrl+Enter inserts a newline (multiline). Creating a node auto-focuses + selects the Title. While editing, mouse/keyboard events are isolated from the canvas (nodrag/nowheel + stopPropagation). A gear button appears to the right of the hovered node (Cursor mode) → settings popover with the node's non-text fields only (type, shape, status, priority — title/content live inline, fill removed) and icon actions at the bottom: ✓ mark done, duplicate (two sheets), delete (bin). The side panel remains ONLY for edges (type, path, style, delete — label editing removed in v1). Single-click selects; text editing never starts from single click.
- **Edge toggle (Step 2):** drawing a connection between two already-connected nodes (same direction) cancels/removes that edge instead of duplicating.
- **Node resizing (Step 2):** in Cursor mode, the grab zone is a **band hugging the node's outline** — an octagon adapted to each shape (rect: edges with cut corners; circle: octagon around the ellipse; diamond: octagon along its edges). The outline is divided into eight 45° sectors → E/W/S/N resize one side (W/N also move the node, opposite edge anchored); diagonals resize two sides (circle/diamond scale proportionally, anchored at the opposite point). Direction cursors (↔ ↕ ⤡ ⤢) appear when hovering the band. No visible grip dots — the outline itself is the affordance. Because RF's pane sits above nodes, detection is geometric (hit-tested against node rects).
- **Selection (app-owned, not RF's selectionOnDrag):** in Cursor mode, LMB drag on empty canvas draws the app's own marquee; a node is selected iff its DOM rect intersects the marquee (partial overlap counts, live during the drag). Bare click on empty canvas clears the selection. Selection is component state stamped onto rendered nodes (`selected`), never persisted. RF's `selectionOnDrag` stays off.
- Prompt flow: select nodes → toolbar button / `Ctrl+Enter` → **review dialog** (three groups: Implement / Context only / Exclude, per-node override dropdown + comment field) → Generate → prompt view → Copy. On generate: targets → `prompted`, history file written.
- History panel: entries with comment/date/node count; click → open sheet, center, highlight; missing → "N of M nodes missing" banner, prompt still viewable; "Mark targets done" chip per entry.
- Mark done must be trivially cheap: multi-select context menu, bulk from history, `Ctrl+D`.
- Stale badge with hover explanation. Attachments: drag-drop creates media node; state chip + "Copy into project" in inspector; broken state visible. Insert node onto an edge → splits edge. Cross-sheet `[[Node title]]` text links render as chips, click navigates+highlights, missing → `[[missing: title]]` (v1.5).

---

- **RF v13 architecture notes (learned the hard way — do not regress):**
  - The pane (`.react-flow__pane`) is the **ancestor** of the viewport, so node CONTENT does receive pointer events (inline inputs in nodes work). But pane-level gestures still need **geometric** hit-testing (iterate `.react-flow__node` rects against the cursor) — it is immune to RF's transient `visibility: hidden` phases, unlike target-based hit-testing.
  - Custom gestures (node/arrow tools) use a native **capture-phase** mousedown listener on the canvas wrapper. Double-click is detected there too (two presses < 400 ms, < 4 px) because the DOM `dblclick` event is unreliable: selecting a node makes RF briefly set `visibility: hidden` on it (re-measure), and the dblclick's second press then lands on the pane instead of the node.
  - RF mounts brand-new nodes hidden until measured; **`focus()` on a hidden element is a silent no-op** → auto-focus effects must retry per frame until `document.activeElement === el`.
  - Recreated RF node objects re-enter the hidden-until-measured phase. When the store rebuilds a node (edit/status/selection), carry `measured` + `width`/`height` forward from the previous object or RF's `getNodes()` so the node never blinks.
  - **Coordinate spaces:** the app-owned marquee stores canvas-relative coords (pointer minus canvas rect); node `.getBoundingClientRect()` are viewport coords — subtract the canvas rect before intersecting, or edge marquees mis-select.
  - RF's drag machinery (d3-drag) calls `stopImmediatePropagation` on node mousedowns → events starting on a node never reach window bubble listeners; outside-click dismissers must use **capture-phase** window listeners.
  - **Never rebuild sheet state for dimension/select node changes** — RF re-measures fresh node objects and re-emits, an infinite loop that starves the debounced save (its timer keeps resetting). Only `position` and `remove` changes reach the store; `select` mirrors into the store's `selectedNodeIds`; `dimensions` is ignored.
  - `crypto.randomUUID()` requires a secure context; WebKitGTK dev (plain http) may not provide one → `uuid()` helper with Math.random fallback in types.ts. Same for `crypto.subtle` → sync SHA-256 in `src/hash.ts`.
  - WebKitGTK paint-trail artifacts (fragments of the selection ring left behind while dragging): promote nodes to their own compositing layer with `will-change: transform` on `.react-flow__node`.
- **Headless UI test:** `node scripts/ui-test.mjs` (playwright-core + system Chromium, Tauri IPC mocked via `window.__TAURI_INTERNALS__`) covers: project creation flow, bare-click node creation, drag-to-size, arrow drag connect, marquee select, LMB-no-pan, MMB-pan. Run it after every canvas gesture change.

## Step prompts (execute in order)

### Step 0 — Repository and scaffold
Prompt: Create `~/Work/calcite/`. Scaffold Tauri 2 + React + TypeScript + Vite + `@xyflow/react` + Zustand. Add `.gitignore` (node_modules, dist, target, `*.local`). Copy this plan to `docs/PLAN.md`. Then: `git init -b main`, initial commit `chore: scaffold calcite (tauri + react + react flow)`, then `gh repo create calcite --public --source=. --push`. Verify the app window opens on Linux with an empty React Flow canvas.
Acceptance: app runs; repo exists on GitHub (public); plan committed at `docs/PLAN.md`.

### Step 1 — Projects, sheets, persistence (M1)
Prompt: Implement project CRUD (`create_project`, `open_project`, `list_recent_projects`) writing the R on-disk layout with atomic writes and `schemaVersion`. Sidebar (collapsible: Projects / Prompt History / Settings). Sheet tabs; switching swaps React Flow data; viewport persisted per sheet. Theme: dark / light / system toggle, persisted to app config. Config read/write via one chosen pattern (document it in PLAN.md §R).
Acceptance: create project → create/rename/reorder sheets → place+move nodes → restart app → everything restored; theme persists.
Commit: `feat: projects, sheets, persistence, theme`.

### Step 2 — Node types, inspector, statuses, undo (M2)
Prompt: Node components per R (`logic`, `note`, `todo`, `media`, `group`; shapes rect/diamond/circle/rounded). Right inspector panel: title, content, status, priority, shape, type (double-click on node focuses the inspector — see Editing rule in §R). Status model exactly per R table incl. derived-stale computation and `statusHash` on done. `Ctrl+D` mark-done on multi-select; context menu (status set, reset, duplicate → new UUID, delete). Priority badge on node. Undo/redo per sheet, snapshot-based (previous SheetFile pushed per mutation, coalesced within 400 ms so a drag is one step), depth cap 500, in-memory per session; sync SHA-256 in `src/hash.ts` (`crypto.subtle` is secure-context-gated).
Acceptance: all status transitions work; stale badge appears after editing a done node and disappears after re-marking done; undo/redo covers create/move/edit/status/delete; commits green.
Commit: `feat: node types, inspector, status model, undo/redo`.

### Step 3 — Deterministic prompt compiler + review dialog (M3)
Prompt: Implement `compilePrompt` per R spec as a pure TS module with unit tests covering: target demotion of fresh `done`, diamond dedupe, stale warning, cycle section, cross-sheet links as context, 15000-token warning, rework change-request rendering, template override from config, short-ID format. Build the review dialog (Implement / Context only / Exclude + comment field) and prompt view with Copy. On generate: write `history/<promptId>.json`, flip targets to `prompted` with hash snapshot, save sheet.
Acceptance: all compiler tests pass; generated prompt matches R template; history file correct; target statuses flip automatically.
Commit: `feat: deterministic prompt compiler, review dialog, history write` + `test: compiler coverage`.

### Step 4 — Prompt history panel (M4)
Prompt: History panel listing entries (comment, date, node count, project/sheet). Click-through: open project/sheet, center viewport, highlight target nodes (distinct visual for context nodes). Missing nodes/sheets → "N of M nodes missing" banner; prompt always viewable and re-copyable. "Mark targets done" chip: bulk-flip non-done targets (with hash snapshot) in one click. Duplicate-coverage warning when generating a prompt containing nodes targeted by a prior prompt with unchanged hash.
Acceptance: full round-trip (generate → close → reopen via history → highlight → mark done) works; broken references degrade gracefully.
Commit: `feat: prompt history panel, click-through, bulk done`.

### Step 5 — Attachments and media (M5)
Prompt: Attachment schema and states per R. Drag-drop and file picker create media nodes; images/GIFs render inline, resizable; `.txt`/`.md` render read-only inline (via `read_text_file_preview`); URLs fetched for display; other files shown as file chips with open-externally. Rust commands `localize_attachment` (fs copy) and `download_attachment` (reqwest, content-type extension, keep `originUrl`). Every attachment: state chip + "Copy into project" button. Read failures → `broken` state with relink affordance. `reveal_in_file_manager` for asset files.
Acceptance: local image, GIF, URL, and .md each display, resize, localize, and survive project-folder moves once localized; broken state appears when origin is removed.
Commit: `feat: attachments, localize/download, media nodes`.

### Step 6 — Settings, LLM presets, keyring (M6)
Prompt: Settings page: theme, LLM preset CRUD (name, baseUrl, model, key), active preset select, prompt template editor with live placeholder list + "Reset to default". Keys via `keyring` crate (`store_secret`/`get_secret`); never in JSON; unavailable keychain → explicit error, no plaintext fallback. Presets are inert in v1 (no LLM calls anywhere) — reserve the seam documented in PLAN.md §5.
Acceptance: preset survives restart, key retrievable only via keychain, template override + reset reflected in Step 3 compiler output.
Commit: `feat: settings, llm presets, keyring secret storage`.

### Step 7 — Packaging and CI (M7)
Prompt: Tauri bundle config: AppImage + `.deb` (Linux), NSIS + portable exe (Windows). **Arch Linux is a first-class distribution target**: provide a PKGBUILD for the AUR (`calcite-bin` built from the AppImage, plus a git PKGBUILD); the AppImage itself is the distro-agnostic Linux artifact. GitHub Actions matrix (`ubuntu-latest`, `windows-latest`) building both targets on push to main, artifacts uploaded; optional `arch:latest` container job producing a pacman package (non-blocking). Fix any WebKitGTK vs WebView2 divergences found (record each in PLAN.md §10).
Acceptance: green CI run produces Linux (AppImage + .deb), Windows (NSIS + portable), and a working PKGBUILD; all install and launch on their targets.
Commit: `build: packaging and CI matrix` (+ fixes as `fix:`).

### Step 8 — Hardening (M8)
Prompt: Atomic-write recovery (tmp+rename verified on both OSes), corrupt-file error surface with "open folder" affordance, missing-project "moved" state with relink, empty states for every panel, full keyboard map (documented in PLAN.md), token-estimate warning surfaced in review dialog. Sweep for TODO/stub leftovers.
Acceptance: kill -9 during save never corrupts a project file; every documented acceptance criterion across steps 0-8 passes on Linux and Windows.
Commit: `fix: hardening, recovery, empty states`.

### v1.5 / v2 step packs (write when v1 ships)
Cross-sheet `[[node-links]]` (data model already in R), markdown node rendering, edge-insert UX polish, search, groups/frames, asset dedupe by hash. v2: "Compress with LLM" button using presets, re-download from `originUrl`, completion-report paste-back suggestion, per-project presets.

---

## Deferred indefinitely
Freehand drawing, video/PDF embeds, multi-window, auto-update, collaboration, Flatpak (keyring/file-access trade-offs — revisit if requested).
