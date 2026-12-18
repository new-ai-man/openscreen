import { describe, expect, it } from "vitest";
import { studioToolsFixture } from "../studio-tools-fixture";
import {
	addTrimToDocument,
	cuttableWordIds,
	cutWordIdsInDocument,
	transcriptForAsset,
} from "./cuts";

describe("transcriptForAsset", () => {
	it("reads transcripts[] and falls back to the legacy mirror", () => {
		const doc = studioToolsFixture();
		expect(transcriptForAsset(doc, "asset_1")?.words.length).toBe(10);
		const legacy = doc.transcripts[0];
		const mirrored = { ...doc, transcripts: [], transcript: legacy };
		expect(transcriptForAsset(mirrored, "asset_1")?.language).toBe("en");
		expect(transcriptForAsset(doc, "missing")).toBeNull();
	});
});

describe("addTrimToDocument", () => {
	it("validates the asset and clip and records a user-origin trim", () => {
		const doc = studioToolsFixture();
		expect(
			addTrimToDocument(doc, { assetId: "nope", startSec: 1, endSec: 2, reason: "x" }).ok,
		).toBe(false);
		const unknownClip = addTrimToDocument(doc, {
			assetId: "asset_1",
			clipId: "clip_missing",
			startSec: 1,
			endSec: 2,
			reason: "x",
		});
		expect(unknownClip).toEqual({ ok: false, error: "Unknown clip: clip_missing" });

		const added = addTrimToDocument(doc, {
			assetId: "asset_1",
			startSec: 1.4,
			endSec: 1.9,
			reason: "repeat",
		});
		expect(added.ok).toBe(true);
		if (!added.ok) return;
		expect(added.trim).toMatchObject({
			assetId: "asset_1",
			clipId: "clip_1",
			reason: "repeat",
			origin: "user",
		});
		expect(added.document.timeline.trimRanges).toEqual([added.trim]);
		expect(doc.timeline.trimRanges).toEqual([]);
	});

	it("keeps an explicit agent origin", () => {
		const doc = studioToolsFixture();
		const added = addTrimToDocument(doc, {
			assetId: "asset_1",
			startSec: 1.4,
			endSec: 1.6,
			reason: "x",
			origin: "agent",
		});
		expect(added.ok && added.trim.origin).toBe("agent");
	});
});

describe("cuttableWordIds / cutWordIdsInDocument", () => {
	it("returns only recorded words inside the clip and not already cut", () => {
		const doc = studioToolsFixture();
		expect(cuttableWordIds(doc, "asset_1", ["w1", "w3", "nope"])).toEqual(["w1", "w3"]);

		const synth = studioToolsFixture();
		synth.transcripts[0].words[1].source = "synth";
		expect(cuttableWordIds(synth, "asset_1", ["w2"])).toEqual([]);

		const trimmed = studioToolsFixture();
		trimmed.timeline.trimRanges.push({
			id: "trim_1",
			assetId: "asset_1",
			clipId: "clip_1",
			startSec: 1.0,
			endSec: 1.35,
			reason: "earlier",
			origin: "user",
		});
		expect(cuttableWordIds(trimmed, "asset_1", ["w1", "w2", "w3"])).toEqual(["w1", "w3"]);
	});

	it("groups consecutive words into a single trim run and validates up front", () => {
		const doc = studioToolsFixture();
		const cut = cutWordIdsInDocument(doc, "asset_1", ["w3", "w4"]);
		expect(cut.ok).toBe(true);
		if (!cut.ok) return;
		expect(cut.removedCount).toBe(2);
		expect(cut.document.timeline.trimRanges).toHaveLength(1);
		expect(cut.document.timeline.trimRanges[0]).toMatchObject({
			assetId: "asset_1",
			clipId: "clip_1",
			origin: "user",
			reason: "removed words",
		});
		expect(cut.document.timeline.trimRanges[0].startSec).toBeLessThanOrEqual(1.4);
		expect(cut.document.timeline.trimRanges[0].endSec).toBeGreaterThanOrEqual(1.9);
	});

	it("rejects duplicates, unknown words and empty requests cleanly", () => {
		const doc = studioToolsFixture();
		expect(cutWordIdsInDocument(doc, "asset_1", []).ok).toBe(true);
		expect(cutWordIdsInDocument(doc, "asset_1", ["w1", "w1"])).toEqual({
			ok: false,
			error: "Duplicate word IDs in one request. Nothing was modified.",
		});
		expect(cutWordIdsInDocument(doc, "asset_1", ["missing"])).toEqual({
			ok: false,
			error: "Unknown transcript word ID: missing",
		});
	});
});
