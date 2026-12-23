import { describe, expect, it } from "vitest";
import { addTrimToDocument } from "../document/cuts";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "../schema";
import { deriveCaptionCues } from "./index";
import { DEFAULT_CAPTION_SETTINGS } from "./settings";
import { buildCaptionTranscriptIndex } from "./transcriptItems";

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
					sourceEndSec: 30,
					timelineStartSec: 0,
					timelineEndSec: 30,
					origin: "user",
				},
			],
		},
	});
}

const WORDS = [
	{ id: "w1", startSec: 0, endSec: 0.5, text: "So" },
	{ id: "w2", startSec: 0.5, endSec: 1, text: "um" },
	{ id: "w3", startSec: 1, endSec: 1.5, text: "today" },
	{ id: "w4", startSec: 1.5, endSec: 2, text: "we" },
	{ id: "w5", startSec: 2, endSec: 2.5, text: "we" },
	{ id: "w6", startSec: 2.5, endSec: 3, text: "start" },
	{ id: "w7", startSec: 5.5, endSec: 6, text: "now" },
];

describe("buildCaptionTranscriptIndex", () => {
	it("puts every transcript word under the cue that plays it", () => {
		const doc = fixture(WORDS);
		const cues = deriveCaptionCues(doc, { ...DEFAULT_CAPTION_SETTINGS, enabled: true }, {});
		expect(cues.length).toBeGreaterThan(0);
		const index = buildCaptionTranscriptIndex(doc, DEFAULT_CAPTION_SETTINGS, cues);
		const allWords = [...index.byCue.values()].flatMap((extras) => extras.words.map((w) => w.text));
		expect(allWords).toEqual(WORDS.map((w) => w.text));
		expect(index.byCue.get(cues[0].id)?.words[0]).toMatchObject({
			assetId: "asset_1",
			clipId: "clip_1",
			wordId: "w1",
			cuttable: true,
			trimmed: false,
		});
	});

	it("attaches filler, repeated-word and pause suggestions to their neighbouring cues", () => {
		const doc = fixture(WORDS);
		const cues = deriveCaptionCues(doc, { ...DEFAULT_CAPTION_SETTINGS, enabled: true }, {});
		const index = buildCaptionTranscriptIndex(doc, DEFAULT_CAPTION_SETTINGS, cues);
		const kinds = [...index.byCue.values()].flatMap((extras) => [
			...extras.suggestions.map((s) => s.kind),
			...extras.pausesBefore.map((s) => s.kind),
			...extras.pausesAfter.map((s) => s.kind),
		]);
		expect(kinds).toContain("filler");
		expect(kinds).toContain("repeat");
		expect(kinds).toContain("pause");
		expect(index.suggestionCount).toBe(kinds.length);
	});

	it("marks a word cut out by a trim as trimmed and restorable through its trim pill", () => {
		const doc = fixture(WORDS);
		const cues = deriveCaptionCues(doc, { ...DEFAULT_CAPTION_SETTINGS, enabled: true }, {});
		const cut = addTrimToDocument(doc, {
			assetId: "asset_1",
			clipId: "clip_1",
			startSec: 0.5,
			endSec: 1,
			reason: "removed words",
			origin: "user",
		});
		expect(cut.ok).toBe(true);
		if (!cut.ok) return;
		const index = buildCaptionTranscriptIndex(cut.document, DEFAULT_CAPTION_SETTINGS, cues);
		const words = [...index.byCue.values()].flatMap((extras) => extras.words);
		const um = words.find((word) => word.text === "um");
		expect(um?.trimmed).toBe(true);
		expect(um?.cuttable).toBe(false);
		expect(um?.trimIds.length).toBeGreaterThan(0);
	});

	it("returns an empty index when there is no document or no cue", () => {
		expect(buildCaptionTranscriptIndex(null, DEFAULT_CAPTION_SETTINGS, []).byCue.size).toBe(0);
		const doc = fixture(WORDS);
		expect(buildCaptionTranscriptIndex(doc, DEFAULT_CAPTION_SETTINGS, []).suggestionCount).toBe(0);
	});

	it("aligns unified voiceover words with cues laid later on the timeline", () => {
		const base = fixture([{ id: "w1", startSec: 0, endSec: 0.5, text: "filmed" }]);
		const doc = documentSchema.parse({
			...base,
			assets: [
				...base.assets,
				{
					id: "asset_2",
					kind: "audio",
					label: "Voiceover",
					originalPath: "/tmp/vo.mp3",
					durationSec: 2,
				},
			],
			transcripts: [
				...base.transcripts,
				{
					assetId: "asset_2",
					language: "en",
					segments: [
						{
							id: "seg_2",
							kind: "speech",
							startSec: 0,
							endSec: 0.5,
							text: "narrated",
							wordIds: ["v1"],
						},
					],
					words: [{ id: "v1", segmentId: "seg_2", startSec: 0, endSec: 0.5, text: "narrated" }],
				},
			],
			audioTracks: [
				{
					id: "track_1",
					assetId: "asset_2",
					kind: "voiceover",
					startMs: 5000,
					endMs: 7000,
					clipId: "clip_1",
					sourceStartSec: 0,
					sourceEndSec: 2,
					durationSec: 2,
					offsetMs: 0,
					gainDb: 0,
					loop: false,
					fadeInMs: 0,
					fadeOutMs: 0,
					muted: false,
					label: "",
					origin: "user",
				},
			],
		});
		const cues = deriveCaptionCues(doc, DEFAULT_CAPTION_SETTINGS, {});
		expect(cues.map((c) => [c.text, c.startMs])).toEqual([
			["filmed", 0],
			["narrated", 5000],
		]);
		const index = buildCaptionTranscriptIndex(doc, DEFAULT_CAPTION_SETTINGS, cues);
		const narrated = [...index.byCue.values()]
			.flatMap((extras) => extras.words)
			.find((word) => word.text === "narrated");
		expect(narrated).toMatchObject({
			assetId: "asset_2",
			clipId: "track_1",
			rawStartMs: 5000,
			rawEndMs: 5500,
			cuttable: false,
		});
	});
});
