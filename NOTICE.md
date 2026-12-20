# NOTICE — Attribution and fork-maintenance notes

Bluer Screen is a modified, independently maintained distribution of **OpenScreen**.

- Upstream project: OpenScreen — <https://github.com/getopenscreen/openscreen>
- Upstream license: MIT (see [`LICENSE`](LICENSE))
- Original copyright notices retained in `LICENSE`:
  - `Copyright (c) 2025 Siddharth Vaddem`
  - `Copyright (c) 2025-2026 OpenScreen contributors`
- Modifications copyright:
  - `Copyright (c) 2026 Bluer Screen contributors`

## What the MIT license requires and what we do

The MIT license permits use, modification, redistribution and commercial use, provided that the
original copyright notice and permission notice are included in all copies or substantial portions
of the software. We therefore:

1. Keep `LICENSE` with all original copyright lines intact, adding only our own line.
2. Ship `LICENSE`, this `NOTICE.md`, and `THIRD-PARTY-NOTICES.md` with distributions.
3. Keep third-party asset/component licenses and attribution intact; regenerate the third-party
   notice bundle with `scripts/generate-third-party-licenses.mjs` whenever dependencies change.
4. Do not use the upstream `OpenScreen` / `getopenscreen` names or logos to imply endorsement or
   to present this fork as the upstream project. The product name for this fork is **Bluer Screen**.

The MIT license does not grant trademark rights. The old brand name may still appear in
historical comments, upstream documentation, compatibility identifiers, and third-party URLs; it
does not mean this fork is maintained or endorsed by the OpenScreen project.

## Brand migration boundary

Renamed in this fork:

- `package.json` name/description/author/repository, Electron `productName`, `appId`, artifact
  executable prefix, Linux AppStream/Flatpak identifiers, Windows AppX identity placeholder,
  user-facing UI strings and all 18 locale brand strings, About/update/star-prompt repository
  links, README and local docs.

Intentionally preserved for compatibility (must be migrated with code + data migration, not by a
blind find/replace):

- `.openscreen` project/extension file formats, `openscreen_*` storage keys, `OPENSCREEN_*`
  environment variables, the `openscreen` CLI/command name, MCP server/tool names, IPC pipe/socket
  names, and the Electron `userData` directory (`Openscreen`) of existing installs.
- Third-party model download URLs (`getopenscreen/openscreen` release assets) until models are
  hosted under Bluer Screen's own release channel.

Not yet migrated (needs new brand assets/accounts before replacing):

- Installer artwork and screenshots (`docs/assets/`); app icons, tray icons and logos were migrated
  to Bluer Screen's own capture-frame + play mark (`icons/bluer-screen-icon.svg`).
- `website/` (Docusaurus) and `site/` (marketing site) content, domains and deployment settings.
- Release signing identities, Windows Store publisher/identity (AppX publisher is a placeholder
  until a real Partner Center identity exists), auto-update feed ownership verification, and
  distributable channels (Homebrew/AUR/winget/Microsoft Store).
- Upstream-named documentation under `CONTRIBUTING.md`, `SECURITY.md`, `ROADMAP.md`,
  `CODE_OF_CONDUCT.md` and parts of `technical-documentation/`.

## Upstream maintenance policy

Upstream is not merged on a routine schedule. Maintainers may review and selectively port
important security or stability fixes when needed, recording the upstream commit/PR in the change
description while keeping local divergence intentional.
