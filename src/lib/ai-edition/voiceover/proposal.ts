// Agent/CLI edits to the voiceover screen-clip rail. Every mutation is guarded
// by the document fingerprint of the proposal's base state, and returns a new
// document instead of touching a store: the caller applies it (with undo) or
// discards it when the fingerprint went stale.
import type { AxcutAsset, AxcutDocument } from "../schema";
import { buildVoiceoverContext, documentFingerprint } from "./context";
import { syncVoiceoverToDocument, voiceoverStateOf } from "./project";
import type { VoiceoverLayout, VoiceoverScreenClip } from "./schema";
import { placeScreenClip, replaceScreenRange, screenClipDurationMs } from "./screen";

export class FingerprintConflictError extends Error {
	readonly current: string;
	constructor(actual: string) {
		super(
			`The project changed since the proposal was prepared. expectedFingerprint is stale; current fingerprint is ${actual}.`,
		);
		this.name = "FingerprintConflictError";
		this.current = actual;
	}
}

/**
 * Accepts the legacy option-free call shape only for pure helpers; every write
 * path calls this first with the caller's expectedFingerprint.
 */
export function assertExpectedFingerprint(
	document: AxcutDocument,
	expected: string | null | undefined,
): void {
	const actual = documentFingerprint(document);
	if (!expected) {
		throw new FingerprintConflictError(actual);
	}
	if (expected !== actual) {
		throw new FingerprintConflictError(actual);
	}
}

export type ScreenClipEdit =
	| { op: "move"; id: string; outputStartMs: number }
	| { op: "trim"; id: string; outputStartMs: number; outputEndMs: number }
	| { op: "speed"; id: string; speed: number }
	| { op: "remove"; id: string };

/** Applies one screen-clip edit; throws on stale fingerprint or invalid range. */
export function applyScreenClipEdit(
	document: AxcutDocument,
	edit: ScreenClipEdit,
	expectedFingerprint: string,
): AxcutDocument {
	assertExpectedFingerprint(document, expectedFingerprint);
	const clips = document.screenClips ?? [];
	const index = clips.findIndex((item) => item.id === edit.id);
	if (index < 0) throw new Error(`Unknown screen clip ${edit.id}.`);
	const current = clips[index];
	let next: VoiceoverScreenClip[];

	if (edit.op === "remove") {
		next = clips.filter((item) => item.id !== edit.id);
	} else if (edit.op === "move") {
		const duration = current.outputEndMs - current.outputStartMs;
		if (!Number.isFinite(edit.outputStartMs) || edit.outputStartMs < 0) {
			throw new Error("outputStartMs must be a non-negative number.");
		}
		const moved: VoiceoverScreenClip = {
			...current,
			outputStartMs: Math.round(edit.outputStartMs),
			outputEndMs: Math.round(edit.outputStartMs + duration),
		};
		next = placeScreenClip(clips, moved);
	} else if (edit.op === "trim") {
		const start = Math.round(edit.outputStartMs);
		const end = Math.round(edit.outputEndMs);
		if (start < 0 || end <= start)
			throw new Error("Trim range must have end > start and start >= 0.");
		const speed = current.speed ?? 1;
		const sourceStartMs = current.sourceStartMs + (start - current.outputStartMs) * speed;
		const trimmed: VoiceoverScreenClip = {
			...current,
			outputStartMs: start,
			outputEndMs: end,
			sourceStartMs: Math.max(0, Math.round(sourceStartMs)),
			sourceEndMs: Math.round(Math.max(0, sourceStartMs) + (end - start) * speed),
		};
		if (trimmed.sourceEndMs <= trimmed.sourceStartMs)
			throw new Error("Trimmed source range is empty.");
		next = placeScreenClip(clips, trimmed);
	} else {
		if (!Number.isFinite(edit.speed) || edit.speed <= 0) throw new Error("speed must be positive.");
		const duration = current.outputEndMs - current.outputStartMs;
		const retimed: VoiceoverScreenClip = {
			...current,
			speed: edit.speed,
			sourceEndMs: Math.round(current.sourceStartMs + duration * edit.speed),
		};
		next = placeScreenClip(clips, retimed);
	}
	return { ...document, screenClips: next };
}

export interface LayoutSegmentEdit {
	startSec: number;
	endSec: number;
	/** null clears the explicit layout over the range and returns it to automatic. */
	layout: VoiceoverLayout | null;
	reason?: string;
}
/**
 * Sets (or clears) a per-range portrait layout: picture-in-picture keeps the
 * camera as a small window over the screen, camera-only goes full portrait,
 * hidden shows the screen only. The edit splits any existing segment at the
 * range edges so segments never overlap, and is fingerprint-guarded like the
 * screen-clip edits.
 */
