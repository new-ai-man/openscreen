// Shared speech-cleanup lexicon and token normalisation for the edit plan and the
// transcript cleanup. Pure string helpers: no document types, so both modules can
// import them without a cycle.

/**
 * Conservative filler list: only tokens that are almost never content in either
 * language. Deliberately excludes ambiguous words such as "like", "so", "啊" or
 * "那个" — those are often real speech, and a cleaner that cuts them silently
 * would be worse than one that leaves them for the speaker to review.
 */
export const DEFAULT_FILLER_WORDS: readonly string[] = [
	"um",
	"uh",
	"umm",
	"erm",
	"er",
	"ah",
	"hmm",
	"mhm",
	"嗯",
	"呃",
	"额",
	"唔",
];

/** Lower-case, NFKC-normalised token without leading/trailing punctuation. */
export function normalizeWordToken(text: string): string {
	return text
		.normalize("NFKC")
		.toLowerCase()
		.replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, "")
		.trim();
}

/** The normalised filler set for a caller's override, or the default list. */
export function fillerSet(fillers?: readonly string[]): ReadonlySet<string> {
	const source = fillers ?? DEFAULT_FILLER_WORDS;
	return new Set(source.map((word) => normalizeWordToken(word)).filter((word) => word.length > 0));
}

export function isFillerWord(text: string, fillers: ReadonlySet<string>): boolean {
	const token = normalizeWordToken(text);
	return token.length > 0 && fillers.has(token);
}

/** Words that end a sentence for the chapter splitter and the casing fixer. */
export const SENTENCE_END = /[.!?…。！？]["'”’」』）)\]]*\s*$/u;
