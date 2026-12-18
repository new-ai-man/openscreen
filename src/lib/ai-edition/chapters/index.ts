// Chapter markers for the exported video (Oil Studio parity). `startSec` is on the
// EXPORTED programme's clock — the same clock `subtitleCuesForExport` and the MP4
// chapter track use (trims skipped, speed regions applied), not the editor ruler.
// Pure: no store, no renderer, no IO.

import { createId } from "../document/ids";
import { projectRawTimelineSecToPlayback, readSpeedRegions } from "../document/timeline";
import { joinSegmentText } from "../document/transcript";
import { SENTENCE_END } from "../edit-plan/lexicon";
import type { AxcutChapter, AxcutDocument } from "../schema";
import { removedRawSpans, subtractRemoved } from "../timeline/programme-time";

export const CHAPTER_TITLE_MAX_CHARS = 80;
export const MAX_CHAPTERS = 50;
export const DEFAULT_TARGET_CHAPTER_SEC = 45;
export const DEFAULT_MIN_CHAPTER_SEC = 15;
export const DEFAULT_MAX_PROPOSED_CHAPTERS = 20;

export interface ChapterDraft {
	title: string;
	startSec: number;
}

export interface ProposedChapter extends ChapterDraft {
	/** Output second where the next chapter starts (or the programme ends). */
	endSec: number;
	/** How the title was picked: "first-words" now; the model may rewrite it. */
	titleSource: "first-words";
}

export interface ProposeChaptersOptions {
	/** Aim for a new chapter about this far apart (output seconds). */
	targetChapterSec?: number;
	/** Never start another chapter sooner than this after the previous one. */
	minChapterSec?: number;
	maxChapters?: number;
}

/** Output-seconds length of the film: where the last kept frame of the last clip lands. */
export function programmeDurationSec(document: AxcutDocument): number {
	const { clips, trimRanges } = document.timeline;
	if (clips.length === 0) return 0;
	const lastRawEnd = clips.reduce((max, clip) => {
		const len = (clip.sourceEndSec ?? clip.sourceStartSec) - clip.sourceStartSec;
		const end = clip.timelineEndSec ?? clip.timelineStartSec + Math.max(0, len);
		return Math.max(max, end);
	}, 0);
	if (lastRawEnd <= 0) return 0;
	return Math.max(
		0,
		projectRawTimelineSecToPlayback(clips, trimRanges, lastRawEnd, readSpeedRegions(document)),
	);
}

/** Stored chapters in playback order; empty when the document has none. */
export function chaptersForDocument(document: AxcutDocument): AxcutChapter[] {
	return [...(document.chapters ?? [])].sort((a, b) => a.startSec - b.startSec);
}

function roundMs(sec: number): number {
	return Math.round(sec * 1000) / 1000;
}

interface SpokenWord {
	text: string;
	outputStartSec: number;
	outputEndSec: number;
}

/** Every kept spoken word on the export clock, in playback order. */
function spokenWordsOnExportClock(document: AxcutDocument): SpokenWord[] {
	const { clips, trimRanges } = document.timeline;
	const speed = readSpeedRegions(document);
	const removed = removedRawSpans(clips, trimRanges);
	const ordered = [...clips].sort((a, b) => a.timelineStartSec - b.timelineStartSec);
	const out: SpokenWord[] = [];
	for (const clip of ordered) {
		const transcript =
			document.transcripts.find((t) => t.assetId === clip.assetId) ??
			(document.transcript?.assetId === clip.assetId ? document.transcript : null);
		if (!transcript) continue;
		const clipEnd = clip.sourceEndSec ?? transcript.words.at(-1)?.endSec ?? clip.sourceStartSec;
		for (const word of transcript.words) {
			if (word.source === "synth") continue;
			if (word.startSec < clip.sourceStartSec || word.endSec > clipEnd) continue;
			if (word.endSec <= word.startSec) continue;
			const rulerStart = clip.timelineStartSec + (word.startSec - clip.sourceStartSec);
			const rulerEnd = clip.timelineStartSec + (word.endSec - clip.sourceStartSec);
			const kept = subtractRemoved(rulerStart, rulerEnd, removed);
			if (kept.length === 0) continue;
			const mappedStart = projectRawTimelineSecToPlayback(
				clips,
				trimRanges,
				kept[0].startSec,
				speed,
			);
			const lastKept = kept[kept.length - 1];
			const mappedEnd = projectRawTimelineSecToPlayback(clips, trimRanges, lastKept.endSec, speed);
			if (mappedEnd - mappedStart < 0.02) continue;
			const text = word.text.trim();
			if (!text) continue;
			out.push({ text, outputStartSec: mappedStart, outputEndSec: mappedEnd });
		}
	}
	return out.sort((a, b) => a.outputStartSec - b.outputStartSec);
}

/** A short chapter title from the words that open the chapter. */
export function chapterTitleFromText(text: string): string {
	const cleaned = text
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[,.;:，。；：、\s]+$/u, "");
	if (!cleaned) return "";
	const hasCjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cleaned);
	const limit = hasCjk ? 24 : 48;
	const chars = [...cleaned];
	return chars.length <= limit ? cleaned : `${chars.slice(0, limit).join("").trimEnd()}…`;
}

