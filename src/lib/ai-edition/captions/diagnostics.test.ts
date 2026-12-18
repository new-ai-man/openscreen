import { describe, expect, it } from "vitest";
import type { AxcutTranscript } from "../schema";
import { diagnoseTranscript } from "./diagnostics";

function transcript(
	words: Array<{ id: string; text: string; startSec: number; endSec: number; segmentId?: string }>,
): AxcutTranscript {
	const segmentId = "seg_1";
	return {
		assetId: "asset_1",
		language: "en",
		segments: [
			{
				id: segmentId,
				kind: "speech",
				startSec: 0,
				endSec: 10,
				text: words.map((w) => w.text).join(" "),
				wordIds: words.map((w) => w.id),
			},
		],
		words: words.map((w) => ({
			id: w.id,
			segmentId: w.segmentId ?? segmentId,
			startSec: w.startSec,
			endSec: w.endSec,
			text: w.text,
		})),
	};
}

describe("caption proofreading diagnostics", () => {
	it("reports fillers, split words, repeats and inconsistent terms", () => {
		const result = diagnoseTranscript(
			transcript([
				{ id: "w1", text: "um", startSec: 0, endSec: 0.3 },
				{ id: "w2", text: "exam-", startSec: 0.3, endSec: 0.6 },
				{ id: "w3", text: "ple", startSec: 0.6, endSec: 0.9 },
				{ id: "w4", text: "the", startSec: 1, endSec: 1.2 },
				{ id: "w5", text: "the", startSec: 1.2, endSec: 1.4 },
				{ id: "w6", text: "OpenScreen", startSec: 1.4, endSec: 1.8 },
				{ id: "w7", text: "is", startSec: 1.8, endSec: 2.0 },
				{ id: "w8", text: "openscreen", startSec: 2.0, endSec: 2.3 },
			]),
		);
		expect(result.residualFillers.map((w) => w.text)).toEqual(["um"]);
		expect(result.splitWords).toBe(1);
		expect(result.repeatedWords).toHaveLength(1);
		expect(result.inconsistentTerms).toEqual([
			{ term: "openscreen", variants: ["OpenScreen", "openscreen"] },
		]);
		expect(result.totalIssues).toBeGreaterThanOrEqual(4);
	});

	it("flags long/fast caption lines and overlapping cues", () => {
		const result = diagnoseTranscript(transcript([]), {
			lines: [
				{ startSec: 0, endSec: 2, text: "This line is perfectly fine." },
				{
					startSec: 1.5,
					endSec: 1.9,
					text: "This overlapping line is both very fast and far too long to fit comfortably on one caption line without wrapping.",
				},
			],
		});
		expect(result.overlappingCues).toHaveLength(1);
		expect(result.layoutWarnings.some((w) => w.reason === "long")).toBe(true);
		expect(result.layoutWarnings.some((w) => w.reason === "fast")).toBe(true);
	});

	it("matches glossary terms and suggests recurring capitalized terms", () => {
		const result = diagnoseTranscript(
			transcript([
				{ id: "w1", text: "Oil", startSec: 0, endSec: 0.2 },
				{ id: "w2", text: "Studio", startSec: 0.2, endSec: 0.4 },
				{ id: "w3", text: "Oil", startSec: 0.4, endSec: 0.6 },
				{ id: "w4", text: "Screen", startSec: 0.6, endSec: 0.8 },
				{ id: "w5", text: "Screen", startSec: 0.8, endSec: 1 },
			]),
			{ vocabulary: "Oil Studio" },
		);
		expect(result.glossaryMatches).toEqual([{ term: "Oil Studio", count: 1 }]);
		expect(result.suggestedTerms).toEqual([{ term: "screen", count: 2 }]);
	});
});
