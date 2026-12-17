---
name: bluer-screen-design
description: Use this skill to generate well-branded interfaces and assets for Bluer Screen (an AI-native screen-recording studio & video editor, a fork of OpenScreen), either for production or throwaway prototypes/mocks/etc. Contains essential design guidelines, colors, type, fonts, assets, and UI kit components for prototyping.
user-invocable: true
---

Read the readme.md file within this skill, and explore the other available files.
In this repository, also read `.agents/rules/design.md` and the root `AGENTS.md`; the runtime token
source of truth is `src/styles/design-tokens.css`, and `design/tokens/v4.css` re-exports its body for
standalone design artifacts.
If creating visual artifacts (slides, mocks, throwaway prototypes, etc), copy assets out and create static HTML files for the user to view. If working on production code, you can copy assets and read the rules here to become an expert in designing with this brand.
If the user invokes this skill without any other guidance, ask them what they want to build or design, ask some questions, and act as an expert designer who outputs HTML artifacts _or_ production code, depending on the need.

Quick orientation:
- `styles.css` is the single CSS entry point for standalone artifacts — link it and use the CSS custom properties (never hard-code hex). Dark is the default; add `data-theme="light"` on a wrapper for the light palette. In production code, tokens come from `src/styles/design-tokens.css`.
- Type: Geist (UI) + Geist Mono (numbers/technical). Base 13px.
- One brand hue: emerald `--accent`. Ration it. Timeline lanes add amber/orange/red semantic accents.
- Components live in `components/` (forms, display, editor); full-screen recreations in `ui_kits/editor/`. Icons are Lucide.
- No emoji, no gradients-as-decoration, no photographic backgrounds. Dense pro-tool density, glassy floating panels, hairline borders.
- Editor controls (full rules: "EDITOR CONTROLS" in readme.md): a fixed choice is a one-click `ChoiceRow`, not a select; named levels instead of meaningless numbers; settings are free rows under sentence-case section labels, never cards; no hint text, and an option that does nothing is hidden, not disabled.
- Timeline is restrained dark: a near-black canvas with one fixed row per track type (always visible, even when empty), neutral clip cards carrying a video filmstrip and audio waveform, tinted dark lane chips (zoom blue, annotation amber, speed orange, trim red); playhead violet; no seek bar.