/**
 * Propose chapter boundaries from the spoken transcript: splits at a pause after
 * at least `targetChapterSec` (or hard at 1.5× target), never closer than
 * `minChapterSec`, first chapter always at 0. Returns [] when the programme is
 * too short to split (shorter than two minimum chapters) or has no spoken words.
 */
export function proposeChapters(
	document: AxcutDocument,
	options: ProposeChaptersOptions = {},
): ProposedChapter[] {
	const target = Math.max(
		options.targetChapterSec ?? DEFAULT_TARGET_CHAPTER_SEC,
		options.minChapterSec ?? DEFAULT_MIN_CHAPTER_SEC,
	);
	const minLen = Math.max(1, options.minChapterSec ?? DEFAULT_MIN_CHAPTER_SEC);
	const maxChapters = Math.max(1, options.maxChapters ?? DEFAULT_MAX_PROPOSED_CHAPTERS);
	const duration = programmeDurationSec(document);
	const words = spokenWordsOnExportClock(document);
	if (duration < minLen * 2 || words.length === 0) return [];

	const groups: SpokenWord[][] = [[words[0]]];
	let chapterStart = 0;
	let current = groups[0];
	for (let i = 1; i < words.length; i++) {
		const prev = words[i - 1];
		const word = words[i];
		const elapsed = word.outputStartSec - chapterStart;
		const pause = word.outputStartSec - prev.outputEndSec;
		const sentenceEnded = SENTENCE_END.test(prev.text);
		const wantsBreak =
			groups.length < maxChapters &&
			elapsed >= minLen &&
			(elapsed >= target * 1.5 ||
				(elapsed >= target && pause >= 0.25) ||
				(sentenceEnded && pause >= 0.5));
		if (wantsBreak) {
			groups.push([word]);
			current = groups[groups.length - 1];
			chapterStart = word.outputStartSec;
		} else {
			current.push(word);
		}
	}

	// A trailing chapter shorter than the minimum folds into the previous one.
	if (groups.length > 1) {
		const lastGroup = groups[groups.length - 1];
		const lastStart = lastGroup[0].outputStartSec;
		if (duration - lastStart < minLen) {
			const tail = groups.pop();
			if (tail) groups[groups.length - 1].push(...tail);
		}
	}
	if (groups.length < 2) return [];

	const chapters: ProposedChapter[] = groups.map((group, index) => ({
		title:
			chapterTitleFromText(joinSegmentText(group.map((word) => word.text))) ||
			`Chapter ${index + 1}`,
		startSec: roundMs(group[0].outputStartSec),
		endSec: roundMs(index + 1 < groups.length ? groups[index + 1][0].outputStartSec : duration),
		titleSource: "first-words",
	}));
	// The first chapter always covers from the start of the film.
	chapters[0].startSec = 0;
	return chapters;
}

/**
 * Validate and normalise chapter drafts into stored chapters: titles trimmed,
 * starts sorted, ids minted. Rejects empty titles, over-long titles, out-of-range
 * starts and duplicate start times, so a caller never has to guess which entry
 * was dropped.
 */
export function validateChapterDrafts(
	drafts: ReadonlyArray<{ title: string; startSec: number }>,
	durationSec: number,
): { ok: true; chapters: AxcutChapter[] } | { ok: false; error: string } {
	if (drafts.length > MAX_CHAPTERS) {
		return {
			ok: false,
			error: `At most ${MAX_CHAPTERS} chapters are supported (got ${drafts.length}).`,
		};
	}
	const cleaned: ChapterDraft[] = [];
	for (const [index, draft] of drafts.entries()) {
		const title = draft.title.trim();
		if (!title) {
			return { ok: false, error: `Chapter ${index + 1} has an empty title.` };
		}
		if ([...title].length > CHAPTER_TITLE_MAX_CHARS) {
			return {
				ok: false,
				error: `Chapter ${index + 1} title is longer than ${CHAPTER_TITLE_MAX_CHARS} characters.`,
			};
		}
		if (!Number.isFinite(draft.startSec) || draft.startSec < 0) {
			return { ok: false, error: `Chapter ${index + 1} has an invalid startSec.` };
		}
		if (draft.startSec > durationSec + 0.05) {
			return {
				ok: false,
				error: `Chapter ${index + 1} starts at ${roundMs(draft.startSec)}s, past the end of the film (${roundMs(durationSec)}s).`,
			};
		}
		cleaned.push({ title, startSec: roundMs(Math.min(draft.startSec, durationSec)) });
	}
	cleaned.sort((a, b) => a.startSec - b.startSec);
	for (let i = 1; i < cleaned.length; i++) {
		if (Math.abs(cleaned[i].startSec - cleaned[i - 1].startSec) < 0.001) {
			return {
				ok: false,
				error: `Two chapters start at ${cleaned[i].startSec}s; each chapter needs its own start time.`,
			};
		}
	}
	return {
		ok: true,
		chapters: cleaned.map((chapter) => ({ id: createId("chapter"), ...chapter })),
	};
}
