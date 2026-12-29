# Bluer Screen

Bluer Screen is a screen recorder and video editor, free for personal and noncommercial use:
capture screen, camera and audio, then polish the result in an editor with auto-zoom, backgrounds,
captions, local AI editing and GPU-rendered MP4/GIF export.

It is an independently maintained fork of [OpenScreen](https://github.com/getopenscreen/openscreen).
Upstream is consulted selectively for important fixes rather than merged on a schedule. Original
copyright notices and third-party licenses are preserved — see [`NOTICE.md`](NOTICE.md),
[`LICENSE`](LICENSE), [`LICENSE-OPENSCREEN`](LICENSE-OPENSCREEN) and
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).

> **Brand migration status:** the app identity, package metadata and user-facing UI name are now
> Bluer Screen. App/tray icons and brand marks now use Bluer Screen's own capture-frame mark; some
> visual assets (screenshots, installer artwork), the documentation/marketing sites under
> `website/` and `site/`, release signing/store identities, and technical compatibility names
> (`.openscreen` project extension, `OPENSCREEN_*` env vars, `openscreen` CLI) are intentionally
> not renamed yet. See [`NOTICE.md`](NOTICE.md) for the exact boundary.

## Development

Requires Node 22.22.1 and npm 10.9.4 (see `package.json#engines`). Use npm, not bun/pnpm/yarn.

```bash
npm install
npm run dev          # Vite + Electron dev window
npm run test         # unit tests (Vitest)
npm run test:plugin  # plugin capture tests (node:test)
npm run lint         # Biome lint + format check
npm run i18n:check   # validate all 18 locale folders
npm run docs:check   # validate technical documentation
```

Both typechecks are part of CI: `npx tsc --noEmit` and
`npx tsc -p tsconfig.test.json --noEmit`. Packaging (`npm run build`, `build:mac`, `build:win`,
`build:linux`) uses electron-builder; the `electron/native/bin/` helpers are platform-built and
not rebuilt by `npm run dev` — see `AGENTS.md` and
[`technical-documentation/engineering/build-and-packaging.md`](technical-documentation/engineering/build-and-packaging.md).

## Where things live

- `src/`, `electron/`, `crates/` — app, desktop integration and Rust compositor
- `plugin/` — AI client plugin skills/scripts and their tests
- `technical-documentation/` — architecture, engineering and testing reference (start at its README)
- `docs/` — design drafts and local notes (see [`docs/README.md`](docs/README.md))
- `.agents/` — local AI workflow rules, skills, handoff and root-directory map (see
  [`.agents/README.md`](.agents/README.md))
- `AGENTS.md` — contributor and coding-agent guide (commands, conventions, testing)
- `website/` and `site/` — documentation and marketing sites; still carry the OpenScreen brand and
  are not part of the current app-identity rename

## License

Bluer Screen is free for personal and other noncommercial use under the
[PolyForm Noncommercial License 1.0.0](LICENSE). Commercial use requires a separate written
commercial license from the copyright holder. Bluer Screen is a derivative work of OpenScreen;
upstream code remains available under the MIT License in
[`LICENSE-OPENSCREEN`](LICENSE-OPENSCREEN), and attribution and fork-maintenance notes are in
[`NOTICE.md`](NOTICE.md). Third-party components and assets keep their own licenses in
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
