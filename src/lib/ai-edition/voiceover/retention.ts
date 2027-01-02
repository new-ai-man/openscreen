// Clean-up retention rules for a transcribed voiceover take. Pure derivation
// from word timings: callers keep the source audio untouched and turn the
// removed spans into non-destructive trims.

import { retentionRatioOf } from "./formats";

export interface TimedWord {
	text: string;
	startSec: number;
	endSec: number;
}

export interface RetainedSpan {
	startSec: number;
	endSec: number;
}

export interface RetentionResult {
	keepSpans: RetainedSpan[];
	removedSpans: Array<RetainedSpan & { reason: string }>;
	retentionRatio: number;
	keptSec: number;
	totalSec: number;
	hasSlowPause: boolean;
	/** Ratio is inside the policy range and a deliberate slow-down was found. */
	softRetakeSuggested: boolean;
	/** Clean-up would remove too much; keep the whole take for manual review. */
	tooAggressive: boolean;
}

export interface RetentionOptions {
	totalSec: number;
	/** Pauses longer than this are tightened unless marked as slow/emotional. */
	maxInternalPauseSec: number;
	minRetentionRatio: number;
	cutFillers?: boolean;
	keepSlowPauses?: boolean;
	/** Word index ranges the user explicitly asked to preserve. */
	preserveRanges?: Array<{ startSec: number; endSec: number }>;
}

const FILLER_PATTERN = /^(um+|uh+|erm+|hmm+|嗯+|呃+|额+|啊+|哦+|那个|然后)$/u;

function normalizeWord(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[\p{P}\p{S}]+/gu, "");
}

function isFiller(text: string): boolean {
	return FILLER_PATTERN.test(normalizeWord(text));
}

function inRanges(
	span: RetainedSpan,
	ranges: Array<{ startSec: number; endSec: number }>,
): boolean {
	return ranges.some((range) => span.startSec >= range.startSec && span.endSec <= range.endSec);
}

/** Marks words whose line was abandoned or restarted: when the same normalized
 *  phrase (1–4 words) repeats immediately, the earlier copy is removed. */
function repeatedIndices(words: TimedWord[]): Set<number> {
	const drop = new Set<number>();
	const norm = words.map((word) => normalizeWord(word.text));
	for (let i = 0; i < norm.length; i++) {
		for (let len = 4; len >= 1; len--) {
			if (i + len * 2 > norm.length) continue;
			let same = true;
			for (let k = 0; k < len; k++) {
				if (!norm[i + k] || norm[i + k] !== norm[i + len + k]) {
					same = false;
					break;
				}
			}
			if (!same) continue;
			// The second copy is kept; the first is the abandoned attempt.
			for (let k = 0; k < len; k++) drop.add(i + k);
			i += len * 2 - 1;
			break;
		}
	}
	return drop;
}

export function deriveRetention(words: TimedWord[], options: RetentionOptions): RetentionResult {
	const totalSec = Math.max(0, options.totalSec);
	const sorted = [...words].sort((a, b) => a.startSec - b.startSec);
	const preserveRanges = options.preserveRanges ?? [];
	const cutFillers = options.cutFillers ?? true;
	const keepSlowPauses = options.keepSlowPauses ?? true;
	const repeated = repeatedIndices(sorted);
	const keptWords: TimedWord[] = [];
	for (let i = 0; i < sorted.length; i++) {
		const word = sorted[i];
		const span = { startSec: word.startSec, endSec: word.endSec };
		if (inRanges(span, preserveRanges)) {
			keptWords.push(word);
			continue;
		}
		if (cutFillers && isFiller(word.text)) continue;
		if (repeated.has(i)) continue;
		keptWords.push(word);
	}

	const removed: Array<RetainedSpan & { reason: string }> = [];
	let hasSlowPause = false;
	for (let i = 0; i < sorted.length; i++) {
		const word = sorted[i];
		if (keptWords.includes(word)) continue;
		const span = { startSec: word.startSec, endSec: word.endSec };
		if (inRanges(span, preserveRanges)) continue;
		removed.push({
			startSec: word.startSec,
			endSec: word.endSec,
			reason: cutFillers && isFiller(word.text) ? "filler" : "repeated",
		});
	}

	const mergedKeep: RetainedSpan[] = [];
	const pushGap = (startSec: number, endSec: number, reason: string) => {
		if (endSec - startSec > 0.0001) removed.push({ startSec, endSec, reason });
	};
	for (let i = 0; i < keptWords.length; i++) {
		const word = keptWords[i];
		const previous = keptWords[i - 1];
		if (i === 0) {
			const gapStart = 0;
			const gapEnd = word.startSec;
			if (gapEnd - gapStart > 0.0001) {
				if (!inRanges({ startSec: gapStart, endSec: gapEnd }, preserveRanges)) {
					pushGap(gapStart, gapEnd, "leading silence");
				}
			}
		} else if (previous && word.startSec > previous.endSec) {
			const gapStart = previous.endSec;
			const gapEnd = word.startSec;
			const gapSec = gapEnd - gapStart;
			const preserve = inRanges({ startSec: gapStart, endSec: gapEnd }, preserveRanges);
			const isSlowPause = keepSlowPauses && gapSec >= 2.4 && gapSec <= 4;
			if (isSlowPause) hasSlowPause = true;
			if (preserve || isSlowPause || gapSec <= options.maxInternalPauseSec) {
				// Keep this gap by extending the previous keep span across it.
				const last = mergedKeep[mergedKeep.length - 1];
				if (last) last.endSec = word.endSec;
				continue;
			}
			pushGap(gapStart, gapEnd, "long pause");
		}
		const last = mergedKeep[mergedKeep.length - 1];
		if (last && word.startSec <= last.endSec + 0.02) {
			last.endSec = Math.max(last.endSec, word.endSec);
		} else if (word.endSec > word.startSec) {
			mergedKeep.push({ startSec: word.startSec, endSec: word.endSec });
		}
	}
	const lastKeptEnd = keptWords[keptWords.length - 1]?.endSec ?? 0;
	if (lastKeptEnd < totalSec) {
		if (!inRanges({ startSec: lastKeptEnd, endSec: totalSec }, preserveRanges)) {
			pushGap(lastKeptEnd, totalSec, "trailing silence");
		}
	}
	const keptSec = mergedKeep.reduce((sum, span) => sum + (span.endSec - span.startSec), 0);
	const retentionRatio = retentionRatioOf(keptSec, totalSec);
	return {
		keepSpans: mergedKeep,
		removedSpans: removed.sort((a, b) => a.startSec - b.startSec),
		retentionRatio,
		keptSec,
		totalSec,
		hasSlowPause,
		softRetakeSuggested: retentionRatio >= options.minRetentionRatio && hasSlowPause,
		tooAggressive: totalSec > 0 && retentionRatio < options.minRetentionRatio,
	};
}
