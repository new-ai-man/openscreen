import { getTeleprompterWords } from "./notesTeleprompter";

/** How far back a chunk may start matching: overlapping audio from the last chunk. */
export const FOLLOW_ALIGN_BACK_TOKENS = 24;
/**
 * How far ahead a short speech chunk may advance. The alignment has to tolerate a reader
 * whose cursor fell behind after a few misrecognised chunks; a window this size (~40
 * seconds of Chinese speech) lets the next clean chunk catch up again instead of sticking.
 */
export const FOLLOW_ALIGN_FORWARD_TOKENS = 240;

const MATCH_SCORE = 3;
const MISMATCH_SCORE = -1;
const GAP_SCORE = -1;

export interface FollowAlignmentResult {
	/** Index of the next script token to read; never moves backwards. */
	nextIndex: number;
	score: number;
	matched: number;
}

function normalizeToken(token: string): string {
	return token.toLowerCase();
}

/** Recognized speech split the same way the script is: CJK characters, Latin words. */
export function tokenizeFollowSpeech(transcript: string): string[] {
	return getTeleprompterWords(transcript).map(({ start, end }) =>
		normalizeToken(transcript.slice(start, end)),
	);
}

/**
 * Local alignment (Smith-Waterman) between one transcribed speech chunk and the script
 * around the current cursor. The reader follows the script in order, so the search is
 * bounded — a short window behind (overlap) and ahead (one chunk's worth of reading) —
 * and the cursor only ever moves forward. A weak alignment is ignored rather than jumping
 * on an accidental match.
 */
export function alignFollowTranscript(
	scriptTokens: readonly string[],
	transcript: string,
	cursorIndex: number,
): FollowAlignmentResult {
	const recognized = tokenizeFollowSpeech(transcript);
	const cursor = Math.min(scriptTokens.length, Math.max(0, cursorIndex));
	if (recognized.length === 0 || scriptTokens.length === 0) {
		return { nextIndex: cursor, score: 0, matched: 0 };
	}
	const windowStart = Math.max(0, cursor - FOLLOW_ALIGN_BACK_TOKENS);
	const windowEnd = Math.min(scriptTokens.length, cursor + FOLLOW_ALIGN_FORWARD_TOKENS);
	const scriptWindow = scriptTokens.slice(windowStart, windowEnd).map(normalizeToken);
	const rows = recognized.length;
	const cols = scriptWindow.length;
	if (rows === 0 || cols === 0) {
		return { nextIndex: cursor, score: 0, matched: 0 };
	}

	const scores: Int32Array[] = Array.from({ length: rows + 1 }, () => new Int32Array(cols + 1));
	const moves: Uint8Array[] = Array.from({ length: rows + 1 }, () => new Uint8Array(cols + 1));
	let bestScore = 0;
	let bestRow = 0;
	let bestCol = 0;

	for (let row = 1; row <= rows; row += 1) {
		for (let col = 1; col <= cols; col += 1) {
			const isMatch = recognized[row - 1] === scriptWindow[col - 1];
			const diagonal = scores[row - 1][col - 1] + (isMatch ? MATCH_SCORE : MISMATCH_SCORE);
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
			if (best > bestScore) {
				bestScore = best;
				bestRow = row;
				bestCol = col;
			}
		}
	}

	if (bestScore <= 0) {
		return { nextIndex: cursor, score: 0, matched: 0 };
	}

	let matched = 0;
	let row = bestRow;
	let col = bestCol;
	while (row > 0 && col > 0) {
		const move = moves[row][col];
		if (move === 0) {
			break;
		}
		if (move === 1) {
			if (recognized[row - 1] === scriptWindow[col - 1]) {
				matched += 1;
			}
			row -= 1;
			col -= 1;
		} else if (move === 2) {
			row -= 1;
		} else {
			col -= 1;
		}
	}

	// One exact token is enough for a 1-2 token chunk; longer chunks need two so an
	// isolated accidental character does not move the cursor, while a noisy short
	// Whisper result still advances the reading position.
	const required = Math.max(1, Math.min(2, Math.ceil(recognized.length * 0.35)));
	if (matched < required) {
		return { nextIndex: cursor, score: bestScore, matched };
	}

	// `bestCol` is the 1-based index of the last aligned script token inside the window,
	// so the next token to read is `windowStart + bestCol`.
	const nextIndex = Math.min(scriptTokens.length, windowStart + bestCol);
	return { nextIndex: Math.max(cursor, nextIndex), score: bestScore, matched };
}
