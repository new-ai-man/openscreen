// Materializes voiceover state into the document's existing timeline fields:
// selected takes become voiceover audio tracks, the layout schedule becomes
// clip-anchored layoutRegions, and freeze holds are derived from uncovered
// programme time. Source takes are never edited.

import { anchorAudioTrackFragments } from "../document/audioTracks";
import { createId } from "../document/ids";
import {
	type AxcutDocument,
	type AxcutLayoutRegion,
	createEmptyDocument,
	type VoiceoverState,
	voiceoverStateSchema,
} from "../schema";
import { formatPreset } from "./formats";
import { selectedTakeForBeat } from "./schedule";

const VOICEOVER_TRACK_PREFIX = "vo:";
const VOICEOVER_LAYOUT_PREFIX = "vo_layout";

export function voiceoverStateOf(document: AxcutDocument): VoiceoverState | null {
	if (!document.voiceover) return null;
	const parsed = voiceoverStateSchema.safeParse(document.voiceover);
	return parsed.success ? parsed.data : null;
}

export function createVoiceoverDocument(input: {
	projectId: string;
	title: string;
	format?: VoiceoverState["format"];
	createdAt?: string;
}): AxcutDocument {
	const format = input.format ?? "quick-demo";
	const doc = createEmptyDocument({
		projectId: input.projectId,
		title: input.title,
		createdAt: input.createdAt,
	});
	const state = voiceoverStateSchema.parse({
		version: 1,
		format,
		mode: "voiceover-only",
		slate: {
			title: input.title,
			format,
			cue: "",
			holdSec: formatPreset(format).slateHoldSec,
			devTag: "DEV PREVIEW",
			showOnEveryTake: false,
		},
	});
	return {
		...doc,
		project: { ...doc.project, presentationMode: "voiceover" },
		voiceover: state,
	};
}

function clipSourceEndSec(clip: AxcutDocument["timeline"]["clips"][number]): number {
	return clip.sourceEndSec ?? clip.sourceStartSec + (clip.timelineEndSec - clip.timelineStartSec);
}

function buildVoiceoverTracks(
	doc: AxcutDocument,
	state: VoiceoverState,
): AxcutDocument["audioTracks"] {
	const tracks: AxcutDocument["audioTracks"] = [];
	const assetIds = new Set(doc.assets.map((asset) => asset.id));
	for (const placement of state.placements) {
		const beat = state.beats.find((item) => item.id === placement.beatId);
		const take = state.takes.find((item) => item.id === placement.takeId);
		if (!beat || !take || !assetIds.has(take.assetId)) continue;
		const trimEnd = take.trimEndSec ?? take.durationSec;
		const pill = {
			id: `vo:${placement.id}`,
			trackId: `vo:${placement.id}`,
			startMs: Math.round(placement.startSec * 1000),
			endMs: Math.round(placement.endSec * 1000),
			assetId: take.assetId,
			kind: "voiceover" as const,
			durationSec: take.durationSec,
			offsetMs: Math.max(0, Math.round(take.trimStartSec * 1000)),
			gainDb: 0,
			loop: false,
			fadeInMs: 0,
			fadeOutMs: 0,
			muted: take.muted || take.verdict === "rejected",
			label: beat.text,
			origin: "agent" as const,
		};
		// Trim the physical window to the cleaned take bounds via a matching end.
		const trimmedDurationMs = Math.max(0, Math.round((trimEnd - take.trimStartSec) * 1000));
		const fragmentBase = {
			...pill,
			endMs: pill.startMs + Math.min(pill.endMs - pill.startMs, trimmedDurationMs),
		};
		const anchored =
			doc.timeline.clips.length > 0
				? anchorAudioTrackFragments(fragmentBase, doc.timeline.clips, () => createId("audio"))
				: [fragmentBase];
		tracks.push(...anchored);
	}
	return tracks;
}

function buildLayoutRegions(doc: AxcutDocument, state: VoiceoverState): AxcutLayoutRegion[] {
	if (!state.layoutSegments.length || doc.timeline.clips.length === 0) return [];
	const regions: AxcutLayoutRegion[] = [];
	for (const segment of state.layoutSegments) {
		const preset =
			segment.layout === "camera-only"
				? "camera-only"
				: segment.layout === "hidden"
					? "no-webcam"
					: "picture-in-picture";
		for (const clip of doc.timeline.clips) {
			const clipStart = clip.timelineStartSec;
			const clipEnd = clip.timelineEndSec;
			const start = Math.max(segment.startSec, clipStart);
			const end = Math.min(segment.endSec, clipEnd);
			if (end - start <= 0.001) continue;
			regions.push({
				id: `${VOICEOVER_LAYOUT_PREFIX}_${regions.length}`,
				clipId: clip.id,
				sourceStartSec: clip.sourceStartSec + (start - clipStart),
				sourceEndSec: Math.min(clipSourceEndSec(clip), clip.sourceStartSec + (end - clipStart)),
				startMs: Math.round(start * 1000),
				endMs: Math.round(end * 1000),
				preset,
			});
		}
	}
	return regions;
}

/**
 * Writes the current voiceover state onto a document while preserving every
 * non-voiceover track and edit. Call after adding screen clips as well, so the
 * voiceover lanes and layouts re-anchor to the new clips.
 */
export function syncVoiceoverToDocument(
	document: AxcutDocument,
	stateInput: VoiceoverState,
): AxcutDocument {
	const state = voiceoverStateSchema.parse(stateInput);
	const keptTracks = document.audioTracks.filter((track) => {
		const group = track.trackId ?? track.id;
		return !group.startsWith(VOICEOVER_TRACK_PREFIX);
	});
	const keptLayouts = (document.layoutRegions ?? []).filter(
		(region) => !region.id.startsWith(VOICEOVER_LAYOUT_PREFIX),
	);
	const nextLayouts = buildLayoutRegions(document, state);
	const withState: AxcutDocument = {
		...document,
		audioTracks: [...keptTracks, ...buildVoiceoverTracks(document, state)],
		layoutRegions:
			keptLayouts.length || nextLayouts.length
				? [...keptLayouts, ...nextLayouts]
				: document.layoutRegions,
		voiceover: state,
	};
	return withState;
}

/** Selected placements in schedule order; used by audit and cue-sheet export. */
export function activeVoiceoverPlacements(state: VoiceoverState) {
	return state.placements
		.map((placement) => {
			const take = state.takes.find((item) => item.id === placement.takeId);
			const beat = state.beats.find((item) => item.id === placement.beatId);
			return { placement, take, beat };
		})
		.filter(
			(item) => item.take && item.beat && !item.take.muted && item.take.verdict !== "rejected",
		)
		.sort((a, b) => a.placement.startSec - b.placement.startSec);
}

export { selectedTakeForBeat };
