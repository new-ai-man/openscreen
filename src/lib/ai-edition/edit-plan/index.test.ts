import { describe, expect, it } from "vitest";
import { type AxcutDocument, createEmptyDocument, documentSchema } from "../schema";
import { detectEditPlan, type EditPlanCandidate, verifyEditPlan } from "./index";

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

function pauseFixture(): AxcutDocument {
	return fixture([
		{ id: "w1", startSec: 0, endSec: 0.5, text: "So" },
		{ id: "w2", startSec: 0.5, endSec: 1, text: "um" },
		{ id: "w3", startSec: 1, endSec: 1.5, text: "today" },
		{ id: "w4", startSec: 1.5, endSec: 2, text: "we" },
		{ id: "w5", startSec: 2, endSec: 2.5, text: "we" },
		{ id: "w6", startSec: 2.5, endSec: 3, text: "start" },
		{ id: "w7", startSec: 5.5, endSec: 6, text: "now" },
	]);
}

function candidate(overrides: Partial<EditPlanCandidate>): EditPlanCandidate {
	return {
		id: "c1",
		kind: "filler",
		assetId: "asset_1",
		clipId: "clip_1",
		sourceStartSec: 0,
		sourceEndSec: 1,
		outputStartSec: 0,
		outputEndSec: 1,
		text: "um",
		reason: "filler",
		confidence: 0.72,
		suggestedAction: "cut",
		...overrides,
	};
}

describe("detectEditPlan", () => {
	it("finds fillers, repeated words and long pauses in programme order", () => {
		const candidates = detectEditPlan(pauseFixture());
		expect(candidates.map((c) => c.kind)).toEqual(["filler", "repeat", "pause"]);
		expect(candidates[0].text).toBe("um");
		expect(candidates[0].wordIds).toEqual(["w2"]);
		expect(candidates[1].wordIds).toEqual(["w4"]);
		expect(candidates[2].sourceStartSec).toBeCloseTo(3.15, 3);
		expect(candidates[2].sourceEndSec).toBeCloseTo(5.35, 3);
		expect(candidates[2].suggestedAction).toBe("cut");
		// Deterministic ids let applyEditPlan re-detect against the same decisions.
		expect(detectEditPlan(pauseFixture()).map((c) => c.id)).toEqual(candidates.map((c) => c.id));
	});

	it("honours the kind filter and skips words already cut by a trim", () => {
		const document = pauseFixture();
		const trimmed = documentSchema.parse({
			...document,
			timeline: {
				...document.timeline,
				trimRanges: [
					{
						id: "trim_1",
						assetId: "asset_1",
						clipId: "clip_1",
						startSec: 0.4,
						endSec: 1.1,
						reason: "removed",
						origin: "user",
					},
				],
			},
		});
		const candidates = detectEditPlan(trimmed, { include: ["filler", "repeat"] });
		expect(candidates.some((c) => c.kind === "filler")).toBe(false);
		expect(candidates.map((c) => c.kind)).toEqual(["repeat"]);
	});
});

describe("verifyEditPlan", () => {
	it("passes when every candidate has a cut or keep decision", () => {
		const candidates = detectEditPlan(pauseFixture());
		const decisions = candidates.map((c, i) => ({
			candidateId: c.id,
			action: i === 0 ? ("keep" as const) : ("cut" as const),
		}));
		const verdict = verifyEditPlan(candidates, decisions);
		expect(verdict.ok).toBe(true);
		expect(verdict.coverage).toBe(1);
		expect(verdict.cutCount).toBe(2);
		expect(verdict.keepCount).toBe(1);
	});

	it("refuses an uncovered candidate, unknown ids, duplicates and unresolved review", () => {
		const candidates = detectEditPlan(pauseFixture());
		const first = candidates[0];
		const missing = verifyEditPlan(candidates, [{ candidateId: first.id, action: "cut" }]);
		expect(missing.ok).toBe(false);
		expect(missing.issues.some((i) => i.code === "uncovered")).toBe(true);

		const unknown = verifyEditPlan(
			[candidate({})],
			[
				{ candidateId: "c1", action: "cut" },
				{ candidateId: "nope", action: "keep" },
			],
		);
		expect(unknown.issues.some((i) => i.code === "unknown-candidate")).toBe(true);

		const duplicate = verifyEditPlan(
			[candidate({})],
			[
				{ candidateId: "c1", action: "cut" },
				{ candidateId: "c1", action: "keep" },
			],
		);
		expect(duplicate.issues.some((i) => i.code === "duplicate-decision")).toBe(true);

		const reviewed = verifyEditPlan([candidate({})], [{ candidateId: "c1", action: "review" }]);
		expect(reviewed.issues.some((i) => i.code === "review-unresolved")).toBe(true);
		const allowed = verifyEditPlan([candidate({})], [{ candidateId: "c1", action: "review" }], {
			allowReview: true,
		});
		expect(allowed.ok).toBe(true);
		expect(allowed.reviewCount).toBe(1);
	});

	it("refuses overlapping cuts on the same clip", () => {
		const candidates = [
			candidate({ id: "a", sourceStartSec: 0, sourceEndSec: 2 }),
			candidate({ id: "b", sourceStartSec: 1, sourceEndSec: 3 }),
		];
		const verdict = verifyEditPlan(candidates, [
			{ candidateId: "a", action: "cut" },
			{ candidateId: "b", action: "cut" },
		]);
		expect(verdict.ok).toBe(false);
		expect(verdict.issues.some((i) => i.code === "overlapping-cut")).toBe(true);
	});
});
