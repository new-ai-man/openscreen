// Importing a subtitle file (.srt / .vtt) back into the project as a transcript
// (Oil Studio parity). The inverse of `subtitleFile.ts`: where that one writes the
// captions out on the export clock, this reads an edited file back in and turns
// its cues into segments with no word timings — which the caption cues already
// handle (`originalWordStream` spreads a wordless segment's text across its span).
//
// Cue times are taken as ASSET/SOURCE seconds: a subtitle file dropped onto a clip
// starts at that clip's sourceStartSec. Pure text parsing, no IO.

import type { AxcutTranscript } from "../schema";
import type { SubtitleCue, SubtitleFileFormat } from "./subtitleFile";

export const SUBTITLE_PARSE_FORMATS = ["srt", "vtt", "ass", "ssa"] as const;
export type ParsedSubtitleFormat = (typeof SUBTITLE_PARSE_FORMATS)[number];
export type SubtitleImportFormat = SubtitleFileFormat | "ass" | "ssa" | "auto";

export interface ParsedSubtitleFile {
	format: ParsedSubtitleFormat;
	cues: SubtitleCue[];
	warnings: string[];
}

/** Parsed cues past this are dropped (with a warning): a guard against giant files. */
export const MAX_IMPORTED_SUBTITLE_CUES = 20_000;
export const SUBTITLE_IMPORT_CONTENT_MAX_CHARS = 500_000;

function parseTimestamp(raw: string): number | null {
	const match = raw.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})([.,])(\d{1,3})$/u);
	if (!match) return null;
	const hours = match[1] ? Number(match[1]) : 0;
	const minutes = Number(match[2]);
	const seconds = Number(match[3]);
	const ms = Number(match[5].padEnd(3, "0"));
	if (!Number.isFinite(hours) || minutes >= 60 || seconds >= 60) return null;
	return hours * 3600 + minutes * 60 + seconds + ms / 1000;
}

function parseTimingLine(line: string): { startSec: number; endSec: number } | null {
	const arrow = line.indexOf("-->");
	if (arrow < 0) return null;
	const left = parseTimestamp(line.slice(0, arrow));
	const rightToken =
		line
			.slice(arrow + 3)
			.trim()
			.split(/\s+/u)[0] ?? "";
	const right = parseTimestamp(rightToken);
	if (left === null || right === null) return null;
	return { startSec: left, endSec: right };
}

