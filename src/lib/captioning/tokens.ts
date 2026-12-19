// Tokenization shared by transcripts and caption line layout. Keeping this module
// dependency-free lets the renderer, the editor's queue and the CLI all agree on
// what one "word" is — for Chinese, Japanese and Korean there are no spaces to split on.

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const OPENING_PUNCTUATION = new Set([
	"(",
	"[",
	"{",
	"<",
	"\u2018",
	"\u201c",
	"\u3008",
	"\u300a",
	"\u300c",
	"\u300e",
	"\u3010",
	"\u3014",
	"\u3016",
	"\u3018",
	"\u301a",
	"\u301d",
	"\uff08",
	"\uff3b",
	"\uff5b",
]);

export function isCjkChar(ch: string): boolean {
	return CJK_CHAR_RE.test(ch);
}

export function containsCjk(text: string): boolean {
	for (const ch of text) {
		if (isCjkChar(ch)) return true;
	}
	return false;
}

/**
 * Split one transcript segment into display words. Latin runs stay whole words;
 * each CJK character is its own token, with trailing punctuation attached and
 * opening quotes carried onto the character they open.
 */
export function tokenizeCaptionText(text: string): string[] {
	const tokens: string[] = [];
	let latin = "";
	let prefix = "";
	const flushLatin = () => {
		if (!latin) return;
		tokens.push(prefix + latin);
		latin = "";
		prefix = "";
	};

	for (const ch of text.trim()) {
		if (/\s/.test(ch)) {
			flushLatin();
			if (prefix) {
				if (tokens.length > 0) tokens[tokens.length - 1] += prefix;
				else tokens.push(prefix);
				prefix = "";
			}
			continue;
		}
		if (isCjkChar(ch)) {
			flushLatin();
			tokens.push(prefix + ch);
			prefix = "";
		} else if (WORD_CHAR_RE.test(ch)) {
			latin += ch;
		} else if (OPENING_PUNCTUATION.has(ch)) {
			if (latin) latin += ch;
			else prefix += ch;
		} else if (latin) {
			latin += ch;
		} else if (tokens.length > 0) {
			tokens[tokens.length - 1] += ch;
		} else {
			prefix += ch;
		}
	}
	flushLatin();
	if (prefix) {
		if (tokens.length > 0) tokens[tokens.length - 1] += prefix;
		else tokens.push(prefix);
	}
	return tokens.filter((token) => token.trim().length > 0);
}

/**
 * Layout slots one token occupies. A Latin word counts as 2 slots and one CJK
 * character as 1, so the same "2–7 words per line" setting gives ~4–14 Chinese
 * characters per line and keeps the existing English layout unchanged.
 */
export function captionTokenWeight(token: string): number {
	let cjk = 0;
	for (const ch of token) {
		if (isCjkChar(ch)) cjk++;
	}
	return cjk > 0 ? cjk : 2;
}

/** Join caption tokens the way the language writes them: no spaces between CJK tokens. */
export function joinCaptionTokens(tokens: readonly string[]): string {
	let out = "";
	let previous = "";
	for (const raw of tokens) {
		const token = raw.trim();
		if (!token) continue;
		if (!out) {
			out = token;
			previous = token;
			continue;
		}
		const needsSpace = !containsCjk(previous) && !containsCjk(token);
		out += (needsSpace ? " " : "") + token;
		previous = token;
	}
	return out;
}
