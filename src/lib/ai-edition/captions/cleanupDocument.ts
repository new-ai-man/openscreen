// Apply caption clean-up to a whole document from the desktop UI: optional filler
// cutting (timeline trims via `cutWordIdsInDocument`, mirroring the AI
// `cleanupCaptions` tool) followed by the pure text clean-up written back with
// `withTranscript` so `originalText`/`source` provenance survives.

import { cuttableWordIds, cutWordIdsInDocument, transcriptForAsset } from "../document/cuts";
import { withTranscript } from "../document/transcript";
import type { AxcutDocument } from "../schema";
import {
	type CaptionTextRule,
	cleanupTranscript,
	findFillerWordIds,
	type TranscriptCleanupResult,
} from "./cleanup";

export interface CaptionCleanupDocumentOptions {
	stripFillers?: boolean;
	fillers?: readonly string[];
	fixSplitWords?: boolean;
	dedupeRepeats?: boolean;
	fixCasing?: boolean;
	rules?: CaptionTextRule[];
}

export type CleanupDocumentResult =
	| {
			ok: true;
			document: AxcutDocument;
			fillerWordsCut: number;
			cleaned: TranscriptCleanupResult;
	  }
	| { ok: false; error: string };

export function cleanupDocumentCaptions(
	document: AxcutDocument,
	assetId: string,
	options: CaptionCleanupDocumentOptions,
): CleanupDocumentResult {
	if (!document.assets.some((asset) => asset.id === assetId)) {
		return { ok: false, error: `Unknown asset: ${assetId}` };
	}
	let current = document;
	let transcript = transcriptForAsset(current, assetId);
	if (!transcript) {
		return { ok: false, error: "This asset has no transcript to clean." };
	}
	let fillerWordsCut = 0;
	if (options.stripFillers) {
		const fillerIds = cuttableWordIds(
			current,
			assetId,
			findFillerWordIds(transcript, options.fillers),
		);
		if (fillerIds.length > 0) {
			const cut = cutWordIdsInDocument(current, assetId, fillerIds);
			if (!cut.ok) {
				return { ok: false, error: `Could not cut the filler words: ${cut.error}` };
			}
			current = cut.document;
			fillerWordsCut = fillerIds.length;
			const refreshed = transcriptForAsset(current, assetId);
			if (!refreshed) {
				return { ok: false, error: "This asset has no transcript after cutting fillers." };
			}
			transcript = refreshed;
		}
	}
	let cleaned: TranscriptCleanupResult;
	try {
		cleaned = cleanupTranscript(transcript, {
			fixSplitWords: options.fixSplitWords === true,
			dedupeRepeats: options.dedupeRepeats === true,
			fixCasing: options.fixCasing === true,
			rules: options.rules,
		});
	} catch (error) {
		return {
			ok: false,
			error: `Caption cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	if (cleaned.transcript !== transcript) {
		current = withTranscript(current, cleaned.transcript);
	}
	return { ok: true, document: current, fillerWordsCut, cleaned };
}