function decodeEntities(text: string): string {
	return text
		.replace(/&nbsp;/giu, " ")
		.replace(/&lt;/giu, "<")
		.replace(/&gt;/giu, ">")
		.replace(/&quot;/giu, '"')
		.replace(/&apos;|&#39;/giu, "'")
		.replace(/&#x([0-9a-f]+);/giu, (_m, hex: string) =>
			String.fromCodePoint(Number.parseInt(hex, 16)),
		)
		.replace(/&#(\d+);/gu, (_m, dec: string) => String.fromCodePoint(Number(dec)))
		.replace(/&amp;/giu, "&");
}

/** Strip markup such as <i>, <font …>, <v Speaker>, <c.color> and inline timestamps. */
function cleanCueText(rawLines: string[]): string {
	const text = rawLines
		.join("\n")
		.replace(/<[^>]*>/gu, "")
		.split("\n")
		.map((line) => line.trim())
		.join("\n")
		.replace(/\n{2,}/gu, "\n")
		.trim();
	return decodeEntities(text);
}

function detectFormat(text: string, hint: SubtitleImportFormat): ParsedSubtitleFormat {
	if (hint !== "auto") return hint;
	if (
		/^\uFEFF?\[Script Info\]/u.test(text) ||
		(/^\s*Dialogue:/mu.test(text) &&
			(/^\s*\[Events\]/mu.test(text) || /^\s*\[V4\+? Styles\]/mu.test(text)))
	) {
		return /^\s*\[V4 Styles\]/mu.test(text) ? "ssa" : "ass";
	}
	if (/^\uFEFF?WEBVTT\b/u.test(text) || (text.includes("-->") && /\d\.\d{3}\s+-->/u.test(text))) {
		return "vtt";
	}
	return "srt";
}

function pushWarning(warnings: string[], message: string): void {
	if (warnings.length < 10) warnings.push(message);
	else if (warnings.length === 10) warnings.push("Further warnings were suppressed.");
}

function parseSrt(text: string, warnings: string[]): SubtitleCue[] {
	const cues: SubtitleCue[] = [];
	for (const block of text.split(/\r?\n\s*\r?\n/u)) {
		if (cues.length >= MAX_IMPORTED_SUBTITLE_CUES) break;
		const lines = block.split(/\r?\n/u).map((line) => line.replace(/\r$/u, ""));
		if (lines.every((line) => line.trim().length === 0)) continue;
		let timingIndex = -1;
		let timing: { startSec: number; endSec: number } | null = null;
		for (let i = 0; i < lines.length; i++) {
			if (!lines[i].includes("-->")) continue;
			timingIndex = i;
			timing = parseTimingLine(lines[i]);
			break;
		}
		if (!timing || timingIndex < 0) {
			pushWarning(
				warnings,
				`Skipped a block without a valid timing line: "${lines[0]?.slice(0, 60) ?? ""}".`,
			);
			continue;
		}
		if (timing.endSec <= timing.startSec) {
			pushWarning(
				warnings,
				`Skipped a cue whose end is not after its start (${timing.startSec}s).`,
			);
			continue;
		}
		const cueText = cleanCueText(lines.slice(timingIndex + 1));
		if (!cueText) continue;
		cues.push({ startSec: timing.startSec, endSec: timing.endSec, text: cueText });
	}
	return cues;
}

function parseVtt(text: string, warnings: string[]): SubtitleCue[] {
	const cues: SubtitleCue[] = [];
	const blocks = text.split(/\r?\n\s*\r?\n/u);
	for (let b = 0; b < blocks.length; b++) {
		if (cues.length >= MAX_IMPORTED_SUBTITLE_CUES) break;
		const lines = blocks[b].split(/\r?\n/u).map((line) => line.replace(/\r$/u, ""));
		if (lines.every((line) => line.trim().length === 0)) continue;
		const first = lines[0].trim();
		if (b === 0 && /^WEBVTT\b/u.test(first)) continue;
		if (/^(NOTE|STYLE|REGION)\b/u.test(first)) continue;
		let timingIndex = -1;
		let timing: { startSec: number; endSec: number } | null = null;
		for (let i = 0; i < Math.min(lines.length, 2); i++) {
			if (!lines[i].includes("-->")) continue;
			timingIndex = i;
			timing = parseTimingLine(lines[i]);
			break;
		}
		if (!timing || timingIndex < 0) {
			pushWarning(
				warnings,
				`Skipped a VTT block without a valid cue timing: "${first.slice(0, 60)}".`,
			);
			continue;
		}
		if (timing.endSec <= timing.startSec) {
			pushWarning(
				warnings,
				`Skipped a cue whose end is not after its start (${timing.startSec}s).`,
			);
			continue;
		}
		const cueText = cleanCueText(lines.slice(timingIndex + 1));
		if (!cueText) continue;
		cues.push({ startSec: timing.startSec, endSec: timing.endSec, text: cueText });
	}
	return cues;
}

function parseAssTime(raw: string): number | null {
	const match = raw.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})$/u);
	if (!match) return null;
	const hours = Number(match[1]);
	const minutes = Number(match[2]);
	const seconds = Number(match[3]);
	const fraction = match[4];
	// ASS stores centiseconds; SSA and hand-written files sometimes carry milliseconds.
	const ms = Number(fraction.padEnd(3, "0").slice(0, 3));
	if (!Number.isFinite(hours) || minutes >= 60 || seconds >= 60) return null;
	return hours * 3600 + minutes * 60 + seconds + ms / 1000;
}

function cleanAssText(raw: string): string {
	return raw
		.replace(/\\[Nn]/gu, "\n")
		.replace(/\{[^}]*\}/gu, "")
		.split("\n")
		.map((line) => line.trim())
		.join("\n")
		.replace(/\n{2,}/gu, "\n")
		.trim();
}

const DEFAULT_ASS_FIELDS = [
	"layer",
	"start",
	"end",
	"style",
	"name",
	"marginl",
	"marginr",
	"marginv",
	"effect",
	"text",
];

