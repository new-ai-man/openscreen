import { describe, expect, it } from "vitest";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "../schema";
import { replaceCaptionCueText } from "./cueText";
import { deriveCaptionCues } from "./index";
import { DEFAULT_CAPTION_SETTINGS } from "./settings";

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

const settings = {
	...DEFAULT_CAPTION_SETTINGS,
	enabled: true,
	minWordsPerLine: 3,
	maxWordsPerLine: 3,
};

describe("replaceCaptionCueText", () => {
	it("rewrites a whole English line while keeping its cue timing", () => {
		const doc = fixture([
			{ id: "w1", startSec: 0, endSec: 0.4, text: "So" },
			{ id: "w2", startSec: 0.4, endSec: 0.8, text: "um" },
			{ id: "w3", startSec: 0.8, endSec: 1.2, text: "today" },
			{ id: "w4", startSec: 1.2, endSec: 1.6, text: "we" },
			{ id: "w5", startSec: 1.6, endSec: 2, text: "start" },
			{ id: "w6", startSec: 2, endSec: 2.4, text: "now" },
		]);
		const cues = deriveCaptionCues(doc, settings, {});
		const first = cues[0];
		expect(first.text).toBe("So um today");
		const next = replaceCaptionCueText(doc, settings, cues, first.id, "Hello brave world");
		const after = deriveCaptionCues(next, settings, {});
		expect(after[0]).toMatchObject({
			startMs: first.startMs,
			endMs: first.endMs,
			text: "Hello brave world",
		});
		expect(after[1].text).toBe("we start now");
		expect(next.transcripts[0].segments[0].text).toBe("Hello brave world we start now");
	});

	it("folds extra words into the last word when the new line is longer", () => {
		const doc = fixture([
			{ id: "w1", startSec: 0, endSec: 0.5, text: "one" },
			{ id: "w2", startSec: 0.5, endSec: 1, text: "two" },
			{ id: "w3", startSec: 1, endSec: 1.5, text: "three" },
		]);
		const cues = deriveCaptionCues(doc, settings, {});
		const next = replaceCaptionCueText(doc, settings, cues, cues[0].id, "one two three four five");
		const after = deriveCaptionCues(next, settings, {});
		expect(after[0].text).toBe("one two three four five");
		expect(next.transcripts[0].words.map((w) => w.text)).toEqual(["one", "two", "three four five"]);
	});

	it("spreads a Chinese line across its words without spaces and keeps the cue end", () => {
		const doc = fixture([
			{ id: "w1", startSec: 0, endSec: 0.5, text: "今" },
			{ id: "w2", startSec: 0.5, endSec: 1, text: "天" },
			{ id: "w3", startSec: 1, endSec: 1.5, text: "很" },
			{ id: "w4", startSec: 1.5, endSec: 2, text: "好" },
		]);
		const cues = deriveCaptionCues(doc, settings, {});
		expect(cues[0].text).toBe("今天很好");
		const next = replaceCaptionCueText(doc, settings, cues, cues[0].id, "明天会更好呀");
		const after = deriveCaptionCues(next, settings, {});
		expect(after[0]).toMatchObject({
			startMs: cues[0].startMs,
			endMs: cues[0].endMs,
			text: "明天会更好呀",
		});
		const wordTexts = next.transcripts[0].words.map((w) => w.text);
		expect(wordTexts.every((text) => text.length > 0)).toBe(true);
		expect(wordTexts.join("")).toBe("明天会更好呀");
	});

	it("is a no-op for an empty line or unknown cue", () => {
		const doc = fixture([{ id: "w1", startSec: 0, endSec: 0.5, text: "Hi" }]);
		const cues = deriveCaptionCues(doc, settings, {});
		expect(replaceCaptionCueText(doc, settings, cues, "missing", "x")).toBe(doc);
		expect(replaceCaptionCueText(doc, settings, cues, cues[0].id, "   ")).toBe(doc);
	});
});
