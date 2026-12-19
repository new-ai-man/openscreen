import { fitTextInFrame } from "../../src/lib/ai-edition/annotations/placement";

import { trackGroupId } from "../../src/lib/ai-edition/document/audioTracks";
import { createId } from "../../src/lib/ai-edition/document/ids";
import { layoutRuns } from "../../src/lib/ai-edition/document/layout";
import { resolveAspectRatioValue } from "../../src/lib/ai-edition/document/outputFormat";
import { type RegionKind } from "../../src/lib/ai-edition/document/timeline";

import {
	type AxcutAnnotationRegion,
	type AxcutDocument,
	blurDataSchema,
	figureDataSchema,
} from "../../src/lib/ai-edition/schema";

import { getEditorSettings } from "../../src/lib/ai-edition/store/editorSettings";

import { hasAnyClipWithCamera } from "../../src/lib/ai-edition/timeline/camera";

import {
	anchorRegionsWithDerivedMs,
	coalesceRegionsForRuler,
} from "../../src/lib/ai-edition/timeline/timelineMap";

import { resolveTextFontFamily, type TextFontFamily } from "../../src/lib/textFonts";

import { measureTextInShippedFonts } from "./text-measure";
export interface AgentToolExecution {
	ok: boolean;
	/** JSON payload returned to the model as the tool result. */
	resultJson: string;
	/** Updated document — only set when the tool mutated it. */
	document?: AxcutDocument;
	/** One-line human summary for the chat panel (mutating tools only). */
	summary?: string;
}

export function formatSec(sec: number): string {
	if (!Number.isFinite(sec) || sec < 0) return "0:00.0";
	const m = Math.floor(sec / 60);
	const s = (sec % 60).toFixed(1);
	return `${m}:${s.padStart(4, "0")}`;
}

export function toMs(sec: number): number {
	return Math.max(0, Math.round(sec * 1000));
}

export type ModifierKind = Exclude<RegionKind, "trim">;

export function modifierIds(document: AxcutDocument, kind: ModifierKind): string[] {
	const legacy = (document.legacyEditor as Record<string, unknown>) ?? {};
	switch (kind) {
		case "zoom":
			return document.zoomRanges.map((region) => region.id);
		case "annotation":
			return document.annotations.map((region) => region.id);
		case "speed":
			return ((legacy.speedRegions as Array<{ id: string }> | undefined) ?? []).map(
				(region) => region.id,
			);
		case "cameraFullscreen":
			return ((legacy.cameraFullscreenRegions as Array<{ id: string }> | undefined) ?? []).map(
				(region) => region.id,
			);
		case "layout":
			return layoutRuns(document).flatMap((run) => run.ids);
		case "audio":
			// Fragments of one user-visible track share `trackId` and render as a single pill,
			// so the id that disappears is the group key once, not one per fragment.
			// `removeRegion` applies the same grouping by routing this kind through
			// `removeAudioTrack`.
			return [...new Set(document.audioTracks.map(trackGroupId))];
		case "shaderEffect":
			return (document.shaderEffectRanges ?? []).map((region) => region.id);
	}
}

// For the effect set* tools: keep the stored span unless the caller passes new
// edges, and normalise so start ≤ end. Input seconds are virtual-timeline time.
export function resolveSpanMs(
	existing: { startMs: number; endMs: number },
	startSec: number | undefined,
	endSec: number | undefined,
): { startMs: number; endMs: number } {
	if (startSec === undefined && endSec === undefined) {
		return { startMs: existing.startMs, endMs: existing.endMs };
	}
	const s = startSec ?? existing.startMs / 1000;
	const e = endSec ?? existing.endMs / 1000;
	return { startMs: toMs(Math.min(s, e)), endMs: toMs(Math.max(s, e)) };
}

/**
 * For the effect set* tools: the region another span of the same kind would have to cross.
 *
 * `replacePillSpan` follows the editor's drag rule: a region dragged into a neighbour stops
 * against it, part of the way back to where it started. That is right under a
 * mouse, which shows the stop as it happens. For a caller who named an exact span it put the
 * region somewhere it never asked for (asked 7.6 – 9.5 s, landed 1.5 – 3.3 s), so a set that
 * would be stopped is refused instead, naming what is in the way. The neighbours are the same
 * walls the drag rule sees: every other pill, look-alikes included (#1133), but not one the region
 * already overlaps.
 */
