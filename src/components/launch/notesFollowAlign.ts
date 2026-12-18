import { pinyin } from "pinyin-pro";
import { getTeleprompterWords } from "./notesTeleprompter";

/** How far back a chunk may start matching: overlapping audio from the last chunk. */
export const FOLLOW_ALIGN_BACK_TOKENS = 24;
/**
 * How far ahead the first alignment pass looks. Normal reading always lands in this window;
 * when the reader fell further behind (or skipped far ahead), a second full-script recovery
 * pass takes over so a slow stretch can never lock the cursor out of the current speech.
 */
export const FOLLOW_ALIGN_FORWARD_TOKENS = 240;

const FOLLOW_BACKWARD_RECOVERY_TOKENS = 120;
const RECOVERY_MIN_MATCHED_TOKENS = 4;
const BACKWARD_MIN_MATCHED_TOKENS = 5;
const BACKWARD_MATCH_RATIO = 0.7;
/** Upcoming script tokens handed to Whisper as a decoder hint on each request. */
export const FOLLOW_PROMPT_TOKENS = 16;

const MATCH_SCORE = 3;
const PHONETIC_SCORE = 2;
const MISMATCH_SCORE = -1;
const GAP_SCORE = -1;

/**
 * Locality penalty: a match that starts this many tokens ahead of the cursor is treated as a
 * possible skip, not free. Without it a short coincidence on a repeated phrase later in the
 * script could win over the real match near the cursor and make the highlight jump.
 */
const FREE_SKIP_TOKENS = 6;
const JUMP_PENALTY_PER_TOKEN = 0.08;
const MAX_JUMP_PENALTY = 12;
/** A far-away match needs at least this many tokens before it is trusted as a skip. */
const MIN_FAR_MATCHED_TOKENS = 3;

