// Raw-timeline scheduling for voiceover beats and the portrait frame/layout
// derivation. No step here modifies source takes: scheduling only decides where
// a take starts on the master clock.

import type {
	VoiceoverBeat,
	VoiceoverLayout,
	VoiceoverLayoutSegment,
	VoiceoverPlacement,
	VoiceoverTake,
} from "./schema";

export interface Span {
	startSec: number;
	endSec: number;
}

export interface ScheduleOptions {
	/** Default slack past an anchor when a take collides with something. */
	maxShiftSec?: number;
	/** Spans that must stay clear (e.g. punch-in sections, other beats). */
	avoidSpans?: Span[];
}

/** Choose the take a beat plays: an explicitly selected one, else the latest
 *  take that is not rejected or muted. */
export function selectedTakeForBeat(
	beatId: string,
	takes: VoiceoverTake[],
): VoiceoverTake | undefined {
	const candidates = takes.filter(
		(take) => take.beatId === beatId && !take.muted && take.verdict !== "rejected",
	);
	const selected = candidates.find((take) => take.selected);
	return selected ?? candidates[candidates.length - 1];
}

function takeTrimmedDuration(take: VoiceoverTake): number {
	const start = take.trimStartSec;
	const end = take.trimEndSec ?? take.durationSec;
	return Math.max(0, end - start - Math.abs(take.slipSec));
}

function overlaps(a: Span, b: Span): boolean {
	return a.startSec < b.endSec - 0.0001 && b.startSec < a.endSec - 0.0001;
}

function earliestFreeStart(
	preferredStart: number,
	durationSec: number,
	busy: Span[],
	maxShiftSec: number,
): { startSec: number; shiftedSec: number } {
	const sorted = [...busy].sort((a, b) => a.startSec - b.startSec);
	let candidate = Math.max(0, preferredStart);
	const tryCandidate = (start: number): number | null => {
		let current = start;
		let changed = true;
		while (changed) {
			changed = false;
			for (const span of sorted) {
				const candidateSpan = { startSec: current, endSec: current + durationSec };
				if (overlaps(candidateSpan, span)) {
					current = span.endSec;
					changed = true;
				}
			}
		}
		return current;
	};
	const first = tryCandidate(candidate);
	if (first !== null) {
		const shift = first - candidate;
		if (shift <= maxShiftSec + 0.0001) return { startSec: first, shiftedSec: shift };
	}
	// Beyond the allowed shift the beat queues after the conflicting span; drift
	// is recorded rather than silently moving the cue earlier.
	candidate = first ?? candidate;
	return { startSec: candidate, shiftedSec: Math.max(0, candidate - Math.max(0, preferredStart)) };
}

/** Places every beat with an available take on the raw timeline. Later beats
 *  never collide with earlier placements, and punch-in/avoid spans stay clear
 *  by shifting forward only (never before the anchor). */
export function scheduleVoiceover(
	beats: VoiceoverBeat[],
	takes: VoiceoverTake[],
	options: ScheduleOptions = {},
): VoiceoverPlacement[] {
	const maxShiftSec = options.maxShiftSec ?? 4;
	const busy: Span[] = [...(options.avoidSpans ?? [])];
	const placements: VoiceoverPlacement[] = [];
	for (const beat of [...beats].sort((a, b) => a.anchorSec - b.anchorSec)) {
		const take = selectedTakeForBeat(beat.id, takes);
		if (!take) continue;
		const durationSec = takeTrimmedDuration(take);
		if (durationSec <= 0) continue;
		const anchoredStart = Math.max(0, beat.anchorSec);
		const windowEnd = beat.rangeEndSec;
		const preferred = Math.max(anchoredStart, beat.rangeStartSec ?? anchoredStart);
		const shifted = earliestFreeStart(preferred, durationSec, busy, maxShiftSec);
		let startSec = shifted.startSec;
		const latestStart =
			windowEnd === undefined ? undefined : Math.max(preferred, windowEnd - durationSec);
		if (latestStart !== undefined && startSec > latestStart) {
			// Still never place before the anchor: keep the slot at the latest legal
			// point and record the resulting drift.
			startSec = Math.max(anchoredStart, latestStart);
			// Resolve overlap by moving forward if needed.
			let current = startSec;
			let changed = true;
			while (changed) {
				changed = false;
				for (const span of busy) {
					if (overlaps({ startSec: current, endSec: current + durationSec }, span)) {
						current = span.endSec;
						changed = true;
					}
				}
			}
			startSec = current;
		}
		const placement: VoiceoverPlacement = {
			id: `vo_place_${beat.id}_${take.id}`,
			beatId: beat.id,
			takeId: take.id,
			startSec,
			endSec: startSec + durationSec,
			driftSec: Math.max(0, startSec - anchoredStart),
			slipSec: take.slipSec,
		};
		busy.push({ startSec: placement.startSec, endSec: placement.endSec });
		placements.push(placement);
	}
	return placements;
}

export interface ScreenSegment {
	startSec: number;
	endSec: number;
	/** The screen itself is a deliberate punch-in (not just a zoom). */
	punchIn?: boolean;
}

export interface LayoutDerivationInput {
	segments: ScreenSegment[];
	defaultLayout: VoiceoverLayout;
	pauses?: Span[];
	clickWindows?: Span[];
	hideDuringPauses?: boolean;
	hideOnClickOverlap?: boolean;
	/** Portrait is absent here for other reasons (e.g. explicit hide command). */
	hiddenSpans?: Span[];
	/** At most one visible region joins the screen; camera-only wins. */
	punchInSpans?: Span[];
}

