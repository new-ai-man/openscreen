// Pure timeline cuts for the desktop UI (Oil Studio parity). These mirror the
// AI tool's `addTrim` and `removeWords` shaping (breath + merge against sibling
// trims, consecutive words grouped into one run) without touching the store or
// Electron, so the studio-tools dialog can apply them inside a normal document
// write and undo normally.

import type { AxcutDocument, AxcutTranscript } from "../schema";
import { isGeneratedAssetId } from "../timeline/clip-parts";
import { breatheCut, mergeCloseCuts } from "../timeline/cut-breath";
import { trimAppliesToClip } from "../timeline/trim-mapping";
import { createId } from "./ids";

export type CutResult =
	| { ok: true; document: AxcutDocument; trim: AxcutDocument["timeline"]["trimRanges"][number] }
	| { ok: false; error: string };

export interface AddTrimInput {
	assetId: string;
	clipId?: string;
	startSec: number;
	endSec: number;
	reason: string;
	origin?: "agent" | "user";
}

export function transcriptForAsset(
	document: AxcutDocument,
	assetId: string,
): AxcutTranscript | null {
	return (
		document.transcripts.find((transcript) => transcript.assetId === assetId) ??
		(document.transcript?.assetId === assetId ? document.transcript : null)
	);
}

/** Add one trim to the document, shaped like the AI `addTrim` tool. */
export function addTrimToDocument(document: AxcutDocument, input: AddTrimInput): CutResult {
	const { assetId } = input;
	if (!document.assets.some((asset) => asset.id === assetId)) {
		return { ok: false, error: `Unknown asset: ${assetId}` };
	}
	let startSec = Math.min(input.startSec, input.endSec);
	let endSec = Math.max(input.startSec, input.endSec);
	const covering = document.timeline.clips.filter(
		(clip) =>
			clip.assetId === assetId &&
			endSec > clip.sourceStartSec &&
			startSec < (clip.sourceEndSec ?? Number.POSITIVE_INFINITY),
	);
	let clipId = input.clipId;
	if (clipId) {
		const target = document.timeline.clips.find((clip) => clip.id === clipId);
		if (!target) return { ok: false, error: `Unknown clip: ${clipId}` };
		if (target.assetId !== assetId) {
			return { ok: false, error: `Clip ${clipId} does not use asset ${assetId}.` };
		}
	} else if (covering.length === 1) {
		clipId = covering[0].id;
	}
	const clip = document.timeline.clips.find((candidate) => candidate.id === clipId);
	const siblings = document.timeline.trimRanges.filter((trim) =>
		clip ? trimAppliesToClip(trim, clip) : trim.assetId === assetId,
	);
	const transcript = transcriptForAsset(document, assetId);
	const words = (transcript?.words ?? [])
		.filter((word) => word.source !== "synth")
		.map((word) => {
			const mid = (word.startSec + word.endSec) / 2;
			const inClip =
				!clip ||
				(mid >= clip.sourceStartSec && mid < (clip.sourceEndSec ?? Number.POSITIVE_INFINITY));
			const cut = siblings.some((trim) => mid >= trim.startSec && mid < trim.endSec);
			return { startSec: word.startSec, endSec: word.endSec, kept: inClip && !cut };
		});
	({ startSec, endSec } = mergeCloseCuts(
		breatheCut({ startSec, endSec }, words),
		siblings,
		document.assets.find((asset) => asset.id === assetId)?.video?.fps,
	));
	if (!(endSec > startSec)) {
		return { ok: false, error: "The cut came out empty." };
	}
	const trim: AxcutDocument["timeline"]["trimRanges"][number] = {
		id: createId("trim"),
		assetId,
		...(clipId ? { clipId } : {}),
		startSec,
		endSec,
		reason: input.reason,
		origin: input.origin ?? "user",
	};
	return {
		ok: true,
		trim,
		document: {
			...document,
			timeline: { ...document.timeline, trimRanges: [...document.timeline.trimRanges, trim] },
		},
	};
}

/** The subset of word ids that `cutWordIdsInDocument` can legally cut right now. */
export function cuttableWordIds(
	document: AxcutDocument,
	assetId: string,
	wordIds: readonly string[],
): string[] {
	const transcript = transcriptForAsset(document, assetId);
	const asset = document.assets.find((candidate) => candidate.id === assetId);
	if (!transcript || !asset || isGeneratedAssetId(assetId)) return [];
	const byId = new Map(transcript.words.map((word) => [word.id, word]));
	const eligible: string[] = [];
	for (const wordId of wordIds) {
		const word = byId.get(wordId);
		if (!word || word.source === "synth") continue;
		const { startSec, endSec } = word;
		if (
			!Number.isFinite(startSec) ||
			!Number.isFinite(endSec) ||
			startSec < 0 ||
			endSec <= startSec ||
			(asset.durationSec !== undefined && endSec > asset.durationSec)
		) {
			continue;
		}
		const clips = document.timeline.clips.filter((clip) => {
			const clipEnd = clip.sourceEndSec ?? asset.durationSec;
			return (
				clip.assetId === assetId &&
				clipEnd !== undefined &&
				Number.isFinite(clipEnd) &&
				startSec >= clip.sourceStartSec &&
				endSec <= clipEnd
			);
		});
		if (clips.length !== 1) continue;
		const clip = clips[0];
		if (
			document.timeline.trimRanges.some(
				(trim) => trimAppliesToClip(trim, clip) && startSec < trim.endSec && endSec > trim.startSec,
			)
		) {
			continue;
		}
		eligible.push(wordId);
	}
	return eligible;
}

