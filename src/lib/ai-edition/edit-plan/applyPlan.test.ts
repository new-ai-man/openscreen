import { describe, expect, it } from "vitest";
import { studioToolsFixture } from "../studio-tools-fixture";
import { applyEditPlanToDocument } from "./applyPlan";
import { detectEditPlan, type EditPlanDecision } from "./index";

describe("applyEditPlanToDocument", () => {
	it("rejects an empty candidate list and missing decisions", () => {
		const doc = studioToolsFixture();
		expect(applyEditPlanToDocument(doc, [], [])).toEqual({
			ok: false,
			error: "The edit plan is empty — nothing to apply.",
		});
		const candidates = detectEditPlan(doc);
		expect(candidates.length).toBeGreaterThan(0);
		const missing = applyEditPlanToDocument(doc, [], candidates);
		expect(missing.ok).toBe(false);
		if (missing.ok) return;
		expect(missing.verification?.issues.some((issue) => issue.code === "uncovered")).toBe(true);
	});

	it("applies only candidates marked cut and verifies every decision", () => {
		const doc = studioToolsFixture();
		const candidates = detectEditPlan(doc);
		const decisions: EditPlanDecision[] = candidates.map((candidate) => ({
			candidateId: candidate.id,
			action: candidate.suggestedAction === "cut" ? "cut" : "keep",
		}));
		const cutCount = decisions.filter((decision) => decision.action === "cut").length;
		expect(cutCount).toBeGreaterThan(0);
		const result = applyEditPlanToDocument(doc, decisions, candidates);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.appliedCount).toBe(cutCount);
		expect(result.keptCount).toBe(candidates.length - cutCount);
		expect(result.document.timeline.trimRanges.length).toBeGreaterThan(0);
		expect(result.document.timeline.trimRanges.every((trim) => trim.origin === "user")).toBe(true);
		expect(
			result.document.timeline.trimRanges.every((trim) => trim.reason.startsWith("edit plan:")),
		).toBe(true);
		expect(result.verification.ok).toBe(true);
		expect(doc.timeline.trimRanges).toEqual([]);
	});

	it("leaves the document untouched when nothing is cut and rejects review decisions", () => {
		const doc = studioToolsFixture();
		const candidates = detectEditPlan(doc);
		const kept: EditPlanDecision[] = candidates.map((candidate) => ({
			candidateId: candidate.id,
			action: "keep",
		}));
		const keptResult = applyEditPlanToDocument(doc, kept, candidates);
		expect(keptResult.ok).toBe(true);
		if (keptResult.ok) {
			expect(keptResult.appliedCount).toBe(0);
			expect(keptResult.document).toBe(doc);
		}

		const [first] = candidates;
		const reviewed: EditPlanDecision[] = [
			{ candidateId: first.id, action: "review" },
			...kept.slice(1),
		];
		const reviewResult = applyEditPlanToDocument(doc, reviewed, candidates);
		expect(reviewResult.ok).toBe(false);
		if (reviewResult.ok) return;
		expect(reviewResult.error).toContain("must be confirmed as cut or keep");
	});

	it("only applies the candidates in the list it was given", () => {
		const doc = studioToolsFixture();
		const candidates = detectEditPlan(doc);
		const cuttable = candidates.find((candidate) => candidate.suggestedAction === "cut");
		expect(cuttable).toBeDefined();
		if (!cuttable) return;
		const result = applyEditPlanToDocument(
			doc,
			[{ candidateId: cuttable.id, action: "cut" }],
			[cuttable],
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.appliedCount).toBe(1);
		expect(result.document.timeline.trimRanges).toHaveLength(1);
	});
});