function subtractSpans(span: Span, cut: Span): Span[] {
	if (!overlaps(span, cut)) return [span];
	const result: Span[] = [];
	if (cut.startSec > span.startSec) result.push({ startSec: span.startSec, endSec: cut.startSec });
	if (cut.endSec < span.endSec) result.push({ startSec: cut.endSec, endSec: span.endSec });
	return result;
}

function intersectSpan(a: Span, b: Span): Span | null {
	const startSec = Math.max(a.startSec, b.startSec);
	const endSec = Math.min(a.endSec, b.endSec);
	return endSec - startSec > 0.0001 ? { startSec, endSec } : null;
}

/**
 * Derives the portrait frame/layout schedule: default PiP, `camera-only` on
 * punch-in spans, and hidden portrait during pauses / click-overlap windows
 * when opted in. Output is an ordered, gap-free partition over the screen
 * programme, merging adjacent identical layouts.
 */
export function deriveLayoutSegments(input: LayoutDerivationInput): VoiceoverLayoutSegment[] {
	const hiddenSpans: Span[] = [...(input.hiddenSpans ?? [])];
	if (input.hideDuringPauses) hiddenSpans.push(...(input.pauses ?? []));
	if (input.hideOnClickOverlap) hiddenSpans.push(...(input.clickWindows ?? []));
	const punchIns: Span[] = [
		...input.segments
			.filter((segment) => segment.punchIn)
			.map((segment) => ({
				startSec: segment.startSec,
				endSec: segment.endSec,
			})),
		...(input.punchInSpans ?? []),
	];
	const allSegments = [...input.segments].sort((a, b) => a.startSec - b.startSec);
	const output: VoiceoverLayoutSegment[] = [];
	const push = (startSec: number, endSec: number, layout: VoiceoverLayout, reason: string) => {
		if (endSec - startSec <= 0.0001) return;
		const last = output[output.length - 1];
		if (last && last.layout === layout && Math.abs(last.endSec - startSec) < 0.0001) {
			last.endSec = endSec;
			return;
		}
		output.push({
			id: `vo_layout_${Math.round(startSec * 1000)}_${Math.round(endSec * 1000)}`,
			startSec,
			endSec,
			layout,
			reason,
		});
	};
	for (const segment of allSegments) {
		if (segment.endSec <= segment.startSec) continue;
		// Partition this segment by punch-in boundaries first.
		let pieces: Array<Span & { reason: string }> = [
			{ startSec: segment.startSec, endSec: segment.endSec, reason: "default" },
		];
		for (const punchIn of punchIns) {
			const next: typeof pieces = [];
			for (const piece of pieces) {
				const hit = intersectSpan(piece, punchIn);
				if (!hit) {
					next.push(piece);
					continue;
				}
				for (const rest of subtractSpans(piece, punchIn))
					next.push({ ...rest, reason: piece.reason });
				next.push({ ...hit, reason: "punch-in" });
			}
			pieces = next;
		}
		// Then carve hidden portrait windows out of non-punch pieces.
		const withHides: Array<{
			startSec: number;
			endSec: number;
			layout: VoiceoverLayout;
			reason: string;
		}> = [];
		for (const piece of pieces) {
			if (piece.reason === "punch-in") {
				withHides.push({ ...piece, layout: "camera-only" });
				continue;
			}
			let remaining: Array<Span & { reason?: string }> = [piece];
			for (const hidden of hiddenSpans) {
				const next: Array<Span & { reason?: string }> = [];
				for (const part of remaining) {
					const hit = intersectSpan(part, hidden);
					if (!hit) {
						next.push(part);
						continue;
					}
					for (const rest of subtractSpans(part, hidden)) next.push(rest);
					next.push({ ...hit, reason: "hidden" });
				}
				remaining = next;
			}
			for (const part of remaining.sort((a, b) => a.startSec - b.startSec)) {
				withHides.push({
					startSec: part.startSec,
					endSec: part.endSec,
					layout: part.reason === "hidden" ? "hidden" : input.defaultLayout,
					reason: part.reason ?? "",
				});
			}
		}
		for (const piece of withHides.sort((a, b) => a.startSec - b.startSec)) {
			push(piece.startSec, piece.endSec, piece.layout, piece.reason);
		}
	}
	// Re-number ids after merging so they stay deterministic and unique.
	return output.map((segment, index) => ({ ...segment, id: `vo_layout_${index}` }));
}

/** Finds stretches where the programme needs a still frame because no screen
 *  clip covers them. Stored as freezeHolds; exporting them still relies on the
 *  compositor's hold path. */
export function deriveFreezeHolds(programmeEndSec: number, coveredSpans: Span[]): Span[] {
	const covered = [...coveredSpans]
		.map((span) => ({
			startSec: Math.max(0, span.startSec),
			endSec: Math.min(programmeEndSec, span.endSec),
		}))
		.filter((span) => span.endSec > span.startSec)
		.sort((a, b) => a.startSec - b.startSec);
	const holes: Span[] = [];
	let cursor = 0;
	for (const span of covered) {
		if (span.startSec > cursor + 0.0001) holes.push({ startSec: cursor, endSec: span.startSec });
		cursor = Math.max(cursor, span.endSec);
	}
	if (cursor < programmeEndSec - 0.0001) holes.push({ startSec: cursor, endSec: programmeEndSec });
	return holes;
}
