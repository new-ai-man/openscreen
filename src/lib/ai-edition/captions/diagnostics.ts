// Deterministic proofreading diagnostics for a transcript (Oil Studio parity):
// what the mechanical clean-up would still flag, plus term consistency and caption
// layout warnings. Pure; never mutates the transcript.

import type { CaptionSegment } from "@/lib/captioning/transcribe";
import { transcriptForAsset } from "../document/cuts";
import { fillerSet, isFillerWord, normalizeWordToken } from "../edit-plan/lexicon";
import type { AxcutDocument, AxcutTranscript } from "../schema";
import { captionLinesForAsset } from "./cues";
import { getCaptionSettings } from "./settings";
import { getCaptionTranslations } from "./translations";

export interface DiagnosticWord {
	wordId: string;
	text: string;
	startSec: number;
}

export interface InconsistentTerm {
	term: string;
	variants: string[];
}

export interface LayoutWarning {
	startSec: number;
	endSec: number;
	text: string;
	reason: "long" | "fast";
}

export interface OverlappingCuePair {
	startSec: number;
	endSec: number;
	textA: string;
	textB: string;
}

export interface GlossaryMatch {
	term: string;
	count: number;
}

export interface CaptionDiagnostics {
	splitWords: number;
	residualFillers: DiagnosticWord[];
	repeatedWords: DiagnosticWord[];
	inconsistentTerms: InconsistentTerm[];
	layoutWarnings: LayoutWarning[];
	overlappingCues: OverlappingCuePair[];
	glossaryMatches: GlossaryMatch[];
	suggestedTerms: Array<{ term: string; count: number }>;
	totalIssues: number;
}

export interface DiagnoseOptions {
	/** The project's vocabulary prompt (comma/newline separated terms). */
	vocabulary?: string;
	/** Caption lines to inspect for layout/overlap; omitted skips those checks. */
	lines?: readonly CaptionSegment[];
}

