# Calcite

A Linux + Windows desktop canvas app for spatial thinking with logic nodes, notes, todos, and media — whose core feature is compiling node selections into clean, structured, AI-agent-ready prompts.

Built with Tauri 2, React, TypeScript, and React Flow.

**The authoritative spec and build plan lives in [`docs/PLAN.md`](docs/PLAN.md).** All development follows its step prompts; each step ends in a conventional commit. If code and the plan disagree, fix one of them — do not improvise.

## Development

```sh
npm install
npm run tauri dev
```

## Status

- [x] Step 0 — repository and scaffold
- [ ] Step 1 — projects, sheets, persistence
- [ ] Step 2 — node types, inspector, statuses, undo
- [ ] Step 3 — deterministic prompt compiler + review dialog
- [ ] Step 4 — prompt history panel
- [ ] Step 5 — attachments and media
- [ ] Step 6 — settings, LLM presets, keyring
- [ ] Step 7 — packaging and CI
- [ ] Step 8 — hardening
