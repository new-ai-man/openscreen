import { describe, expect, it } from "vitest";
import type { AxcutTranscript } from "../schema";
import { cleanupTranscript, findFillerWordIds } from "./cleanup";

function transcript(
	words: Array<{ id: string; text: string; source?: "asr" | "user" | "synth" }>,
): AxcutTranscript {
	const built = words.map((w, i) => ({
		id: w.id,
		segmentId: "seg_1",
		startSec: i,
		endSec: i + 1,
		text: w.text,
		...(w.source ? { source: w.source } : {}),
	}));
	return {
		assetId: "asset_1",
		language: "en",
		segments: [
			{
				id: "seg_1",
				kind: "speech",
				startSec: 0,
				endSec: words.length,
				text: built.map((w) => w.text).join(" "),
				wordIds: built.map((w) => w.id),
			},
		],
		words: built,
	};
}

describe("findFillerWordIds", () => {
	it("matches the lexicon ignoring case and punctuation, and skips synth words", () => {
		const t = transcript([
			{ id: "w1", text: "Um," },
			{ id: "w2", text: "hello" },
			{ id: "w3", text: "uh", source: "synth" },
			{ id: "w4", text: "嗯" },
			{ id: "w5", text: "like" },
		]);
		expect(findFillerWordIds(t)).toEqual(["w1", "w4"]);
		// A custom list replaces the default lexicon rather than adding to it.
		expect(findFillerWordIds(t, ["like"])).toEqual(["w5"]);
	});
});

describe("cleanupTranscript", () => {
	it("merges hyphen-split words and rebuilds the segment", () => {
		const t = transcript([
			{ id: "w1", text: "exam-" },
			{ id: "w2", text: "ple" },
			{ id: "w3", text: "test" },
		]);
		const result = cleanupTranscript(t, { fixSplitWords: true });
		expect(result.splitWordsMerged).toBe(1);
		expect(result.transcript.words.map((w) => [w.id, w.text])).toEqual([
			["w1", "example"],
			["w3", "test"],
		]);
		expect(result.transcript.segments[0].text).toBe("example test");
		expect(result.transcript.segments[0].wordIds).toEqual(["w1", "w3"]);
		expect(result.transcript.words[0].originalText).toBe("exam-");
		expect(result.transcript.words[0].source).toBe("user");
		expect(t.segments[0].text).toBe("exam- ple test");
	});

	it("removes an immediately repeated word", () => {
		const t = transcript([
			{ id: "w1", text: "the" },
			{ id: "w2", text: "the" },
			{ id: "w3", text: "cat" },
		]);
		const result = cleanupTranscript(t, { dedupeRepeats: true });
		expect(result.repeatsRemoved).toBe(1);
		expect(result.transcript.words.map((w) => w.text)).toEqual(["the", "cat"]);
	});

	it("applies literal and regex rules without expanding $ in replacements", () => {
		const t = transcript([
			{ id: "w1", text: "color" },
			{ id: "w2", text: "Color" },
			{ id: "w3", text: "teh" },
		]);
		const result = cleanupTranscript(t, {
			rules: [
				{ find: "color", replace: "colour" },
				{ find: "\\bteh\\b", replace: "the", regex: true },
			],
		});
		expect(result.transcript.words.map((w) => w.text)).toEqual(["colour", "colour", "the"]);
		expect(result.rulesApplied).toBe(3);
		const literal = cleanupTranscript(transcript([{ id: "w1", text: "a" }]), {
			rules: [{ find: "a", replace: "$1" }],
		});
		expect(literal.transcript.words[0].text).toBe("$1");
	});

	it("capitalises sentence starts and the pronoun I", () => {
		const t = transcript([
			{ id: "w1", text: "hello" },
			{ id: "w2", text: "i" },
			{ id: "w3", text: "am" },
			{ id: "w4", text: "here." },
			{ id: "w5", text: "next" },
		]);
		const result = cleanupTranscript(t, { fixCasing: true });
		expect(result.transcript.words.map((w) => w.text)).toEqual([
			"Hello",
			"I",
			"am",
			"here.",
			"Next",
		]);
		expect(result.casingFixed).toBe(3);
	});

	it("returns the same transcript when nothing changes", () => {
		const t = transcript([{ id: "w1", text: "Done." }]);
		const result = cleanupTranscript(t, { fixCasing: true, dedupeRepeats: true });
		expect(result.transcript).toBe(t);
		expect(result.changes).toEqual([]);
	});
});
