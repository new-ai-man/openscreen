// Transcript metadata for the timeline-style caption list.
//
// The caption list is a view of the transcript, so each cue can carry the words
// that made it and the clean-up suggestions the edit plan found around it. The
// helpers here are pure: they only index an existing document, they never write.

import { cuttableWordIds, transcriptForAsset } from "../document/cuts";
import { detectEditPlan, type EditPlanCandidate } from "../edit-plan";
import type { AxcutDocument } from "../schema";
import { lanePlacements, placementRawSec } from "../timeline/aggregated-transcript";
import { removedRawSpans } from "../timeline/programme-time";
import { trimAppliesToClip } from "../timeline/trim-mapping";
import { type CaptionSettings, resolveCaptionLane } from "./settings";

export interface CaptionTranscriptWord {
	/** Unique across the whole list: a word may play in two placements. */
	key: string;
	placementId: string;
	assetId: string;
	clipId: string;
	wordId: string;
	text: string;
	rawStartMs: number;
	rawEndMs: number;
	sourceStartSec: number;
	sourceEndSec: number;
	/** True when a trim currently cuts this word out of the film. */
	trimmed: boolean;
	/** The trim pill(s) that cover the word; restoring drops the whole pill. */
	trimIds: string[];
	/** Whether `cutWordIdsInDocument` accepts this word right now. */
	cuttable: boolean;
}

export interface CaptionCueExtras {
	words: CaptionTranscriptWord[];
	suggestions: EditPlanCandidate[];
	pausesBefore: EditPlanCandidate[];
	pausesAfter: EditPlanCandidate[];
}

export interface CaptionTranscriptIndex {
	byCue: Map<string, CaptionCueExtras>;
	/** Total clean-up candidates shown in the list. */
	suggestionCount: number;
}

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
	return aStart < bEnd && aEnd > bStart;
}

function emptyExtras(): CaptionCueExtras {
	return { words: [], suggestions: [], pausesBefore: [], pausesAfter: [] };
}

export function buildCaptionTranscriptIndex(
	document: AxcutDocument | null | undefined,
	settings: CaptionSettings,
	cues: ReadonlyArray<{ id: string; startMs: number; endMs: number }>,
): CaptionTranscriptIndex {
	const byCue = new Map<string, CaptionCueExtras>();
	for (const cue of cues) byCue.set(cue.id, emptyExtras());
	if (!document || cues.length === 0) return { byCue, suggestionCount: 0 };

	const { clips, trimRanges } = document.timeline;
	const removed = removedRawSpans(clips, trimRanges);
	const lane = resolveCaptionLane(document, settings);
	const placements = lanePlacements(lane, clips, document.audioTracks ?? [], removed);
	const clipById = new Map(clips.map((clip) => [clip.id, clip]));

	const words: CaptionTranscriptWord[] = [];
	for (const placement of placements) {
		const transcript = transcriptForAsset(document, placement.assetId);
		if (!transcript) continue;
		const clip = lane === "recording" ? clipById.get(placement.id) : undefined;
		const placementEnd = placement.sourceEndSec ?? Number.POSITIVE_INFINITY;
		const siblings = clip ? trimRanges.filter((trim) => trimAppliesToClip(trim, clip)) : [];
		for (const word of transcript.words) {
			if (!word.text.trim()) continue;
			const start = Math.max(word.startSec, placement.sourceStartSec);
			const end = Math.min(word.endSec, placementEnd);
			if (!(end > start)) continue;
			const rawStartSec = placementRawSec(placement, start);
			const rawEndSec = placementRawSec(placement, end);
			if (!(rawEndSec > rawStartSec)) continue;

			let trimmed = false;
			let trimIds: string[] = [];
			if (clip) {
				const mid = (word.startSec + word.endSec) / 2;
				trimIds = siblings
					.filter((trim) => mid >= trim.startSec && mid < trim.endSec)
					.map((trim) => trim.id);
				trimmed = trimIds.length > 0;
			} else {
				const midRaw = (rawStartSec + rawEndSec) / 2;
				const hole = removed.find(
					(span) => midRaw >= span.startSec && midRaw < span.endSec && span.trimIds.length > 0,
				);
				if (hole) {
					trimmed = true;
					trimIds = [...hole.trimIds];
				}
			}

			words.push({
				key: `${placement.id}:${word.id}`,
				placementId: placement.id,
				assetId: placement.assetId,
				clipId: placement.id,
				wordId: word.id,
				text: word.text,
				rawStartMs: Math.round(rawStartSec * 1000),
				rawEndMs: Math.round(rawEndSec * 1000),
				sourceStartSec: word.startSec,
				sourceEndSec: word.endSec,
				trimmed,
				trimIds,
				cuttable:
					!!clip &&
					!trimmed &&
					cuttableWordIds(document, placement.assetId, [word.id]).length === 1,
			});
		}
	}

	// Words into cues. Normally a word overlaps exactly one cue; when a cue was
	// clamped against a neighbour, fall back to the nearest cue so no word vanishes.
	for (const word of words) {
		let cue =
			cues.find((candidate) =>
				overlap(word.rawStartMs, word.rawEndMs, candidate.startMs, candidate.endMs),
			) ??
			cues.reduce(
				(best, candidate) => {
					const distance = Math.min(
						Math.abs(candidate.startMs - word.rawStartMs),
						Math.abs(candidate.endMs - word.rawEndMs),
					);
					return distance < best.distance ? { cue: candidate, distance } : best;
				},
				{ cue: cues[0], distance: Number.POSITIVE_INFINITY },
			).cue;
		if (!cue) continue;
		const extras = byCue.get(cue.id);
		if (!extras) continue;
		if (!extras.words.some((existing) => existing.key === word.key)) {
			extras.words.push(word);
		}
	}
	for (const extras of byCue.values()) {
		extras.words.sort((a, b) => a.rawStartMs - b.rawStartMs || a.rawEndMs - b.rawEndMs);
	}

	let suggestionCount = 0;
	const candidates = detectEditPlan(document);
	for (const candidate of candidates) {
		const clip = clipById.get(candidate.clipId);
		if (!clip) continue;
		const rawStartMs = Math.round(placementRawSec(clip, candidate.sourceStartSec) * 1000);
		const rawEndMs = Math.round(placementRawSec(clip, candidate.sourceEndSec) * 1000);
		suggestionCount += 1;

		if (candidate.kind === "pause") {
			const before = [...cues]
				.reverse()
				.find((cue) => cue.endMs <= rawStartMs + 25 && cue.startMs <= rawStartMs);
			if (before) {
				byCue.get(before.id)?.pausesAfter.push(candidate);
				continue;
			}
			const inside = cues.find((cue) => rawStartMs >= cue.startMs && rawStartMs < cue.endMs);
			if (inside) {
				byCue.get(inside.id)?.pausesAfter.push(candidate);
				continue;
			}
			const next = cues.find((cue) => cue.startMs >= rawEndMs - 25) ?? cues[0];
			byCue.get(next.id)?.pausesBefore.push(candidate);
			continue;
		}

		const host =
			cues.find((cue) => overlap(rawStartMs, rawEndMs, cue.startMs, cue.endMs)) ??
			[...cues].reverse().find((cue) => cue.startMs <= rawStartMs) ??
			cues[0];
		byCue.get(host.id)?.suggestions.push(candidate);
	}

	return { byCue, suggestionCount };
}