export type CutWordsResult =
	| { ok: true; document: AxcutDocument; removedCount: number }
	| { ok: false; error: string };

interface SelectedWord {
	wordId: string;
	text: string;
	assetId: string;
	clipId: string;
	index: number;
	startSec: number;
	endSec: number;
}

/**
 * Cut recorded words out of the film, mirroring the AI `removeWords` tool: every
 * word is validated first (recorded, inside one clip, not already cut), then
 * consecutive words in the same clip go out as ONE trim so no gaps survive.
 */
export function cutWordIdsInDocument(
	document: AxcutDocument,
	assetId: string,
	wordIds: readonly string[],
	reason = "removed words",
): CutWordsResult {
	if (wordIds.length === 0) {
		return { ok: true, document, removedCount: 0 };
	}
	if (new Set(wordIds).size !== wordIds.length) {
		return { ok: false, error: "Duplicate word IDs in one request. Nothing was modified." };
	}
	const transcripts = [...document.transcripts];
	const legacy = document.transcript;
	if (legacy && !transcripts.some((transcript) => transcript.assetId === legacy.assetId)) {
		transcripts.push(legacy);
	}
	const transcript = transcripts.find((candidate) => candidate.assetId === assetId) ?? null;
	if (!transcript) {
		return { ok: false, error: "This asset has no transcript. Nothing was modified." };
	}
	const selected: SelectedWord[] = [];
	for (const wordId of wordIds) {
		const index = transcript.words.findIndex((word) => word.id === wordId);
		if (index < 0) {
			return { ok: false, error: `Unknown transcript word ID: ${wordId}` };
		}
		const word = transcript.words[index];
		const asset = document.assets.find((candidate) => candidate.id === assetId);
		if (!asset || isGeneratedAssetId(assetId) || word.source === "synth") {
			return { ok: false, error: `Word ${wordId} has no recorded source asset.` };
		}
		const { startSec, endSec } = word;
		if (
			!Number.isFinite(startSec) ||
			!Number.isFinite(endSec) ||
			startSec < 0 ||
			endSec <= startSec ||
			(asset.durationSec !== undefined && endSec > asset.durationSec)
		) {
			return { ok: false, error: `Word ${wordId} has invalid source timestamps.` };
		}
		const clips = document.timeline.clips.filter((clip) => {
			const clipEnd = clip.sourceEndSec ?? asset.durationSec;
			return (
				clip.assetId === assetId &&
				clipEnd !== undefined &&
				Number.isFinite(clipEnd) &&
				startSec >= clip.sourceStartSec &&
				endSec <= clipEnd
			);
		});
		if (clips.length !== 1) {
			return {
				ok: false,
				error: `Word ${wordId} must be fully contained in exactly one clip; found ${clips.length}.`,
			};
		}
		const clip = clips[0];
		if (
			document.timeline.trimRanges.some(
				(trim) => trimAppliesToClip(trim, clip) && startSec < trim.endSec && endSec > trim.startSec,
			)
		) {
			return { ok: false, error: `Word ${wordId} is already cut by a trim.` };
		}
		selected.push({ wordId, text: word.text, assetId, clipId: clip.id, index, startSec, endSec });
	}
	selected.sort((a, b) => a.index - b.index);
	const runs: SelectedWord[][] = [];
	for (const word of selected) {
		const last = runs.at(-1)?.at(-1);
		if (last?.clipId === word.clipId && last.index + 1 === word.index) {
			runs.at(-1)?.push(word);
		} else {
			runs.push([word]);
		}
	}
	let current = document;
	for (const run of runs) {
		const first = run[0];
		const added = addTrimToDocument(current, {
			assetId,
			clipId: first.clipId,
			startSec: first.startSec,
			endSec: run[run.length - 1].endSec,
			reason,
			origin: "user",
		});
		if (!added.ok) {
			return { ok: false, error: `Could not cut words: ${added.error}` };
		}
		current = added.document;
	}
	return { ok: true, document: current, removedCount: selected.length };
}