function parseAss(text: string, format: ParsedSubtitleFormat, warnings: string[]): SubtitleCue[] {
	const cues: SubtitleCue[] = [];
	let section = "";
	let fields = DEFAULT_ASS_FIELDS;
	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim();
		if (!line || line.startsWith(";")) continue;
		if (line.startsWith("[") && line.endsWith("]")) {
			section = line.slice(1, -1).trim().toLowerCase();
			continue;
		}
		if (section !== "events") continue;
		if (/^format\s*:/iu.test(line)) {
			const parsed = line
				.slice(line.indexOf(":") + 1)
				.split(",")
				.map((field) => field.trim().toLowerCase());
			if (parsed.includes("start") && parsed.includes("end") && parsed.includes("text")) {
				fields = parsed;
			}
			continue;
		}
		if (/^comment\s*:/iu.test(line)) continue;
		if (!/^dialogue\s*:/iu.test(line)) continue;
		if (cues.length >= MAX_IMPORTED_SUBTITLE_CUES) break;
		const body = line.slice(line.indexOf(":") + 1);
		const parts = body.split(",");
		if (parts.length < fields.length) {
			pushWarning(warnings, `Skipped a ${format.toUpperCase()} dialogue line with too few fields.`);
			continue;
		}
		const byField = new Map<string, string>();
		const textIndex = fields.indexOf("text");
		fields.forEach((field, index) => {
			byField.set(field, index === textIndex ? parts.slice(index).join(",") : (parts[index] ?? ""));
		});
		const startSec = parseAssTime(byField.get("start") ?? "");
		const endSec = parseAssTime(byField.get("end") ?? "");
		if (startSec === null || endSec === null || endSec <= startSec) {
			pushWarning(warnings, `Skipped a ${format.toUpperCase()} cue with an invalid time range.`);
			continue;
		}
		const cueText = cleanAssText(byField.get("text") ?? "");
		if (!cueText) continue;
		cues.push({ startSec, endSec, text: cueText });
	}
	return cues;
}

/**
 * Parse an SRT, WebVTT, ASS or SSA string into cues. Invalid blocks are skipped
 * with a warning; cues are re-sorted by start time so an out-of-order file still
 * maps onto the timeline cleanly. `hint` forces a format when auto-detection is
 * not wanted.
 */
export function parseSubtitleFile(
	input: string,
	hint: SubtitleImportFormat = "auto",
): ParsedSubtitleFile {
	if (input.length > SUBTITLE_IMPORT_CONTENT_MAX_CHARS) {
		throw new Error(
			`Subtitle content is too large (${input.length} characters; limit ${SUBTITLE_IMPORT_CONTENT_MAX_CHARS}).`,
		);
	}
	const text = input.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n");
	const format = detectFormat(text, hint);
	const warnings: string[] = [];
	const parsed =
		format === "vtt"
			? parseVtt(text, warnings)
			: format === "ass" || format === "ssa"
				? parseAss(text, format, warnings)
				: parseSrt(text, warnings);
	if (parsed.length > MAX_IMPORTED_SUBTITLE_CUES) {
		pushWarning(warnings, `Only the first ${MAX_IMPORTED_SUBTITLE_CUES} cues were kept.`);
	}
	const cues = parsed
		.slice(0, MAX_IMPORTED_SUBTITLE_CUES)
		.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
	if (warnings.length === 0 && cues.length === 0) {
		warnings.push(`No cues were found in the ${format.toUpperCase()} content.`);
	}

	return { format, cues, warnings };
}

/**
 * Turn parsed cues into a transcript with segment timing and no word timing. The
 * returned transcript satisfies the schema's invariants (segment ids unique,
 * non-empty text, end ≥ start; empty cues are skipped, adjacent identical timings
 * keep both because the caption layer lays overlapping cues out itself).
 */
export function transcriptFromSubtitleCues(
	assetId: string,
	cues: readonly SubtitleCue[],
	language = "und",
): AxcutTranscript {
	const segments = cues
		.filter((cue) => cue.text.trim().length > 0 && cue.endSec > cue.startSec)
		.map((cue, index) => ({
			id: `sub_seg_${index + 1}`,
			kind: "speech" as const,
			startSec: cue.startSec,
			endSec: cue.endSec,
			text: cue.text.replace(/\r?\n/gu, "\n").trim(),
			wordIds: [],
		}));
	return {
		assetId,
		language: language.trim() || "und",
		segments,
		words: [],
	};
}
