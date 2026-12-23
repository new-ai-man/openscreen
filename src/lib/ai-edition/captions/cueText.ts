// Rewrite a whole caption line in one edit. Captions have no text of their own:
// each cue is a group of transcript words, so replacing the line means spreading
// the new text back over the words that supplied its timing. Doing that in one
// `saveDocument` keeps an edit of a five-word line one undo step.

import { setDocumentWordText } from "../document/transcript";
import type { AxcutDocument } from "../schema";
import type { CaptionSettings } from "./settings";
import {
	buildCaptionTranscriptIndex,
	type CaptionTranscriptIndex,
	type CaptionTranscriptWord,
} from "./transcriptItems";

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

function distributeChars(text: string, count: number): string[] {
	const chars = [...text];
	if (chars.length <= count) {
		return chars.length === 0
			? Array.from({ length: count }, () => "")
			: [...chars, ...Array.from({ length: count - chars.length }, () => "")];
	}
	const base = Math.floor(chars.length / count);
	const extra = chars.length % count;
	const chunks: string[] = [];
	let cursor = 0;
	for (let i = 0; i < count; i += 1) {
		const size = base + (i < extra ? 1 : 0);
		chunks.push(chars.slice(cursor, cursor + size).join(""));
		cursor += size;
	}
	return chunks;
}

function spreadText(text: string, count: number): string[] {
	const tokens = text.trim().split(/\s+/).filter(Boolean);
	if (tokens.length === count) return tokens;
	if (tokens.length > count) {
		return [...tokens.slice(0, count - 1), tokens.slice(count - 1).join(" ")];
	}
	if (tokens.length === 1 && CJK.test(tokens[0])) {
		return distributeChars(tokens[0], count);
	}
	return Array.from({ length: count }, (_, index) => tokens[index] ?? "");
}

function uniqueWords(words: CaptionTranscriptWord[]): CaptionTranscriptWord[] {
	const seen = new Set<string>();
	const out: CaptionTranscriptWord[] = [];
	for (const word of words) {
		const key = `${word.assetId}:${word.wordId}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(word);
	}
	return out;
}

/**
 * Replace one cue's visible text by rewriting the transcript words it is made
 * from. Returns the original document when the cue has no source words or the
 * text did not change.
 */
export function replaceCaptionCueText(
	document: AxcutDocument,
	settings: CaptionSettings,
	cues: ReadonlyArray<{ id: string; startMs: number; endMs: number }>,
	cueId: string,
	nextText: string,
	index?: CaptionTranscriptIndex,
): AxcutDocument {
	const next = nextText.replace(/\r\n/g, "\n").trim();
	if (!next) return document;
	const resolved = index ?? buildCaptionTranscriptIndex(document, settings, cues);
	const words = uniqueWords(resolved.byCue.get(cueId)?.words ?? []);
	if (words.length === 0) return document;
	const assignments = spreadText(next, words.length);
	let updated = document;
	for (let i = 0; i < words.length; i += 1) {
		const word = words[i];
		if (word.text === assignments[i]) continue;
		updated = setDocumentWordText(updated, word.assetId, word.wordId, assignments[i]);
	}
	return updated;
}
