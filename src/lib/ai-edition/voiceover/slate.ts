// Voiceover slate (title card + countdown) and hold timing. Pure data/HTML so
// both the recorder HUD and CLI-generated documents can share one source.

import { formatPreset } from "./formats";
import type { VoiceoverFormat } from "./schema";

export interface SlateContent {
	title: string;
	format: VoiceoverFormat;
	formatLabel: string;
	cue: string;
	holdSec: number;
	devTag?: string;
}

export function buildSlate(input: {
	title: string;
	format: VoiceoverFormat;
	cue?: string;
	holdSec?: number;
	devTag?: string;
}): SlateContent {
	const preset = formatPreset(input.format);
	return {
		title: input.title.trim() || "口播录制",
		format: input.format,
		formatLabel: preset.label,
		cue: input.cue?.trim() ?? "",
		holdSec: input.holdSec ?? preset.slateHoldSec,
		devTag: input.devTag,
	};
}

/** Fixed hold + 3-2-1 countdown; each cue is shown alone for one second. */
export function slateCues(
	slate: SlateContent,
	countdownFrom = 3,
): Array<{ label: string; atSec: number; durationSec: number }> {
	const cues: Array<{ label: string; atSec: number; durationSec: number }> = [];
	let atSec = 0;
	cues.push({ label: slate.title, atSec, durationSec: slate.holdSec });
	atSec += slate.holdSec;
	if (slate.cue) {
		cues.push({ label: slate.cue, atSec, durationSec: slate.holdSec });
		atSec += slate.holdSec;
	}
	for (let n = countdownFrom; n >= 1; n--) {
		cues.push({ label: String(n), atSec, durationSec: 1 });
		atSec += 1;
	}
	return cues;
}

export function slateTotalSec(slate: SlateContent, countdownFrom = 3): number {
	return slateCues(slate, countdownFrom).reduce((sum, cue) => sum + cue.durationSec, 0);
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/** Self-contained slate HTML for a hidden recorder window or review preview. */
export function renderSlateHtml(
	slate: SlateContent,
	options: { countdownFrom?: number } = {},
): string {
	const cues = slateCues(slate, options.countdownFrom ?? 3);
	const rows = cues
		.map(
			(cue) =>
				`<li data-at="${cue.atSec}" data-duration="${cue.durationSec}">${escapeHtml(cue.label)}</li>`,
		)
		.join("");
	const dev = slate.devTag ? `<div class="devtag">${escapeHtml(slate.devTag)}</div>` : "";
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(slate.title)}</title>
<style>
html,body{margin:0;height:100%;background:rgb(13 13 15);color:rgb(245 245 247);font-family:system-ui,-apple-system,"Segoe UI",sans-serif;}
main{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;}
h1{font-size:32px;margin:0;font-weight:650;}
.format{opacity:.65;font-size:15px;}
.cue{font-size:18px;opacity:.9;margin:8px 24px;text-align:center;}
.devtag{position:fixed;top:16px;left:16px;font-size:12px;letter-spacing:.12em;padding:4px 8px;border:1px solid rgba(255,255,255,.35);border-radius:4px;}
</style>
</head>
<body>
${dev}
<main>
<h1>${escapeHtml(slate.title)}</h1>
<div class="format">${escapeHtml(slate.formatLabel)} · ${escapeHtml(slate.format)}</div>
${slate.cue ? `<div class="cue">${escapeHtml(slate.cue)}</div>` : ""}
</main>
<ol hidden>${rows}</ol>
</body>
</html>`;
}
