import { describe, expect, it } from "vitest";
import { createEmptyDocument, documentSchema } from "../schema";
import { studioToolsFixture } from "../studio-tools-fixture";
import { auditDocument } from "./index";

describe("auditDocument", () => {
	it("passes a healthy project and surfaces clean-up savings", () => {
		const audit = auditDocument(studioToolsFixture());
		expect(audit.ok).toBe(true);
		expect(audit.issues.filter((issue) => issue.severity === "error")).toEqual([]);
		expect(audit.clipCount).toBe(1);
		expect(audit.transcriptWordCount).toBe(10);
		expect(audit.durationSec).toBe(10);
		expect(audit.cleanup.cutCount).toBeGreaterThan(0);
		expect(audit.issues.some((issue) => issue.code === "cleanup_available")).toBe(true);
	});

	it("reports an empty timeline as an error", () => {
		const doc = createEmptyDocument({ title: "Empty", projectId: "p_empty" });
		const audit = auditDocument(doc);
		expect(audit.ok).toBe(false);
		expect(audit.issues.map((issue) => issue.code)).toContain("no_clips");
	});

	it("flags clips whose asset disappeared and chapters off the clock", () => {
		const base = studioToolsFixture();
		const doc = documentSchema.parse({
			...base,
			assets: [],
			chapters: [
				{ id: "c2", title: "Second", startSec: 9.5 },
				{ id: "c1", title: "First", startSec: 3 },
				{ id: "c3", title: "Duplicate", startSec: 3 },
			],
		});
		const audit = auditDocument(doc);
		expect(audit.ok).toBe(false);
		const codes = audit.issues.map((issue) => issue.code);
		expect(codes).toContain("missing_asset");
		expect(codes).toContain("chapters_unsorted");
		expect(codes).toContain("chapter_duplicate_start");
	});

	it("flags a clip that runs past the probed media duration", () => {
		const base = studioToolsFixture();
		const doc = documentSchema.parse({
			...base,
			assets: [{ ...base.assets[0], durationSec: 8 }],
		});
		const codes = auditDocument(doc).issues.map((issue) => issue.code);
		expect(codes).toContain("clip_exceeds_media");
	});
});
