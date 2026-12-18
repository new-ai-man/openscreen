import { describe, expect, it } from "vitest";
import {
	type AxcutDocument,
	createEmptyDocument,
	documentSchema,
} from "../../src/lib/ai-edition/schema";
import { documentSnapshotForModel, executeAgentTool } from "./agent-tools";

function fixture(
	words: Array<{ id: string; startSec: number; endSec: number; text: string }>,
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
				durationSec: 30,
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
						startSec: words[0].startSec,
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
					sourceEndSec: 30,
					timelineStartSec: 0,
					timelineEndSec: 30,
					origin: "user",
				},
			],
		},
	});
}

function shortWords() {
	return [
		{ id: "w1", startSec: 0, endSec: 0.5, text: "so" },
		{ id: "w2", startSec: 0.5, endSec: 1, text: "um" },
		{ id: "w3", startSec: 1, endSec: 1.5, text: "hello" },
		{ id: "w4", startSec: 1.5, endSec: 2, text: "i" },
		{ id: "w5", startSec: 2, endSec: 2.5, text: "am" },
		{ id: "w6", startSec: 2.5, endSec: 3, text: "here." },
		{ id: "w7", startSec: 5.5, endSec: 6, text: "next" },
		{ id: "w8", startSec: 6, endSec: 6.5, text: "part." },
	];
}

function parseJson(result: { resultJson: string }): Record<string, unknown> {
	return JSON.parse(result.resultJson) as Record<string, unknown>;
}

describe("edit plan tools", () => {
	it("proposeEditPlan is read-only and lists candidates", () => {
		const result = executeAgentTool(fixture(shortWords()), "proposeEditPlan", "{}");
		expect(result.ok).toBe(true);
		expect(result.document).toBeUndefined();
		const payload = parseJson(result);
		expect(payload.total).toBe(2);
	});

	it("applyEditPlan refuses an unverified plan without changing anything", () => {
		const document = fixture(shortWords());
		const proposed = parseJson(executeAgentTool(document, "proposeEditPlan", "{}"));
		const candidates = proposed.candidates as Array<{ id: string }>;
		const partial = executeAgentTool(
			document,
			"applyEditPlan",
			JSON.stringify({ decisions: [{ candidateId: candidates[0].id, action: "cut" }] }),
		);
		expect(partial.ok).toBe(false);
		expect(partial.document).toBeUndefined();
		expect(parseJson(partial).error).toMatch(/not verified/i);
	});

	it("applyEditPlan turns each cut decision into a trim", () => {
		const document = fixture(shortWords());
		const proposed = parseJson(executeAgentTool(document, "proposeEditPlan", "{}"));
		const candidates = proposed.candidates as Array<{ id: string }>;
		const result = executeAgentTool(
			document,
			"applyEditPlan",
			JSON.stringify({
				decisions: candidates.map((c) => ({ candidateId: c.id, action: "cut" })),
			}),
		);
		expect(result.ok).toBe(true);
		expect(result.document?.timeline.trimRanges).toHaveLength(2);
		expect(parseJson(result).appliedCount).toBe(2);
	});
});

describe("cleanupCaptions", () => {
	it("cuts fillers and fixes casing in one call", () => {
		const result = executeAgentTool(
			fixture(shortWords()),
			"cleanupCaptions",
			JSON.stringify({ stripFillers: true, fixCasing: true }),
		);
		expect(result.ok).toBe(true);
		const payload = parseJson(result);
		expect(payload.fillerWordsCut).toBe(1);
		expect(payload.casingFixed).toBe(3);
		const document = result.document as AxcutDocument;
		expect(document.timeline.trimRanges).toHaveLength(1);
		const word = (id: string) => document.transcripts[0].words.find((w) => w.id === id);
		expect(word("w1")?.text).toBe("So");
		expect(word("w4")?.text).toBe("I");
		expect(word("w7")?.text).toBe("Next");
		expect(word("w4")?.source).toBe("user");
	});

	it("refuses a call with no operation", () => {
		const result = executeAgentTool(fixture(shortWords()), "cleanupCaptions", "{}");
		expect(result.ok).toBe(false);
		expect(parseJson(result).error).toMatch(/Nothing to do/i);
	});
});

describe("importSubtitles", () => {
	const srt =
		"1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n00:00:03,000 --> 00:00:04,000\nBye now\n";

	it("replaces the asset transcript with cues from an SRT file", () => {
		const result = executeAgentTool(
			fixture(shortWords()),
			"importSubtitles",
			JSON.stringify({ content: srt, format: "srt", language: "fr" }),
		);
		expect(result.ok).toBe(true);
		const transcript = result.document?.transcripts[0];
		expect(transcript?.language).toBe("fr");
		expect(transcript?.words).toEqual([]);
		expect(transcript?.segments.map((s) => s.text)).toEqual(["Hello there", "Bye now"]);
		expect(parseJson(result).cueCount).toBe(2);
	});

	it("refuses content with no usable cues", () => {
		const result = executeAgentTool(
			fixture(shortWords()),
			"importSubtitles",
			JSON.stringify({ content: "garbage", format: "auto" }),
		);
		expect(result.ok).toBe(false);
		expect(result.document).toBeUndefined();
	});
});

describe("chapter tools", () => {
	function longWords() {
		return [
			{ id: "w1", startSec: 0, endSec: 1, text: "Intro here." },
			{ id: "w2", startSec: 12, endSec: 13, text: "Second part." },
			{ id: "w3", startSec: 24, endSec: 25, text: "Ending." },
		];
	}

	it("proposeChapters is read-only; setChapters stores the final titles", () => {
		const document = fixture(longWords());
		const proposed = executeAgentTool(
			document,
			"proposeChapters",
			JSON.stringify({ targetChapterSec: 10, minChapterSec: 5 }),
		);
		expect(proposed.ok).toBe(true);
		expect(proposed.document).toBeUndefined();
		const chapters = parseJson(proposed).chapters as Array<{ title: string; startSec: number }>;
		expect(chapters.length).toBeGreaterThanOrEqual(2);

		const set = executeAgentTool(
			document,
			"setChapters",
			JSON.stringify({
				chapters: [
					{ title: "  Second  ", startSec: 12 },
					{ title: "Intro", startSec: 0 },
				],
			}),
		);
		expect(set.ok).toBe(true);
		expect(set.document?.chapters?.map((c) => c.title)).toEqual(["Intro", "Second"]);
		const snapshot = documentSnapshotForModel(set.document as AxcutDocument) as {
			chapters?: unknown;
			chapterNote?: string;
		};
		expect(snapshot.chapters).toEqual([
			{ title: "Intro", startSec: 0 },
			{ title: "Second", startSec: 12 },
		]);
		expect(snapshot.chapterNote).toMatch(/EXPORTED programme/i);
	});

	it("refuses a chapter past the end and clears chapters with an empty list", () => {
		const document = fixture(longWords());
		const bad = executeAgentTool(
			document,
			"setChapters",
			JSON.stringify({ chapters: [{ title: "Late", startSec: 99 }] }),
		);
		expect(bad.ok).toBe(false);
		const set = executeAgentTool(
			document,
			"setChapters",
			JSON.stringify({ chapters: [{ title: "Intro", startSec: 0 }] }),
		);
		const cleared = executeAgentTool(
			set.document as AxcutDocument,
			"setChapters",
			JSON.stringify({ chapters: [] }),
		);
		expect(cleared.ok).toBe(true);
		expect(cleared.document?.chapters).toBeUndefined();
	});
});
