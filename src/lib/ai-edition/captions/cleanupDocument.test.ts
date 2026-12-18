import { describe, expect, it } from "vitest";
import { studioToolsFixture } from "../studio-tools-fixture";
import { cleanupDocumentCaptions } from "./cleanupDocument";

function transcriptOf(doc: ReturnType<typeof studioToolsFixture>) {
	return doc.transcripts[0];
}

describe("cleanupDocumentCaptions", () => {
	it("rejects unknown assets and assets without a transcript", () => {
		const doc = studioToolsFixture();
		expect(cleanupDocumentCaptions(doc, "nope", {})).toEqual({
			ok: false,
			error: "Unknown asset: nope",
		});
		const noTranscript = { ...doc, transcripts: [], transcript: null };
		expect(cleanupDocumentCaptions(noTranscript, "asset_1", {})).toEqual({
			ok: false,
			error: "This asset has no transcript to clean.",
		});
	});

	it("fixes split words, repeats and casing in place with provenance", () => {
		const doc = studioToolsFixture();
		const result = cleanupDocumentCaptions(doc, "asset_1", {
			fixSplitWords: true,
			dedupeRepeats: true,
			fixCasing: true,
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.fillerWordsCut).toBe(0);
		expect(result.cleaned.splitWordsMerged).toBe(1);
		expect(result.cleaned.repeatsRemoved).toBe(1);
		expect(result.cleaned.casingFixed).toBe(2);
		const words = transcriptOf(result.document).words;
		expect(words.map((word) => word.text)).toEqual([
			"Um,",
			"hello",
			"the",
			"wellknown",
			"world.",
			"I",
			"think",
			"so.",
		]);
		expect(words.find((word) => word.id === "w1")?.originalText).toBe("um,");
		expect(words.find((word) => word.id === "w1")?.source).toBe("user");
		expect(result.document.timeline.trimRanges).toEqual([]);
	});

	it("cuts filler words as timeline trims before cleaning the remaining text", () => {
		const doc = studioToolsFixture();
		const result = cleanupDocumentCaptions(doc, "asset_1", {
			stripFillers: true,
			fixSplitWords: true,
			dedupeRepeats: true,
			fixCasing: true,
			rules: [{ find: "world", replace: "earth" }],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.fillerWordsCut).toBe(1);
		expect(result.cleaned.rulesApplied).toBe(1);
		expect(result.document.timeline.trimRanges).toHaveLength(1);
		const texts = transcriptOf(result.document).words.map((word) => word.text);
		expect(texts).toContain("earth.");
	});

	it("is idempotent for filler cutting on an already cleaned document", () => {
		const doc = studioToolsFixture();
		const first = cleanupDocumentCaptions(doc, "asset_1", { stripFillers: true });
		expect(first.ok).toBe(true);
		if (!first.ok) return;
		const second = cleanupDocumentCaptions(first.document, "asset_1", { stripFillers: true });
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.fillerWordsCut).toBe(0);
		expect(second.document).toBe(first.document);
	});

	it("reports invalid regular expressions as an error", () => {
		const doc = studioToolsFixture();
		const result = cleanupDocumentCaptions(doc, "asset_1", {
			rules: [{ find: "(", replace: "x", regex: true }],
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toContain("Caption cleanup failed:");
	});
});