function splitWordCount(words: readonly AxcutTranscript["words"][number][]): number {
	let count = 0;
	for (let i = 0; i < words.length - 1; i++) {
		const prev = words[i];
		const next = words[i + 1];
		if (prev.source === "synth" || next.source === "synth") continue;
		if (next.segmentId !== prev.segmentId) continue;
		const trimmed = prev.text.trimEnd();
		if (!/[-\u2010\u2011]$/u.test(trimmed)) continue;
		if (
			!/^[a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(next.text.trimStart())
		) {
			continue;
		}
		count += 1;
	}
	return count;
}

function collectRepeatedWords(
	words: readonly AxcutTranscript["words"][number][],
): DiagnosticWord[] {
	const found: DiagnosticWord[] = [];
	let previous: { segmentId: string; token: string } | null = null;
	for (const word of words) {
		const token = word.source === "synth" ? "" : normalizeWordToken(word.text);
		if (token && previous && previous.segmentId === word.segmentId && previous.token === token) {
			found.push({ wordId: word.id, text: word.text, startSec: word.startSec });
			continue;
		}
		previous = { segmentId: word.segmentId, token };
	}
	return found;
}

function collectInconsistentTerms(
	words: readonly AxcutTranscript["words"][number][],
): InconsistentTerm[] {
	const forms = new Map<string, Map<string, number>>();
	for (const word of words) {
		if (word.source === "synth") continue;
		const token = word.text.trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
		if (token.length < 3 || !/^[\p{L}'’-]+$/u.test(token)) continue;
		if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(token)) continue;
		const lower = token.toLowerCase();
		const bucket = forms.get(lower) ?? new Map<string, number>();
		bucket.set(token, (bucket.get(token) ?? 0) + 1);
		forms.set(lower, bucket);
	}
	const out: InconsistentTerm[] = [];
	for (const [term, bucket] of forms) {
		if (bucket.size > 1) out.push({ term, variants: [...bucket.keys()].sort() });
	}
	return out.sort((a, b) => a.term.localeCompare(b.term)).slice(0, 20);
}

function lineIsWide(text: string): boolean {
	const compact = text.replace(/\s+/gu, "");
	const cjk = (compact.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? [])
		.length;
	const limit = cjk > compact.length * 0.4 ? 32 : 88;
	return compact.length > limit;
}

function inspectLines(lines: readonly CaptionSegment[]): {
	layoutWarnings: LayoutWarning[];
	overlappingCues: OverlappingCuePair[];
} {
	const layoutWarnings: LayoutWarning[] = [];
	const overlappingCues: OverlappingCuePair[] = [];
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const text = line.text.trim();
		if (!text) continue;
		if (lineIsWide(text)) {
			layoutWarnings.push({
				startSec: line.startSec,
				endSec: line.endSec,
				text,
				reason: "long",
			});
		}
		if (line.endSec - line.startSec < 0.7 && text.replace(/\s+/gu, "").length >= 12) {
			layoutWarnings.push({
				startSec: line.startSec,
				endSec: line.endSec,
				text,
				reason: "fast",
			});
		}
		if (i > 0) {
			const previous = lines[i - 1];
			if (line.startSec < previous.endSec - 0.02) {
				overlappingCues.push({
					startSec: line.startSec,
					endSec: Math.min(line.endSec, previous.endSec),
					textA: previous.text,
					textB: line.text,
				});
			}
		}
	}
	return {
		layoutWarnings: layoutWarnings.slice(0, 30),
		overlappingCues: overlappingCues.slice(0, 20),
	};
}

function parseVocabulary(vocabulary: string | undefined): string[] {
	if (!vocabulary) return [];
	return vocabulary
		.split(/[,，\n;；]+/u)
		.map((term) => term.trim())
		.filter((term) => term.length > 0);
}

/** Diagnose one transcript with no document context. */
export function diagnoseTranscript(
	transcript: AxcutTranscript,
	options: DiagnoseOptions = {},
): CaptionDiagnostics {
	const words = transcript.words;
	const fillers = fillerSet();
	const residualFillers = words
		.filter((word) => word.source !== "synth" && isFillerWord(word.text, fillers))
		.map((word) => ({ wordId: word.id, text: word.text, startSec: word.startSec }));
	const repeatedWords = collectRepeatedWords(words);
	const inconsistentTerms = collectInconsistentTerms(words);
	const { layoutWarnings, overlappingCues } = inspectLines(options.lines ?? []);

	const fullText = transcript.segments.map((segment) => segment.text).join(" ");
	const glossary = parseVocabulary(options.vocabulary);
	const glossaryMatches: GlossaryMatch[] = [];
	const glossaryLower = new Set<string>();
	for (const term of glossary) {
		const escaped = term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
		const count = (fullText.match(new RegExp(escaped, "giu")) ?? []).length;
		if (count > 0) {
			glossaryMatches.push({ term, count });
			glossaryLower.add(term.toLowerCase());
			for (const piece of term.toLowerCase().split(/\s+/u)) glossaryLower.add(piece);
		}
	}
	const termCounts = new Map<string, number>();
	for (const word of words) {
		if (word.source === "synth") continue;
		const token = word.text.trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
		if (token.length < 3 || !/^[\p{L}][\p{L}'’-]*$/u.test(token)) continue;
		if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u.test(token)) continue;
		const normalized = token.toLowerCase();
		if (glossaryLower.has(normalized)) continue;
		if (!/^[A-Z]/u.test(token)) continue;
		termCounts.set(normalized, (termCounts.get(normalized) ?? 0) + 1);
	}
	const suggestedTerms = [...termCounts.entries()]
		.filter(([, count]) => count >= 2)
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, 8)
		.map(([term, count]) => ({ term, count }));

	const splitWords = splitWordCount(words);
	const totalIssues =
		splitWords +
		residualFillers.length +
		repeatedWords.length +
		inconsistentTerms.length +
		layoutWarnings.length +
		overlappingCues.length;
	return {
		splitWords,
		residualFillers,
		repeatedWords,
		inconsistentTerms,
		layoutWarnings,
		overlappingCues,
		glossaryMatches,
		suggestedTerms,
		totalIssues,
	};
}

/** Diagnose a document's asset transcript, including its caption layout. */
export function diagnoseDocumentCaptions(
	document: AxcutDocument,
	assetId: string,
): CaptionDiagnostics | null {
	const transcript = transcriptForAsset(document, assetId);
	if (!transcript) return null;
	const settings = {
		...getCaptionSettings(document, 16 / 9),
		enabled: true,
		language: null,
	};
	const lines = captionLinesForAsset(transcript, settings, getCaptionTranslations(document));
	return diagnoseTranscript(transcript, {
		vocabulary: document.project.vocabulary,
		lines,
	});
}
