// Classic caption / transcript clean-up (Oil Studio parity): join hyphenated
// split words, drop adjacent repeated words, apply find/replace rules, fix
// sentence casing — pure transcript text operations.
//
// Fillers are NOT removed here: cutting them out of the film is a timeline edit
// (removeWords), which the tool layer performs before calling this. Every text
// change goes through `setWordText`, so `originalText`/`source: "user"` provenance
// stays straight and the user can still revert each word.

import { joinSegmentText, setWordText } from "../document/transcript";
import { fillerSet, isFillerWord, normalizeWordToken, SENTENCE_END } from "../edit-plan/lexicon";
import type { AxcutTranscript } from "../schema";

export interface CaptionTextRule {
	/** Literal text to find, or a regular expression when `regex` is true. */
	find: string;
	replace: string;
	regex?: boolean;
	caseSensitive?: boolean;
}

export interface CaptionTextChange {
	wordId: string;
	from: string;
	to: string;
}

export interface TranscriptCleanupOptions {
	/** Merge a word ending in a hyphen with the word after it ("exam-" + "ple"). */
	fixSplitWords?: boolean;
	/** Drop a word that repeats the word just before it ("the the"). */
	dedupeRepeats?: boolean;
	/** Capitalise the first word of each sentence and the pronoun "i". */
	fixCasing?: boolean;
	rules?: CaptionTextRule[];
}

export interface TranscriptCleanupResult {
	transcript: AxcutTranscript;
	changes: CaptionTextChange[];
	splitWordsMerged: number;
	repeatsRemoved: number;
	rulesApplied: number;
	casingFixed: number;
}

/** Words the filler pass would cut: recorded (not synth) words matching the lexicon. */
export function findFillerWordIds(
	transcript: AxcutTranscript,
	fillers?: readonly string[],
): string[] {
	const set = fillerSet(fillers);
	return transcript.words
		.filter((word) => word.source !== "synth" && isFillerWord(word.text, set))
		.map((word) => word.id);
}

/** Drop words from the transcript and rebuild every touched segment's text and wordIds. */
function compactTranscript(
	transcript: AxcutTranscript,
	removedWordIds: ReadonlySet<string>,
): AxcutTranscript {
	if (removedWordIds.size === 0) return transcript;
	const words = transcript.words.filter((word) => !removedWordIds.has(word.id));
	if (words.length === transcript.words.length) return transcript;
	const byId = new Map(words.map((word) => [word.id, word]));
	const segments = transcript.segments.map((segment) => {
		if (!segment.wordIds.some((id) => removedWordIds.has(id))) return segment;
		const wordIds = segment.wordIds.filter((id) => byId.has(id));
		return {
			...segment,
			wordIds,
			text: joinSegmentText(wordIds.map((id) => byId.get(id)?.text ?? "")),
		};
	});
	return { ...transcript, words, segments };
}