export function applyLayoutSegmentEdit(
	document: AxcutDocument,
	edit: LayoutSegmentEdit,
	expectedFingerprint: string,
): AxcutDocument {
	assertExpectedFingerprint(document, expectedFingerprint);
	const startSec = Math.round(edit.startSec * 1000) / 1000;
	const endSec = Math.round(edit.endSec * 1000) / 1000;
	if (
		!Number.isFinite(startSec) ||
		!Number.isFinite(endSec) ||
		startSec < 0 ||
		endSec <= startSec
	) {
		throw new Error("Layout range must have endSec > startSec and startSec >= 0.");
	}
	const state = voiceoverStateOf(document) ?? {
		version: 1 as const,
		format: "quick-demo" as const,
		mode: "voiceover-only" as const,
		paused: false,
		beats: [],
		takes: [],
		placements: [],
		layoutSegments: [],
		freezeHolds: [],
		roomTone: null,
		slate: null,
		hideDuringPauses: false,
		hideOnClickOverlap: false,
	};
	const next: typeof state.layoutSegments = [];
	let counter = state.layoutSegments.length + 1;
	for (const segment of state.layoutSegments) {
		if (segment.endSec <= startSec || segment.startSec >= endSec) {
			next.push(segment);
			continue;
		}
		if (segment.startSec < startSec) {
			next.push({ ...segment, endSec: startSec });
		}
		if (segment.endSec > endSec) {
			next.push({ ...segment, id: `vo_layout_edit_${counter++}`, startSec: endSec });
		}
	}
	if (edit.layout) {
		next.push({
			id: `vo_layout_edit_${counter++}`,
			startSec,
			endSec,
			layout: edit.layout,
			reason: edit.reason ?? "editor",
		});
	}
	next.sort((a, b) => a.startSec - b.startSec);
	return syncVoiceoverToDocument(document, { ...state, layoutSegments: next });
}
export interface RecordedScreenPlacement {
	atOutputMs: number;
	replaceUntilOutputMs: number | null;
	outputEndMs: number;
	appendsAtProgrammeEnd: boolean;
}

/** Preview of where a new recording would land before it starts. */
export function planRecordedScreenPlacement(
	document: AxcutDocument,
	durationMs: number,
	options: { atOutputMs?: number | null; replaceUntilOutputMs?: number | null } = {},
): RecordedScreenPlacement {
	const context = buildVoiceoverContext(document);
	const at = options.atOutputMs ?? context.programmeEndMs;
	const replaceUntil =
		options.replaceUntilOutputMs && options.replaceUntilOutputMs > at
			? options.replaceUntilOutputMs
			: null;
	return {
		atOutputMs: Math.max(0, Math.round(at)),
		replaceUntilOutputMs: replaceUntil,
		outputEndMs: Math.max(0, Math.round(at + durationMs)),
		appendsAtProgrammeEnd: at >= context.programmeEndMs,
	};
}

/**
 * Adds a finished screen recording to an existing project as a screen-clip
 * asset and clip. `atOutputMs` null appends at the end of the mainline; a
 * replace range clears that span first. Guarded by expectedFingerprint.
 */
export function insertRecordedScreen(
	document: AxcutDocument,
	input: {
		asset: AxcutAsset;
		clipId: string;
		atOutputMs: number | null;
		durationMs: number;
		replaceUntilOutputMs?: number | null;
		speed?: number;
		origin?: VoiceoverScreenClip["origin"];
		cursorPath?: string;
		eventsPath?: string;
		reason?: string;
	},
	expectedFingerprint: string,
): { document: AxcutDocument; clip: VoiceoverScreenClip; placement: RecordedScreenPlacement } {
	assertExpectedFingerprint(document, expectedFingerprint);
	if (!Number.isFinite(input.durationMs) || input.durationMs <= 0) {
		throw new Error("Recording duration must be positive.");
	}
	const placement = planRecordedScreenPlacement(document, input.durationMs, {
		atOutputMs: input.atOutputMs,
		replaceUntilOutputMs: input.replaceUntilOutputMs,
	});
	const speed = input.speed ?? 1;
	const clip: VoiceoverScreenClip = {
		id: input.clipId,
		assetId: input.asset.id,
		outputStartMs: placement.atOutputMs,
		outputEndMs: placement.outputEndMs,
		sourceStartMs: 0,
		sourceEndMs: Math.round(input.durationMs * speed),
		speed,
		cursorPath: input.cursorPath,
		eventsPath: input.eventsPath,
		origin: input.origin ?? "user",
		reason: input.reason ?? "",
	};
	const assets = document.assets.some((asset) => asset.id === input.asset.id)
		? document.assets
		: [...document.assets, input.asset];
	const clips = placement.replaceUntilOutputMs
		? replaceScreenRange(
				document.screenClips ?? [],
				placement.atOutputMs,
				placement.replaceUntilOutputMs,
				clip,
			)
		: placeScreenClip(document.screenClips ?? [], clip);
	return {
		document: {
			...document,
			assets,
			project: {
				...document.project,
				presentationMode: document.project.presentationMode ?? "voiceover",
			},
			screenClips: clips,
		},
		clip,
		placement,
	};
}

/** Total duration of the screen rail, useful for previews and plan output. */
export function screenRailLengthMs(document: AxcutDocument): number {
	return (document.screenClips ?? []).reduce(
		(max, clip) => Math.max(max, clip.outputStartMs + screenClipDurationMs(clip)),
		0,
	);
}