const CJK_TOKEN_PATTERN = /^[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]$/;
const KANA_PATTERN = /[\u3040-\u30ff]/;
const HANGUL_PATTERN = /[\uac00-\ud7af]/;
const HAN_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const LATIN_PHONETIC_PATTERN = /^[a-z]{3,}$/;
const LATIN_WORD_PATTERN = /^[a-z0-9]+(?:['’][a-z0-9]+)*$/i;

export interface FollowRecognizedWord {
	text: string;
	/** Seconds relative to the audio window the recogniser transcribed. */
	startSec?: number;
	endSec?: number;
}

export interface FollowAlignmentMatch {
	/** Script token index (global). */
	scriptIndex: number;
	/** Recognized token index. */
	recognizedIndex: number;
	/** True for an exact match; false when the tokens only matched phonetically. */
	exact: boolean;
	startSec?: number;
	endSec?: number;
}

export interface FollowAlignmentResult {
	/** Index of the next script token to read. */
	nextIndex: number;
	/** Script index where the accepted alignment starts (equals the cursor when nothing advanced). */
	originIndex: number;
	score: number;
	matched: number;
	/** Matched script tokens in reading order (empty when nothing was aligned). */
	matches: FollowAlignmentMatch[];
}

function normalizeToken(token: string): string {
	return token.normalize("NFKC").toLowerCase();
}

/** Recognized speech split the same way the script is: CJK characters, Latin words. */
export function tokenizeFollowSpeech(transcript: string): string[] {
	return getTeleprompterWords(transcript).map(({ start, end }) =>
		normalizeToken(transcript.slice(start, end)),
	);
}

function isCjkToken(token: string): boolean {
	return token.length === 1 && CJK_TOKEN_PATTERN.test(token);
}

/**
 * Language hint taken from the script itself so the first short audio window is not
 * language-detected from a fraction of a phrase and then locked to the wrong language.
 * Only scripts with unmistakable writing systems are classified; Latin scripts stay on
 * Whisper's auto-detection because they share too many letters.
 */
export function detectScriptLanguage(tokens: readonly string[]): string | undefined {
	let han = 0;
	let kana = 0;
	let hangul = 0;
	let latin = 0;
	for (const token of tokens.slice(0, 200)) {
		if (KANA_PATTERN.test(token)) {
			kana += 1;
		} else if (HANGUL_PATTERN.test(token)) {
			hangul += 1;
		} else if (HAN_PATTERN.test(token)) {
			han += 1;
		} else if (LATIN_WORD_PATTERN.test(token)) {
			latin += 1;
		}
	}
	if (kana > 0 && (latin === 0 || kana + han >= latin * 2)) {
		return "ja";
	}
	if (hangul > 0 && (latin === 0 || hangul + han >= latin * 2)) {
		return "ko";
	}
	if (han > 0 && (latin === 0 || han >= latin * 2)) {
		return "zh";
	}
	return undefined;
}

/**
 * Lightweight Soundex for Latin words: catches ASR substitutions of similar-sounding words
 * ("their"/"there"). Short words are excluded — their four-letter Soundex code collides too
 * easily to be useful.
 */
function latinPhoneticKey(word: string): string {
	if (!LATIN_PHONETIC_PATTERN.test(word)) {
		return "";
	}
	const codes: Record<string, string> = {
		b: "1",
		f: "1",
		p: "1",
		v: "1",
		c: "2",
		g: "2",
		j: "2",
		k: "2",
		q: "2",
		s: "2",
		x: "2",
		z: "2",
		d: "3",
		t: "3",
		l: "4",
		m: "5",
		n: "5",
		r: "6",
	};
	let code = "";
	let previousCode = codes[word[0]] ?? "";
	for (let index = 1; index < word.length; index += 1) {
		const currentCode = codes[word[index]] ?? "";
		if (currentCode && currentCode !== previousCode) {
			code += currentCode;
		}
		previousCode = currentCode;
	}
	return `${word[0]}${code}000`.slice(0, 4);
}

/**
 * Phonetic keys for a token list. Contiguous CJK characters are read together so polyphones
 * use their phrase context (`了` after `开始` reads `le`, not `liao`); Latin words get a
 * Soundex key. Keys are only used when the exact token comparison already failed.
 */
export function getFollowPhoneticKeys(tokens: readonly string[]): string[] {
	const keys = new Array<string>(tokens.length).fill("");
	let index = 0;
	while (index < tokens.length) {
		if (!isCjkToken(tokens[index])) {
			keys[index] = latinPhoneticKey(tokens[index]);
			index += 1;
			continue;
		}
		let runEnd = index;
		while (runEnd < tokens.length && isCjkToken(tokens[runEnd])) {
			runEnd += 1;
		}
		const run = tokens.slice(index, runEnd).join("");
		let readings: string[] = [];
		try {
			const result = pinyin(run, { toneType: "none", type: "array" });
			readings = Array.isArray(result) ? result : [String(result)];
		} catch {
			readings = [];
		}
		if (readings.length === run.length) {
			for (let offset = 0; offset < run.length; offset += 1) {
				keys[index + offset] = readings[offset].toLowerCase();
			}
		} else {
			for (let offset = index; offset < runEnd; offset += 1) {
				try {
					const reading = pinyin(tokens[offset], { toneType: "none" });
					keys[offset] = typeof reading === "string" ? reading.toLowerCase() : "";
				} catch {
					keys[offset] = "";
				}
			}
		}
		index = runEnd;
	}
	return keys;
}

function tokenMatchScore(
	recognizedToken: string,
	recognizedKey: string,
	scriptToken: string,
	scriptKey: string,
): number {
	if (recognizedToken === scriptToken) {
		return MATCH_SCORE;
	}
	if (recognizedKey && recognizedKey === scriptKey) {
		const cjkPair = isCjkToken(recognizedToken) && isCjkToken(scriptToken);
		const latinPair =
			LATIN_PHONETIC_PATTERN.test(recognizedToken) && LATIN_PHONETIC_PATTERN.test(scriptToken);
		if (cjkPair || latinPair) {
			return PHONETIC_SCORE;
		}
	}
	return MISMATCH_SCORE;
}

function emptyResult(cursor: number): FollowAlignmentResult {
	return { nextIndex: cursor, originIndex: cursor, score: 0, matched: 0, matches: [] };
}

/**
 * Upcoming script text passed to Whisper as its initial-prompt glossary. Chinese homophones
 * and domain terms are where short rolling windows fail most, and biasing the decoder toward
 * the words the reader is about to say markedly improves character accuracy. Empty when the
 * cursor is already past the script.
 */
export function buildFollowPrompt(tokens: readonly string[], cursorIndex: number): string {
	const start = Math.max(0, Math.min(tokens.length, cursorIndex));
	const slice = tokens.slice(start, start + FOLLOW_PROMPT_TOKENS);
	let prompt = "";
	let previousLatin = false;
	for (const token of slice) {
		const latin = /^[A-Za-z0-9]/.test(token);
		if (prompt && (latin || previousLatin)) {
			prompt += " ";
		}
		prompt += token;
		previousLatin = latin;
	}
	return prompt;
}

interface LocalWindowAlignment {
	nextIndex: number;
	originIndex: number;
	score: number;
	matched: number;
	matches: FollowAlignmentMatch[];
}

/**
 * First pass looks only this far ahead with a steep locality penalty. It protects repeated
 * paragraphs from stealing the match: while the reader is still on an earlier copy, a later
 * identical copy lies outside the near window or loses heavily to the real match nearby.
 * Only when the near pass finds nothing do the wider recovery passes run.
 */
export const FOLLOW_ALIGN_NEAR_TOKENS = 80;

const NEAR_JUMP_PENALTY_PER_TOKEN = 0.35;
const NEAR_MAX_JUMP_PENALTY = 18;

interface LocalWindowInput {
	windowStart: number;
	scriptWindow: readonly string[];
	scriptKeys: readonly string[];
	recognized: readonly string[];
	recognizedKeys: readonly string[];
	recognizedWords: readonly FollowRecognizedWord[];
	cursor: number;
	endpointMode: "ahead" | "behind";
	preferLatest: boolean;
	strictLocality?: boolean;
}

function alignInWindow(input: LocalWindowInput): LocalWindowAlignment | null {
	const {
		windowStart,
		scriptWindow,
		scriptKeys,
		recognized,
		recognizedKeys,
		recognizedWords,
		cursor,
		endpointMode,
		preferLatest,
		strictLocality = false,
	} = input;
	const rows = recognized.length;
	const cols = scriptWindow.length;
	if (rows === 0 || cols === 0) {
		return null;
	}

	const scores: Int32Array[] = Array.from({ length: rows + 1 }, () => new Int32Array(cols + 1));
	const matchedCounts: Int32Array[] = Array.from(
		{ length: rows + 1 },
		() => new Int32Array(cols + 1),
	);
	const origins: Int32Array[] = Array.from({ length: rows + 1 }, () => new Int32Array(cols + 1));
	const moves: Uint8Array[] = Array.from({ length: rows + 1 }, () => new Uint8Array(cols + 1));

	let bestAdjusted = 0;
	let bestRawScore = 0;
	let bestRow = 0;
	let bestCol = 0;

	for (let row = 1; row <= rows; row += 1) {
		for (let col = 1; col <= cols; col += 1) {
			const substitution = tokenMatchScore(
				recognized[row - 1],
				recognizedKeys[row - 1],
				scriptWindow[col - 1],
				scriptKeys[col - 1],
			);
			const diagonal = scores[row - 1][col - 1] + substitution;
			const up = scores[row - 1][col] + GAP_SCORE;
			const left = scores[row][col - 1] + GAP_SCORE;
			let best = 0;
			let move = 0; // 0 = stop, 1 = diagonal, 2 = up, 3 = left
			if (diagonal > best) {
				best = diagonal;
				move = 1;
			}
			if (up > best) {
				best = up;
				move = 2;
			}
			if (left > best) {
				best = left;
				move = 3;
			}
			scores[row][col] = best;
			moves[row][col] = move;
			if (best <= 0) {
				matchedCounts[row][col] = 0;
				origins[row][col] = col;
				continue;
			}
			if (move === 1) {
				matchedCounts[row][col] = matchedCounts[row - 1][col - 1] + (substitution > 0 ? 1 : 0);
				origins[row][col] = scores[row - 1][col - 1] === 0 ? col : origins[row - 1][col - 1];
			} else if (move === 2) {
				matchedCounts[row][col] = matchedCounts[row - 1][col];
				origins[row][col] = origins[row - 1][col];
			} else {
				matchedCounts[row][col] = matchedCounts[row][col - 1];
				origins[row][col] = origins[row][col - 1];
			}

			// Only a real match can be an endpoint: trailing mismatches/gaps do not tell us
			// that the reader actually spoke the next script token.
			if (move !== 1 || substitution <= 0) {
				continue;
			}
			const endpoint = windowStart + col;
			if (endpointMode === "ahead" ? endpoint <= cursor : endpoint >= cursor) {
				continue;
			}
			const originIndex = windowStart + (origins[row][col] - 1);
			const penalty =
				endpointMode === "ahead"
					? Math.min(
							strictLocality ? NEAR_MAX_JUMP_PENALTY : MAX_JUMP_PENALTY,
							Math.max(0, originIndex - cursor - FREE_SKIP_TOKENS) *
								(strictLocality ? NEAR_JUMP_PENALTY_PER_TOKEN : JUMP_PENALTY_PER_TOKEN),
						)
					: 0;
			const adjusted = best - penalty;
			if (adjusted <= 0) {
				continue;
			}
			const preferred = preferLatest
				? endpoint > windowStart + bestCol
				: endpoint < windowStart + bestCol;
			if (adjusted > bestAdjusted || (adjusted === bestAdjusted && preferred)) {
				bestAdjusted = adjusted;
				bestRawScore = best;
				bestRow = row;
				bestCol = col;
			}
		}
	}

	if (bestRow === 0 || bestCol === 0) {
		return null;
	}

	const matches: FollowAlignmentMatch[] = [];
	let row = bestRow;
	let col = bestCol;
	while (row > 0 && col > 0) {
		const move = moves[row][col];
		if (move === 0) {
			break;
		}
		if (move === 1) {
			const substitution = tokenMatchScore(
				recognized[row - 1],
				recognizedKeys[row - 1],
				scriptWindow[col - 1],
				scriptKeys[col - 1],
			);
			if (substitution > 0) {
				const word = recognizedWords[row - 1];
				matches.push({
					scriptIndex: windowStart + (col - 1),
					recognizedIndex: row - 1,
					exact: substitution === MATCH_SCORE,
					startSec: word.startSec,
					endSec: word.endSec,
				});
			}
			row -= 1;
			col -= 1;
		} else if (move === 2) {
			row -= 1;
		} else {
			col -= 1;
		}
	}
	matches.reverse();

	return {
		nextIndex: windowStart + bestCol,
		originIndex: windowStart + (origins[bestRow][bestCol] - 1),
		score: bestRawScore,
		matched: matchedCounts[bestRow][bestCol],
		matches,
	};
}

/**
 * Align recognized speech tokens (with optional word timings) to the script around the
 * cursor using Smith-Waterman scoring extended with:
 * - phonetic matching (pinyin for CJK, Soundex for Latin) at a lower score than exact text;
 * - a locality penalty on how far ahead an alignment starts, so a repeated phrase later in
 *   the script cannot outscore the real match near the cursor;
 * - a bounded primary pass, a full-script recovery pass when the reader fell further behind,
 *   and a conservative backward correction when the cursor ran ahead of the reader;
 * - endpoints must land on a match and strictly cross the cursor (in the chosen direction).
 */
export function alignFollowWords(
	scriptTokens: readonly string[],
	recognizedWords: readonly FollowRecognizedWord[],
	cursorIndex: number,
): FollowAlignmentResult {
	const cursor = Math.min(scriptTokens.length, Math.max(0, cursorIndex));
	if (recognizedWords.length === 0 || scriptTokens.length === 0) {
		return emptyResult(cursor);
	}

	const normalizedScript = scriptTokens.map(normalizeToken);
	const recognized = recognizedWords.map((word) => normalizeToken(word.text));
	if (recognized.length === 0) {
		return emptyResult(cursor);
	}
	const recognizedKeys = getFollowPhoneticKeys(recognized);
	const rows = recognized.length;

	const makeWindow = (start: number, end: number) => {
		const scriptWindow = normalizedScript.slice(start, end);
		return {
			windowStart: start,
			scriptWindow,
			scriptKeys: getFollowPhoneticKeys(scriptWindow),
			recognized,
			recognizedKeys,
			recognizedWords,
			cursor,
		};
	};
	const toResult = (alignment: LocalWindowAlignment): FollowAlignmentResult => ({
		nextIndex: Math.min(scriptTokens.length, alignment.nextIndex),
		originIndex: alignment.originIndex,
		score: alignment.score,
		matched: alignment.matched,
		matches: alignment.matches,
	});

	// A 1-2 token chunk may legitimately contain a single match; longer chunks need a
	// minimum share of matches so an accidental character in noise does not move the cursor.
	const baseRequired = rows <= 2 ? 1 : Math.max(2, Math.ceil(rows * 0.3));
	const acceptableForward = (alignment: LocalWindowAlignment | null, minimum: number) => {
		if (!alignment) {
			return false;
		}
		const required = Math.max(baseRequired, minimum);
		if (alignment.matched < required) {
			return false;
		}
		const skipped = alignment.originIndex > cursor + FREE_SKIP_TOKENS;
		if (skipped && alignment.matched < Math.max(MIN_FAR_MATCHED_TOKENS, minimum)) {
			return false;
		}
		return true;
	};

	const primaryStart = Math.max(0, cursor - FOLLOW_ALIGN_BACK_TOKENS);
	const nearEnd = Math.min(scriptTokens.length, cursor + FOLLOW_ALIGN_NEAR_TOKENS);
	const near = alignInWindow({
		...makeWindow(primaryStart, nearEnd),
		endpointMode: "ahead",
		preferLatest: false,
		strictLocality: true,
	});
	if (acceptableForward(near, 0) && near) {
		return toResult(near);
	}

	const primaryEnd = Math.min(scriptTokens.length, cursor + FOLLOW_ALIGN_FORWARD_TOKENS);
	if (nearEnd < primaryEnd) {
		const primary = alignInWindow({
			...makeWindow(primaryStart, primaryEnd),
			endpointMode: "ahead",
			preferLatest: false,
		});
		if (acceptableForward(primary, 0) && primary) {
			return toResult(primary);
		}
	}

	if (primaryEnd < scriptTokens.length) {
		const recovery = alignInWindow({
			...makeWindow(primaryStart, scriptTokens.length),
			endpointMode: "ahead",
			preferLatest: false,
		});
		if (acceptableForward(recovery, RECOVERY_MIN_MATCHED_TOKENS) && recovery) {
			return toResult(recovery);
		}
	}

	// Strong evidence that the reader is actually behind the cursor: correct it rather than
	// leaving an earlier bad jump unrecoverable.
	const backwardStart = Math.max(0, cursor - FOLLOW_BACKWARD_RECOVERY_TOKENS);
	if (backwardStart < cursor) {
		const backward = alignInWindow({
			...makeWindow(backwardStart, cursor),
			endpointMode: "behind",
			preferLatest: true,
		});
		if (backward) {
			const needed = Math.max(BACKWARD_MIN_MATCHED_TOKENS, Math.ceil(rows * BACKWARD_MATCH_RATIO));
			if (backward.matched >= needed) {
				return {
					nextIndex: Math.max(0, Math.min(scriptTokens.length, backward.nextIndex)),
					originIndex: backward.originIndex,
					score: backward.score,
					matched: backward.matched,
					matches: backward.matches,
				};
			}
		}
	}

	return emptyResult(cursor);
}

/** Convenience wrapper used by callers that only have a transcript string. */
export function alignFollowTranscript(
	scriptTokens: readonly string[],
	transcript: string,
	cursorIndex: number,
): FollowAlignmentResult {
	const recognized = tokenizeFollowSpeech(transcript).map((text) => ({ text }));
	return alignFollowWords(scriptTokens, recognized, cursorIndex);
}

/**
 * Speaking rate in script tokens per second, from the matched words' recogniser timings.
 * Returns null when the chunk carries no usable word timings (old helpers, phrase-only
 * fallbacks), leaving the caller's previous estimate untouched.
 */
export function estimateFollowRate(
	matches: readonly FollowAlignmentMatch[],
	fromIndex: number,
): number | null {
	let count = 0;
	let firstStart = Number.POSITIVE_INFINITY;
	let lastEnd = Number.NEGATIVE_INFINITY;
	for (const match of matches) {
		if (match.scriptIndex < fromIndex) {
			continue;
		}
		if (typeof match.startSec !== "number" || typeof match.endSec !== "number") {
			continue;
		}
		if (!Number.isFinite(match.startSec) || !Number.isFinite(match.endSec)) {
			continue;
		}
		count += 1;
		firstStart = Math.min(firstStart, match.startSec);
		lastEnd = Math.max(lastEnd, match.endSec);
	}
	if (count < 2) {
		return null;
	}
	const span = lastEnd - firstStart;
	if (!(span > 0.05)) {
		return null;
	}
	return Math.min(14, Math.max(2, count / span));
}

/** A forward jump larger than this must be confirmed by a second recognition result. */
export const FOLLOW_CONFIRM_JUMP_TOKENS = 12;
export const FOLLOW_CONFIRM_WINDOW_MS = 2_200;
export const FOLLOW_CONFIRM_TOLERANCE_TOKENS = 4;
export const FOLLOW_BACKWARD_COOLDOWN_MS = 2_500;

export interface FollowStabilityGate {
	pendingTarget: number | null;
	pendingAt: number;
	backwardCooldownUntil: number;
}

/**
 * Hysteresis for cursor moves that a single bad/misread chunk could trigger:
 * - large forward jumps and backward corrections need two consecutive results pointing at
 *   roughly the same place before being committed;
 * - after a confirmed backward correction, further backward corrections are blocked briefly
 *   so repeated script content cannot bounce the cursor back and forth.
 * Normal small forward advances commit immediately.
 */
export function createFollowStabilityGate(): FollowStabilityGate {
	return { pendingTarget: null, pendingAt: 0, backwardCooldownUntil: 0 };
}

export function clearPendingFollowTarget(gate: FollowStabilityGate): void {
	gate.pendingTarget = null;
	gate.pendingAt = 0;
}

export function acceptFollowTarget(
	gate: FollowStabilityGate,
	current: number,
	proposed: number,
	now: number,
): boolean {
	if (proposed === current) {
		return false;
	}
	const matchesPending =
		gate.pendingTarget !== null &&
		Math.abs(gate.pendingTarget - proposed) <= FOLLOW_CONFIRM_TOLERANCE_TOKENS &&
		now - gate.pendingAt <= FOLLOW_CONFIRM_WINDOW_MS;
	if (proposed < current) {
		if (now < gate.backwardCooldownUntil) {
			clearPendingFollowTarget(gate);
			return false;
		}
		if (matchesPending) {
			clearPendingFollowTarget(gate);
			gate.backwardCooldownUntil = now + FOLLOW_BACKWARD_COOLDOWN_MS;
			return true;
		}
		gate.pendingTarget = proposed;
		gate.pendingAt = now;
		return false;
	}
	if (proposed - current <= FOLLOW_CONFIRM_JUMP_TOKENS) {
		clearPendingFollowTarget(gate);
		return true;
	}
	if (matchesPending) {
		clearPendingFollowTarget(gate);
		return true;
	}
	gate.pendingTarget = proposed;
	gate.pendingAt = now;
	return false;
}