export function refuseIfBlocked<T extends { id: string; startMs: number; endMs: number }>(
	kind: string,
	regions: T[],
	id: string,
	span: { startMs: number; endMs: number },
): AgentToolExecution | null {
	const pills = coalesceRegionsForRuler(regions);
	const pill = pills.find((p) => p.ids.includes(id));
	if (!pill) return null;
	const start = span.startMs / 1000;
	const end = span.endMs / 1000;
	const wall = pills.find(
		(other) =>
			other !== pill &&
			(other.end <= pill.start || other.start >= pill.end) &&
			other.start < end &&
			other.end > start,
	);
	if (!wall) return null;
	return failure(
		`The ${kind} was NOT changed: ${formatSec(start)} – ${formatSec(end)} would run into ${kind} ` +
			`${wall.ids[0]} at ${formatSec(wall.start)} – ${formatSec(wall.end)}, and two ${kind}s ` +
			"cannot overlap. Move or shorten that one first, or pick a span clear of it.",
	);
}

export type AnnotationLook = {
	fontSize?: number;
	fontFamily?: TextFontFamily;
	color?: string;
	background?: string;
	bold?: boolean;
	animation?: NonNullable<AxcutAnnotationRegion["style"]["textAnimation"]>;
};

/** The look arguments, written onto a style the way the editor's inspector writes them. */
export function applyAnnotationLook(
	style: AxcutAnnotationRegion["style"],
	look: AnnotationLook,
): AxcutAnnotationRegion["style"] {
	const next = { ...style };
	if (look.fontSize !== undefined) next.fontSize = look.fontSize;
	if (look.fontFamily !== undefined) next.fontFamily = look.fontFamily;
	if (look.color !== undefined) next.color = look.color;
	if (look.bold !== undefined) next.fontWeight = look.bold ? "bold" : "normal";
	if (look.animation !== undefined) next.textAnimation = look.animation;
	if (look.background !== undefined) {
		if (look.background === "none") {
			// As the inspector's switch does: keep the colour, so turning it back on restores it.
			if (style.backgroundColor !== "transparent") next.lastBackgroundColor = style.backgroundColor;
			next.backgroundColor = "transparent";
		} else {
			next.backgroundColor = look.background;
		}
	}
	return next;
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One annotation as the agent reads it back, in the terms its writes take: the centre (x, y) and
 * size of its box, which box that is, and the look of its kind. A text reports the look arguments,
 * an arrow its figureData and a blur its blurData, the defaults filled in as the renderer fills
 * them. An image reports its box only: its content is a data URL, megabytes of nothing to read.
 */
export function annotationForAgent(a: AxcutAnnotationRegion): Record<string, unknown> {
	const geometry = {
		box: a.space === "frame" ? "frame" : "footage",
		x: round2(a.position.x + a.size.width / 2),
		y: round2(a.position.y + a.size.height / 2),
		width: round2(a.size.width),
		height: round2(a.size.height),
	};
	switch (a.type) {
		case "text":
			return {
				type: a.type,
				text: a.content || a.textContent || "",
				...geometry,
				fontSize: a.style.fontSize,
				fontFamily: resolveTextFontFamily(a.style.fontFamily),
				color: a.style.color,
				background: a.style.backgroundColor === "transparent" ? "none" : a.style.backgroundColor,
				bold: a.style.fontWeight === "bold",
				animation: a.style.textAnimation ?? "none",
			};
		case "figure":
			return {
				type: a.type,
				...geometry,
				figureData: figureDataSchema.unwrap().parse(a.figureData ?? {}),
			};
		case "blur":
			return {
				type: a.type,
				...geometry,
				blurData: blurDataSchema.unwrap().parse(a.blurData ?? {}),
			};
		default:
			return { type: a.type, ...geometry };
	}
}

/** The arguments that only mean something for one kind of annotation, refused on another. */
export function refuseShapeMismatch(
	type: AxcutAnnotationRegion["type"],
	data: {
		text?: string;
		width?: number;
		height?: number;
		figureData?: unknown;
		blurData?: { shape?: string };
	},
): AgentToolExecution | null {
	if (type === "text" && (data.width !== undefined || data.height !== undefined)) {
		return failure("A text box is sized to its words: change fontSize, not width or height.");
	}
	if (type !== "text" && data.text !== undefined) {
		return failure(`text is for a text annotation; this one is ${type}. Pass type "text" with it.`);
	}
	if (type !== "figure" && data.figureData !== undefined) {
		return failure(`figureData is an arrow's; this annotation is ${type}. Pass type "figure".`);
	}
	if (type !== "blur" && data.blurData !== undefined) {
		return failure(`blurData is a blur's; this annotation is ${type}. Pass type "blur".`);
	}
	// The editor no longer offers it either: its input was broken and it renders as its bounding
	// box, and a privacy mask that is half reliable is worse than none.
	if (data.blurData?.shape === "freehand") {
		return failure('A freehand blur is not offered: use shape "rectangle" or "oval".');
	}
	return null;
}

/** The fields of `parsed` the caller actually sent: the schema fills in defaults, and a patch
 *  must not reset what it never named. */
export function sentKeys<T extends object>(parsed: T | undefined, raw: unknown): Partial<T> {
	if (!parsed || !raw || typeof raw !== "object") return {};
	return Object.fromEntries(Object.entries(parsed).filter(([key]) => key in raw)) as Partial<T>;
}

/**
 * An arrow's, a blur's or an image's box and data: `size` centred on `center` and kept inside its
 * reference box, as the editor keeps one it moves; then the figureData or blurData the caller sent,
 * over what the annotation had or the schema's defaults.
 */
export function shapeAnnotation(
	region: AxcutAnnotationRegion,
	center: { x: number; y: number },
	size: { width: number; height: number },
	data: { figureData?: object; blurData?: object },
	rawArgs: unknown,
): AxcutAnnotationRegion {
	const raw = (rawArgs ?? {}) as { figureData?: unknown; blurData?: unknown };
	const { width, height } = size;
	return {
		...region,
		position: {
			x: Math.min(Math.max(center.x - width / 2, 0), Math.max(0, 100 - width)),
			y: Math.min(Math.max(center.y - height / 2, 0), Math.max(0, 100 - height)),
		},
		size: { width, height },
		...(region.type === "figure"
			? {
					figureData: {
						...figureDataSchema.unwrap().parse(region.figureData ?? {}),
						...sentKeys(data.figureData, raw.figureData),
					},
				}
			: {}),
		...(region.type === "blur"
			? {
					blurData: {
						...blurDataSchema.unwrap().parse(region.blurData ?? {}),
						...sentKeys(data.blurData, raw.blurData),
					},
				}
			: {}),
	} as AxcutAnnotationRegion;
}

/**
 * A text annotation on the output frame, its box sized to its text around `center` (frame
 * percentages): what the editor's "add text" does, so the agent's text sits where the editor's
 * would, is measured in the same fonts, and stays put when the picture zooms. A size too large for
 * the frame's width is brought down to fit on its line, as a format change does.
 */
export function placeTextOnFrame<T extends AxcutAnnotationRegion>(
	region: T,
	center: { x: number; y: number },
	document: AxcutDocument,
): T {
	const frameAspect = resolveAspectRatioValue(document, getEditorSettings(document).aspectRatio);
	const centred = {
		...region,
		space: "frame" as const,
		position: center,
		size: { width: 0, height: 0 },
	};
	return fitTextInFrame(centred, frameAspect, measureTextInShippedFonts);
}

// v5: a modifier is stored as clip-anchored fragment(s), and adjacent regions with the
// same properties read as ONE pill (timelineMap merge rule). The agent reasons in VIRTUAL
// seconds over whole regions, so we present exactly the pills the user sees, keyed by the
// first region under each — which every set*/remove* tool accepts as the id.
export function coalesceForAgent<T extends { id: string; startMs: number; endMs: number }>(
	regions: T[],
	annotations = false,
): T[] {
	return coalesceRegionsForRuler(regions, 0.001, { annotations }).map((pill) => ({
		...pill.member,
		id: pill.ids[0],
		startMs: Math.round(pill.start * 1000),
		endMs: Math.round(pill.end * 1000),
	}));
}

/** Every agent write anchors the region to the clip(s) it covers, exactly like the UI. */
export function anchorForAgent<T extends { id: string; startMs: number; endMs: number }>(
	region: T,
	document: AxcutDocument,
	prefix: string,
) {
	return anchorRegionsWithDerivedMs([region], document.timeline.clips, () => createId(prefix));
}

// ─── What the write actually LANDED ────────────────────────────────────────
//
// ponytail: every add*/set* used to echo back the span it was ASKED for. Three
// ways that is a lie, all reproduced against the real fixtures:
//   • CLAMP — `addZoom {20,40}` on a 24.70 s clip stores 20–24.704 and reported
//     20–40. Ventilation trims the span to the clip, silently.
//   • FRAGMENTATION — `addZoom {25,35}` across two clips stores TWO fragments,
//     the second with a brand-new id (`anchorRawRegionsToClips:74`), and the
//     result named one id and one span.
//   • NOTHING PLACED — `addZoom {90,95}` on a 24.70 s timeline covers no clip.
//     `anchorRegionsWithDerivedMs` passes it through UNANCHORED by design
//     (timelineMap.ts:360-375, so a v2 project with a zero-extent clip does not
//     lose data), and it was stored, reported ok, and can never play.
// The document is the referee; the report is read back off it.

export interface Landing {
	/** Every id the write produced — more than one when it straddled a clip. */
	ids: string[];
	startSec: number;
	endSec: number;
	/** False when nothing covered a clip: the region cannot ever play. */
	anchored: boolean;
	fragments: number;
}

export function overlapsAClip(
	region: { startMs: number; endMs: number },
	document: AxcutDocument,
): boolean {
	const startSec = region.startMs / 1000;
	const endSec = region.endMs / 1000;
	return document.timeline.clips.some(
		(c) => Math.min(endSec, c.timelineEndSec) - Math.max(startSec, c.timelineStartSec) > 0,
	);
}

/**
 * `anchored` is BOTH structural and positional on purpose. `replacePillSpan`
 * re-anchors from `pill.member`, whose payload still carries the OLD `clipId`
 * even when the new span covers nothing — so a `clipId` alone proves nothing
 * about where the region ended up. The ruler overlap is what decides whether a
 * viewer will ever see it.
 */
export function landingOf(
	regions: Array<{ id: string; startMs: number; endMs: number; clipId?: string }>,
	document: AxcutDocument,
): Landing {
	const starts = regions.map((r) => r.startMs);
	const ends = regions.map((r) => r.endMs);
	return {
		ids: regions.map((r) => r.id),
		startSec: regions.length ? Math.min(...starts) / 1000 : 0,
		endSec: regions.length ? Math.max(...ends) / 1000 : 0,
		anchored:
			regions.length > 0 &&
			regions.every((r) => typeof r.clipId === "string" && overlapsAClip(r, document)),
		fragments: regions.length,
	};
}

/** The regions a pill edit produced: everything in `after` that is not an
 * untouched original. `replacePillSpan` re-ventilates the pill, so the count and
 * the ids can both change under a caller that only passed one id. */
export function landingAfterPillEdit<T extends { id: string; startMs: number; endMs: number }>(
	before: T[],
	after: T[],
	pillIds: Set<string>,
	document: AxcutDocument,
): Landing {
	const untouched = new Set(before.filter((r) => !pillIds.has(r.id)).map((r) => r.id));
	return landingOf(
		after.filter((r) => !untouched.has(r.id)) as Array<T & { clipId?: string }>,
		document,
	);
}

/**
 * Refuse a full-camera region on footage that carries no webcam.
 *
 * ponytail: `addCameraFullscreen` took a span and nothing else, and answered
 * `ok: true` whether or not any camera existed anywhere in the project — it
 * writes into `legacyEditor.cameraFullscreenRegions`, which the schema does not
 * validate. A pair of scenarios identical but for a linked webcam produced
 * identical turns, because the evidence really was identical. The snapshot now
 * carries `hasCameraTrack`, and this is the other half: a region that can only
 * render nothing is not written, and the refusal names the reason.
 */
export function cameraUnderSpan(
	document: AxcutDocument,
	startSec: number,
	endSec: number,
): { clips: number; withCamera: number } {
	const covered = document.timeline.clips.filter(
		(c) => Math.min(endSec, c.timelineEndSec) - Math.max(startSec, c.timelineStartSec) > 0,
	);
	return {
		clips: covered.length,
		withCamera: covered.filter(
			(c) => document.assets.find((a) => a.id === c.assetId)?.cameraTrack != null,
		).length,
	};
}

export function noCameraUnderSpan(
	document: AxcutDocument,
	startSec: number,
	endSec: number,
): AgentToolExecution | null {
	const coverage = cameraUnderSpan(document, startSec, endSec);
	if (coverage.clips === 0 || coverage.withCamera > 0) return null;
	const anywhere = hasAnyClipWithCamera(document.assets, document.timeline.clips);
	return failure(
		`No webcam is linked to the footage under ${startSec.toFixed(1)}–${endSec.toFixed(1)} s, ` +
			"so a full-camera region there would render nothing and none was written. " +
			(anywhere
				? "Other clips in this project do carry a camera — check assets[].hasCameraTrack in getCurrentDocument and pick a span over one of those."
				: "No asset in this project carries a cameraTrack at all (assets[].hasCameraTrack is false everywhere): this recording has no webcam. Tell the user instead of placing a region."),
	);
}

/** The span the edited timeline actually occupies, for an actionable refusal. */
export function editedExtentSec(document: AxcutDocument): { startSec: number; endSec: number } {
	const clips = document.timeline.clips;
	if (clips.length === 0) return { startSec: 0, endSec: 0 };
	return {
		startSec: Math.min(...clips.map((c) => c.timelineStartSec)),
		endSec: Math.max(...clips.map((c) => c.timelineEndSec)),
	};
}

/**
 * Refuse rather than store a region that covers no clip. The message carries the
 * real bounds so the model can retry once with a usable span instead of looping
 * — there is no AbortSignal and no timeout on the product path.
 */
export function coversNoClip(
	kind: string,
	requestedStartSec: number,
	requestedEndSec: number,
	document: AxcutDocument,
): AgentToolExecution {
	const extent = editedExtentSec(document);
	return failure(
		`The span ${requestedStartSec.toFixed(1)}–${requestedEndSec.toFixed(1)} s covers no clip, ` +
			`so no ${kind} was placed (it could never play). The edited timeline runs ` +
			`${extent.startSec.toFixed(1)}–${extent.endSec.toFixed(1)} s. ` +
			`Pick a span inside it, or place a clip there first.`,
	);
}

// The landing fields shared by every add / set result, so the model reads the
// same three things everywhere: what it asked for, what it got, and whether the
// two differ. `clamped` and `fragments` are omitted when there is nothing to
// say — an unconditional `clamped: false` on every result trains a reader to
// stop looking at it.
export function landingReport(
	landing: Landing,
	requestedStartSec: number,
	requestedEndSec: number,
): Record<string, unknown> {
	const clamped =
		Math.abs(landing.startSec - requestedStartSec) > 0.001 ||
		Math.abs(landing.endSec - requestedEndSec) > 0.001;
	return {
		startSec: landing.startSec,
		endSec: landing.endSec,
		ids: landing.ids,
		...(clamped ? { clamped: true, requestedStartSec, requestedEndSec } : {}),
		...(landing.fragments > 1 ? { fragments: landing.fragments } : {}),
	};
}

export function landingSuffix(
	landing: Landing,
	requestedStartSec: number,
	requestedEndSec: number,
): string {
	const parts: string[] = [];
	if (
		Math.abs(landing.startSec - requestedStartSec) > 0.001 ||
		Math.abs(landing.endSec - requestedEndSec) > 0.001
	) {
		parts.push(
			`clamped from ${formatSec(requestedStartSec)} – ${formatSec(requestedEndSec)} to fit the clips`,
		);
	}
	if (landing.fragments > 1) parts.push(`split across ${landing.fragments} clips`);
	return parts.length ? ` (${parts.join(", ")})` : "";
}

/** Ids of every modifier in the document, all four families at once — the basis
 * for naming what a destructive edit took with it. */
export function modifierIdsOf(document: AxcutDocument): string[] {
	const legacy = (document.legacyEditor as Record<string, unknown>) ?? {};
	const speedRegions = (legacy.speedRegions as Array<{ id: string }> | undefined) ?? [];
	const cameraFullscreenRegions =
		(legacy.cameraFullscreenRegions as Array<{ id: string }> | undefined) ?? [];
	return [
		...document.zoomRanges.map((r) => r.id),
		...(document.layoutRegions ?? []).map((r) => r.id),
		...document.annotations.map((r) => r.id),
		...speedRegions.map((r) => r.id),
		...cameraFullscreenRegions.map((r) => r.id),
		...(document.shaderEffectRanges ?? []).map((r) => r.id),
	];
}

/** ponytail: `setClipRange` and `removeClip` both delete anchored modifiers as a
 * side effect (`setClipSourceRange` drops the pills the new window no longer
 * covers; `removeClip` takes everything anchored to the clip). Both used to
 * report only what was asked — "trimmed clip to 0:00.0 – 0:03.0" while a zoom
 * ceased to exist. Nothing in the result NAMED the casualty, which is what made
 * "the zoom is preserved" an easy thing for a model to say. */
export function droppedByEdit(before: AxcutDocument, after: AxcutDocument) {
	const survivingModifiers = new Set(modifierIdsOf(after));
	const survivingTrims = new Set(after.timeline.trimRanges.map((t) => t.id));
	return {
		droppedModifierIds: modifierIdsOf(before).filter((id) => !survivingModifiers.has(id)),
		droppedTrimIds: before.timeline.trimRanges
			.map((t) => t.id)
			.filter((id) => !survivingTrims.has(id)),
	};
}

// Zod arg schemas — the SINGLE source of truth for every tool's arguments. The executor
// below validates against them, and the deep-agent (LangChain) layer imports the same
// objects to build its `tool()`s, so the two can never advertise a different shape than the
// one we actually validate. (The primitives `secondsSchema`/`depthSchema`/`focusSchema` stay
// private — callers only ever need the composed `*Args`.)

export function failure(message: string): AgentToolExecution {
	return { ok: false, resultJson: JSON.stringify({ error: message }) };
}
