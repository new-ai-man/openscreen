// Screen supplement rail for voiceover projects. Screen clips live on the
// programme/output clock while their source window points into a recording;
// overlaps are last-write-wins, and gaps freeze the last ended clip's frame.

import type { VoiceoverScreenClip } from "./schema";

export interface ScreenGap {
	startMs: number;
	endMs: number;
}

export type ScreenFrame =
	| { kind: "portrait"; outputMs: number }
	| { kind: "screen"; outputMs: number; sourceMs: number; clip: VoiceoverScreenClip }
	| { kind: "freeze"; outputMs: number; sourceMs: number; clip: VoiceoverScreenClip };

const EPS = 0.0001;

function sortClips(clips: VoiceoverScreenClip[]): VoiceoverScreenClip[] {
	return [...clips].sort((a, b) => a.outputStartMs - b.outputStartMs || a.id.localeCompare(b.id));
}

export function outputToSourceMs(clip: VoiceoverScreenClip, outputMs: number): number {
	const mapped = clip.sourceStartMs + (outputMs - clip.outputStartMs) * clip.speed;
	return Math.min(clip.sourceEndMs, Math.max(clip.sourceStartMs, mapped));
}

export function sourceToOutputMs(clip: VoiceoverScreenClip, sourceMs: number): number {
	return clip.outputStartMs + (sourceMs - clip.sourceStartMs) / clip.speed;
}

/** Clip duration on the output clock implied by its source window and speed. */
export function screenClipDurationMs(
	clip: Pick<VoiceoverScreenClip, "sourceStartMs" | "sourceEndMs" | "speed">,
): number {
	return (clip.sourceEndMs - clip.sourceStartMs) / clip.speed;
}

function trimClipToRange(
	clip: VoiceoverScreenClip,
	startMs: number,
	endMs: number,
): VoiceoverScreenClip | null {
	const start = Math.max(clip.outputStartMs, startMs);
	const end = Math.min(clip.outputEndMs, endMs);
	if (end - start <= EPS) return null;
	return {
		...clip,
		outputStartMs: start,
		outputEndMs: end,
		sourceStartMs: clip.sourceStartMs + (start - clip.outputStartMs) * clip.speed,
		sourceEndMs: clip.sourceStartMs + (end - clip.outputStartMs) * clip.speed,
	};
}

function subtractOutputRange(
	clips: VoiceoverScreenClip[],
	startMs: number,
	endMs: number,
): VoiceoverScreenClip[] {
	const result: VoiceoverScreenClip[] = [];
	for (const clip of clips) {
		if (clip.outputEndMs <= startMs || clip.outputStartMs >= endMs) {
			result.push(clip);
			continue;
		}
		const left = trimClipToRange(clip, clip.outputStartMs, Math.min(clip.outputEndMs, startMs));
		const right = trimClipToRange(clip, Math.max(clip.outputStartMs, endMs), clip.outputEndMs);
		if (left) result.push(left.id === clip.id ? { ...left, id: `${clip.id}_a` } : left);
		if (right) result.push(right.id === clip.id ? { ...right, id: `${clip.id}_b` } : right);
	}
	return result;
}

/** Add or overwrite a screen clip; later writes cover earlier ones (Oil move rule). */
export function placeScreenClip(
	existing: VoiceoverScreenClip[],
	clip: VoiceoverScreenClip,
): VoiceoverScreenClip[] {
	const cleared = existing.filter((item) => item.id !== clip.id);
	const clipped = subtractOutputRange(
		cleared.filter(
			(item) => item.outputStartMs < clip.outputEndMs && item.outputEndMs > clip.outputStartMs,
		),
		clip.outputStartMs,
		clip.outputEndMs,
	);
	const untouched = cleared.filter(
		(item) => !(item.outputStartMs < clip.outputEndMs && item.outputEndMs > clip.outputStartMs),
	);
	return sortClips([...untouched, ...clipped, clip]);
}

/** Clear [startMs, endMs) and optionally place a replacement clip there. */
export function replaceScreenRange(
	existing: VoiceoverScreenClip[],
	startMs: number,
	endMs: number,
	replacement: VoiceoverScreenClip | null = null,
): VoiceoverScreenClip[] {
	const clips = sortClips(existing);
	const cleared = subtractOutputRange(clips, startMs, endMs);
	return replacement ? placeScreenClip(cleared, replacement) : sortClips(cleared);
}

/** Uncovered programme stretches in [0, programmeEndMs]. Leading gaps count. */
export function resolveScreenGaps(
	clips: VoiceoverScreenClip[],
	programmeEndMs: number,
): ScreenGap[] {
	const end = Math.max(0, programmeEndMs);
	const gaps: ScreenGap[] = [];
	let cursor = 0;
	for (const clip of sortClips(clips)) {
		const start = Math.max(0, clip.outputStartMs);
		const clipEnd = Math.min(end, clip.outputEndMs);
		if (clipEnd <= cursor) continue;
		if (start > cursor + EPS) gaps.push({ startMs: cursor, endMs: Math.min(start, end) });
		cursor = Math.max(cursor, Math.min(end, clipEnd));
	}
	if (cursor < end - EPS) gaps.push({ startMs: cursor, endMs: end });
	return gaps.filter((gap) => gap.endMs - gap.startMs > EPS);
}

/**
 * What the screen layer shows at outputMs:
 * - an active clip -> its source frame;
 * - after any clip ended -> freeze the last ended clip's final frame;
 * - before the first clip -> portrait full frame (no screen yet).
 */
export function screenFrameAt(clips: VoiceoverScreenClip[], outputMs: number): ScreenFrame {
	const ordered = sortClips(clips);
	const active = ordered.find(
		(clip) => outputMs >= clip.outputStartMs - EPS && outputMs < clip.outputEndMs - EPS,
	);
	if (active) {
		return { kind: "screen", outputMs, sourceMs: outputToSourceMs(active, outputMs), clip: active };
	}
	let lastEnded: VoiceoverScreenClip | undefined;
	for (const clip of ordered) {
		if (clip.outputEndMs <= outputMs + EPS) {
			if (!lastEnded || clip.outputEndMs >= lastEnded.outputEndMs) lastEnded = clip;
		}
	}
	if (lastEnded) {
		return { kind: "freeze", outputMs, sourceMs: lastEnded.sourceEndMs, clip: lastEnded };
	}
	return { kind: "portrait", outputMs };
}

/** Clip to write when a supplementary recording of length outputLengthMs lands at atOutputMs. */
export function buildRecordedScreenClip(input: {
	id: string;
	assetId: string;
	atOutputMs: number;
	outputLengthMs: number;
	speed?: number;
	origin?: VoiceoverScreenClip["origin"];
	reason?: string;
	cursorPath?: string;
	eventsPath?: string;
}): VoiceoverScreenClip {
	const speed = input.speed ?? 1;
	return {
		id: input.id,
		assetId: input.assetId,
		outputStartMs: Math.max(0, input.atOutputMs),
		outputEndMs: Math.max(0, input.atOutputMs) + input.outputLengthMs,
		sourceStartMs: 0,
		sourceEndMs: input.outputLengthMs * speed,
		speed,
		cursorPath: input.cursorPath,
		eventsPath: input.eventsPath,
		origin: input.origin ?? "user",
		reason: input.reason ?? "",
	};
}
