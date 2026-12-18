import { describe, expect, it } from "vitest";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "../schema";
import {
	CHAPTER_TITLE_MAX_CHARS,
	chaptersForDocument,
	programmeDurationSec,
	proposeChapters,
	validateChapterDrafts,
} from "./index";

function fixture(
	words: Array<{ id: string; startSec: number; endSec: number; text: string }>,
	durationSec = 30,
): AxcutDocument {
	const base = createEmptyDocument({
		title: "Test",
		projectId: "proj_1",
		createdAt: "2026-01-01T00:00:00.000Z",
	});
	return documentSchema.parse({
		...base,
		project: { ...base.project, primaryAssetId: "asset_1" },
		assets: [
			{
				id: "asset_1",
				kind: "video",
				label: "Recording",
				originalPath: "/tmp/rec.mp4",
				durationSec,
			},
		],
		transcripts: [
			{
				assetId: "asset_1",
				language: "en",
				segments: [
					{
						id: "seg_1",
						kind: "speech",
						startSec: words[0]?.startSec ?? 0,
						endSec: words.at(-1)?.endSec ?? 0,
						text: words.map((w) => w.text).join(" "),
						wordIds: words.map((w) => w.id),
					},
				],
				words: words.map((w) => ({ ...w, segmentId: "seg_1" })),
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "clip_1",
					assetId: "asset_1",
					sourceStartSec: 0,
					sourceEndSec: durationSec,
					timelineStartSec: 0,
					timelineEndSec: durationSec,
					origin: "user",
				},
			],
		},
	});
}

describe("programmeDurationSec", () => {
	it("is the clip length on the export clock, trims removed", () => {
		const document = fixture([{ id: "w1", startSec: 0, endSec: 1, text: "hello." }], 30);
		expect(programmeDurationSec(document)).toBe(30);
		const trimmed = documentSchema.parse({
			...document,
			timeline: {
				...document.timeline,
				trimRanges: [
					{
						id: "trim_1",
						assetId: "asset_1",
						clipId: "clip_1",
						startSec: 10,
						endSec: 20,
						reason: "removed",
						origin: "user",
					},
				],
			},
		});
		expect(programmeDurationSec(trimmed)).toBe(20);
	});
});

describe("proposeChapters", () => {
	it("splits at pauses and sentence ends and never starts the first chapter after 0", () => {
		const document = fixture([
			{ id: "w1", startSec: 0, endSec: 3, text: "Hello world." },
			{ id: "w2", startSec: 5, endSec: 7, text: "Second part." },
			{ id: "w3", startSec: 22, endSec: 24, text: "Third part." },
		]);
		const chapters = proposeChapters(document, {
			targetChapterSec: 10,
			minChapterSec: 5,
		});
		expect(chapters.map((c) => c.startSec)).toEqual([0, 5, 22]);
		expect(chapters[0].title).toBe("Hello world");
		expect(chapters[0].endSec).toBe(5);
		expect(chapters[2].endSec).toBe(30);
		expect(chapters.every((c) => c.titleSource === "first-words")).toBe(true);
	});

	it("returns nothing when the programme is too short or has no words", () => {
		const short = fixture([{ id: "w1", startSec: 0, endSec: 1, text: "Hi." }], 8);
		expect(proposeChapters(short, { minChapterSec: 5 })).toEqual([]);
		expect(proposeChapters(fixture([], 8))).toEqual([]);
	});
});

describe("validateChapterDrafts", () => {
	it("trims, sorts and mints ids", () => {
		const result = validateChapterDrafts(
			[
				{ title: "  Second  ", startSec: 12.3456 },
				{ title: "Intro", startSec: 0 },
			],
			30,
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.chapters.map((c) => c.title)).toEqual(["Intro", "Second"]);
		expect(result.chapters[1].startSec).toBe(12.346);
		expect(result.chapters[0].id).toMatch(/^chapter_/);
	});

	it("refuses empty or over-long titles, out-of-range starts and duplicate starts", () => {
		expect(validateChapterDrafts([{ title: "  ", startSec: 0 }], 30).ok).toBe(false);
		expect(
			validateChapterDrafts([{ title: "x".repeat(CHAPTER_TITLE_MAX_CHARS + 1), startSec: 0 }], 30)
				.ok,
		).toBe(false);
		expect(validateChapterDrafts([{ title: "Late", startSec: 31 }], 30).ok).toBe(false);
		expect(validateChapterDrafts([{ title: "Neg", startSec: -1 }], 30).ok).toBe(false);
		expect(
			validateChapterDrafts(
				[
					{ title: "One", startSec: 5 },
					{ title: "Two", startSec: 5 },
				],
				30,
			).ok,
		).toBe(false);
	});

	it("stores chapters in playback order on the document", () => {
		const document = fixture([{ id: "w1", startSec: 0, endSec: 1, text: "Hello." }]);
		const withChapters = documentSchema.parse({
			...document,
			chapters: validateChapterDrafts([{ title: "Intro", startSec: 0 }], 30).ok
				? (
						validateChapterDrafts([{ title: "Intro", startSec: 0 }], 30) as {
							ok: true;
							chapters: AxcutDocument["chapters"];
						}
					).chapters
				: [],
		});
		expect(chaptersForDocument(withChapters).map((c) => c.title)).toEqual(["Intro"]);
	});
});
