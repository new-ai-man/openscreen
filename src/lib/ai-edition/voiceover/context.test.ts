import { describe, expect, it } from "vitest";
import { auditDocument } from "../audit";
import { createEmptyDocument } from "../schema";
import {
	buildVoiceoverContext,
	canonicalJson,
	documentFingerprint,
	screenDiagnostics,
} from "./context";
import { createVoiceoverDocument } from "./project";
import type { VoiceoverState } from "./schema";
import { voiceoverScreenClipSchema, voiceoverStateSchema } from "./schema";

const clip = (overrides: Record<string, unknown> = {}) =>
	voiceoverScreenClipSchema.parse({
		id: "clip_1",
		assetId: "asset_1",
		outputStartMs: 0,
		outputEndMs: 10000,
		sourceStartMs: 0,
		sourceEndMs: 10000,
		...overrides,
	});

describe("voiceover context diagnostics", () => {
	it("reports gaps, coverage and overlap on the output clock", () => {
		const clips = [
			clip({ id: "b", outputStartMs: 8000, outputEndMs: 12000, sourceEndMs: 4000 }),
			clip({ id: "a", outputStartMs: 0, outputEndMs: 10000, sourceEndMs: 10000 }),
		];
		const report = screenDiagnostics(clips, 15000);
		expect(report.overlaps).toEqual([{ firstId: "a", secondId: "b", overlapMs: 2000 }]);
		expect(report.gaps).toEqual([{ startMs: 12000, endMs: 15000 }]);
		expect(report.uncoveredMs).toBe(3000);
		expect(report.coveredMs).toBe(12000);
		expect(report.screenClipTotalMs).toBe(14000);
		expect(report.screenClipsEndMs).toBe(12000);
		expect(report.durationMismatchMs).toBe(-3000);
	});

	it("treats an empty rail as fully uncovered", () => {
		const report = screenDiagnostics([], 5000);
		expect(report.gaps).toEqual([{ startMs: 0, endMs: 5000 }]);
		expect(report.coveredMs).toBe(0);
		expect(report.durationMismatchMs).toBe(-5000);
	});
});

describe("voiceover context and fingerprint", () => {
	it("canonical JSON sorts object keys but preserves array order", () => {
		expect(canonicalJson({ b: 1, a: { d: 2, c: [3, 1] } })).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
	});

	it("fingerprints content while ignoring save timestamps", () => {
		const a = createEmptyDocument({
			projectId: "p",
			title: "T",
			createdAt: "2026-01-01T00:00:00Z",
		});
		const b = {
			...a,
			project: { ...a.project, updatedAt: "2027-01-01T00:00:00Z" },
		};
		const c = { ...a, project: { ...a.project, title: "Other" } };
		expect(documentFingerprint(a)).toBe(documentFingerprint(b));
		expect(documentFingerprint(a)).not.toBe(documentFingerprint(c));
		expect(documentFingerprint(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
	});

	it("builds a context for legacy projects without inventing a rail", () => {
		const doc = createEmptyDocument({ projectId: "p", title: "Legacy" });
		const context = buildVoiceoverContext(doc);
		expect(context.presentationMode).toBe("screen");
		expect(context.voiceOver).toBeNull();
		expect(context.screenClips).toEqual([]);
		expect(context.screenGaps).toEqual([]);
	});

	it("derives the programme end from placements and exposes screen gaps", () => {
		const state = voiceoverStateSchema.parse({
			format: "tutorial",
			placements: [
				{
					id: "pl_1",
					beatId: "beat_1",
					takeId: "take_1",
					startSec: 0,
					endSec: 5,
				},
			],
		}) satisfies VoiceoverState;
		const doc = createVoiceoverDocument({ projectId: "p", title: "VO", format: "tutorial" });
		const withState = {
			...doc,
			voiceover: state,
			screenClips: [clip({ outputStartMs: 0, outputEndMs: 3000, sourceEndMs: 3000 })],
		};
		const context = buildVoiceoverContext(withState);
		expect(context.presentationMode).toBe("voiceover");
		expect(context.voiceOver?.format).toBe("tutorial");
		expect(context.screenGaps).toEqual([{ startMs: 3000, endMs: 5000 }]);
		expect(context.screenDiagnostics.uncoveredMs).toBe(2000);
	});

	it("feeds structured diagnostics and a mismatch warning into auditDocument", () => {
		const base = createEmptyDocument({ projectId: "p", title: "VO" });
		const doc = {
			...base,
			project: { ...base.project, presentationMode: "voiceover" as const },
			voiceover: voiceoverStateSchema.parse({
				format: "tutorial",
				placements: [
					{
						id: "pl_1",
						beatId: "beat_1",
						takeId: "take_1",
						startSec: 0,
						endSec: 10,
					},
				],
			}),
			screenClips: [
				clip({ id: "s1", outputStartMs: 0, outputEndMs: 4000, sourceEndMs: 4000 }),
				clip({
					id: "s2",
					assetId: "asset_missing",
					outputStartMs: 11000,
					outputEndMs: 12000,
					sourceEndMs: 1000,
				}),
			],
		};
		const audit = auditDocument(doc);
		expect(audit.screenDiagnostics?.gaps).toEqual([{ startMs: 4000, endMs: 10000 }]);
		expect(audit.screenDiagnostics?.durationMismatchMs).toBe(2000);
		expect(audit.screenDiagnostics?.uncoveredMs).toBe(6000);
		expect(audit.issues.some((issue) => issue.code === "vo_screen_duration_mismatch")).toBe(true);
		expect(audit.issues.some((issue) => issue.code === "vo_screen_missing_asset")).toBe(true);
	});
});