function applyTextUpdates(
	transcript: AxcutTranscript,
	updates: ReadonlyMap<string, string>,
	changes: CaptionTextChange[],
): AxcutTranscript {
	let next = transcript;
	for (const [wordId, text] of updates) {
		const before = next.words.find((word) => word.id === wordId)?.text;
		if (before === undefined || before === text) continue;
		next = setWordText(next, wordId, text);
		changes.push({ wordId, from: before, to: text });
	}
	return next;
}

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function mergeSplitWords(
	transcript: AxcutTranscript,
	changes: CaptionTextChange[],
): { transcript: AxcutTranscript; merged: number } {
	const removed = new Set<string>();
	const updates = new Map<string, string>();
	const words = transcript.words;
	for (let i = 0; i < words.length - 1; i++) {
		const prev = words[i];
		if (removed.has(prev.id) || prev.source === "synth") continue;
		const trimmed = prev.text.trimEnd();
		if (!/[-\u2010\u2011]$/u.test(trimmed)) continue;
		const next = words[i + 1];
		if (next.segmentId !== prev.segmentId || next.source === "synth") continue;
		const head = next.text.trimStart();
		if (!/^[a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(head)) continue;
		const merged = `${trimmed.replace(/[-\u2010\u2011]+$/u, "")}${head}`;
		updates.set(prev.id, merged);
		removed.add(next.id);
	}
	if (removed.size === 0) return { transcript, merged: 0 };
	const applied = applyTextUpdates(transcript, updates, changes);
	return { transcript: compactTranscript(applied, removed), merged: removed.size };
}

function dedupeRepeats(transcript: AxcutTranscript): {
	transcript: AxcutTranscript;
	removed: number;
} {
	const removed = new Set<string>();
	let previous: { segmentId: string; token: string } | null = null;
	for (const word of transcript.words) {
		if (removed.has(word.id)) continue;
		const token = word.source === "synth" ? "" : normalizeWordToken(word.text);
		if (token && previous && previous.segmentId === word.segmentId && previous.token === token) {
			removed.add(word.id);
			continue;
		}
		previous = token
			? { segmentId: word.segmentId, token }
			: { segmentId: word.segmentId, token: "" };
	}
	if (removed.size === 0) return { transcript, removed: 0 };
	return { transcript: compactTranscript(transcript, removed), removed: removed.size };
}

function applyRules(
	transcript: AxcutTranscript,
	rules: readonly CaptionTextRule[],
	changes: CaptionTextChange[],
): { transcript: AxcutTranscript; applied: number } {
	const updates = new Map<string, string>();
	for (const word of transcript.words) {
		if (!word.text) continue;
		let text = word.text;
		for (const rule of rules) {
			if (!rule.find) continue;
			const flags = rule.caseSensitive ? "gu" : "giu";
			const pattern = rule.regex ? rule.find : escapeRegExp(rule.find);
			const matcher = new RegExp(pattern, flags);
			text = text.replace(matcher, () => rule.replace);
		}
		if (text !== word.text) updates.set(word.id, text);
	}
	const before = changes.length;
	const next = applyTextUpdates(transcript, updates, changes);
	return { transcript: next, applied: changes.length - before };
}

function isSentenceEnd(text: string): boolean {
	return SENTENCE_END.test(text) || /[:：]\s*$/u.test(text);
}

function fixCasing(
	transcript: AxcutTranscript,
	changes: CaptionTextChange[],
): { transcript: AxcutTranscript; fixed: number } {
	const updates = new Map<string, string>();
	let sentenceStart = true;
	let currentSegmentId: string | undefined;
	for (const word of transcript.words) {
		if (word.segmentId !== currentSegmentId) {
			currentSegmentId = word.segmentId;
			sentenceStart = true;
		}
		let text = word.text;
		if (sentenceStart) {
			text = text.replace(/^([^\p{L}]*)(\p{Ll})/u, (_m, prefix: string, letter: string) => {
				return `${prefix}${letter.toLocaleUpperCase("en-US")}`;
			});
		}
		// The English pronoun "i" (and contractions) is always capital, wherever it sits.
		text = text.replace(/\bi(?=\b|['’])/gu, "I");
		if (text !== word.text) updates.set(word.id, text);
		const effective = updates.get(word.id) ?? word.text;
		sentenceStart = isSentenceEnd(effective.trim()) || effective.trim().length === 0;
	}
	const before = changes.length;
	const next = applyTextUpdates(transcript, updates, changes);
	return { transcript: next, fixed: changes.length - before };
}

/**
 * Run the requested text clean-up passes in a fixed order — split words, repeated
 * words, find/replace rules, casing — each pass feeding the next. Returns the new
 * transcript plus what changed; the original is untouched.
 */
export function cleanupTranscript(
	transcript: AxcutTranscript,
	options: TranscriptCleanupOptions,
): TranscriptCleanupResult {
	const changes: CaptionTextChange[] = [];
	let current = transcript;
	let splitWordsMerged = 0;
	let repeatsRemoved = 0;
	let rulesApplied = 0;
	let casingFixed = 0;
	if (options.fixSplitWords) {
		const result = mergeSplitWords(current, changes);
		current = result.transcript;
		splitWordsMerged = result.merged;
	}
	if (options.dedupeRepeats) {
		const result = dedupeRepeats(current);
		current = result.transcript;
		repeatsRemoved = result.removed;
	}
	if (options.rules && options.rules.length > 0) {
		const result = applyRules(current, options.rules, changes);
		current = result.transcript;
		rulesApplied = result.applied;
	}
	if (options.fixCasing) {
		const result = fixCasing(current, changes);
		current = result.transcript;
		casingFixed = result.fixed;
	}
	return {
		transcript: current,
		changes,
		splitWordsMerged,
		repeatsRemoved,
		rulesApplied,
		casingFixed,
	};
}
