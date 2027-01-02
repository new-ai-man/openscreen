import { describe, expect, it } from "vitest";
import { assetSchema, createEmptyDocument } from "../schema";
import { auditScreenClips, auditVoiceoverState } from "./audit";
import {
	analyzePcmWav,
	assessTake,
	cleanTakeBounds,
	createRoomToneWav,
	VOICEOVER_MAX_ATTEMPTS,
} from "./capture";
import { formatPreset, retentionRatioOf } from "./formats";
import { createVoiceoverDocument, syncVoiceoverToDocument, voiceoverStateOf } from "./project";
import { deriveRetention } from "./retention";
import {
	deriveFreezeHolds,
	deriveLayoutSegments,
	scheduleVoiceover,
	selectedTakeForBeat,
} from "./schedule";
import type { VoiceoverScreenClip } from "./schema";
import { type VoiceoverBeat, type VoiceoverTake, voiceoverStateSchema } from "./schema";
import {
	buildRecordedScreenClip,
	outputToSourceMs,
	placeScreenClip,
	replaceScreenRange,
	resolveScreenGaps,
	screenFrameAt,
	sourceToOutputMs,
} from "./screen";

const checks = {
	cleanlySpoken: true,
	botchedOrRepeated: false,
	longPausing: false,
	laneReadable: true,
	promiseDelivered: true,
};

const measurements = {
	peakDb: -10,
	rmsDb: -20,
	floorDb: -55,
	clippedSamples: 0,
	silenceSpans: [],
	speechSpans: [{ startSec: 0.1, endSec: 24.9 }],
};

function take(overrides: Partial<VoiceoverTake> = {}): VoiceoverTake {
	return {
		id: "take_1",
		beatId: "beat_1",
		assetId: "asset_voice",
		path: "/tmp/take.wav",
		attempt: 1,
		durationSec: 25,
		measurements,
		checklist: checks,
		verdict: "accept",
		reason: "",
		trimStartSec: 0.04,
		trimEndSec: 24.95,
		slipSec: 0,
		selected: true,
		muted: false,
		...overrides,
	};
}

function beat(overrides: Partial<VoiceoverBeat> = {}): VoiceoverBeat {
	return {
		id: "beat_1",
		text: "Hello world",
		anchorSec: 0,
		estimatedSec: 25,
		keepSlowPause: false,
		...overrides,
	};
}

describe("voiceover schema and formats", () => {
	it("parses defaults and round-trips additive state", () => {
		const parsed = voiceoverStateSchema.parse({ format: "tutorial" });
		expect(parsed.version).toBe(1);
		expect(parsed.format).toBe("tutorial");
		expect(parsed.roomTone).toBeNull();
		expect(parsed.beats).toEqual([]);
		const state = voiceoverStateSchema.parse({
			beats: [beat()],
			takes: [take()],
			format: "quick-demo",
		});
		expect(voiceoverStateSchema.parse(JSON.parse(JSON.stringify(state)))).toEqual(state);
	});

	it("exposes format bounds and retention ratios", () => {
		expect(formatPreset("quick-demo").minDurationSec).toBe(15);
		expect(formatPreset("feature-launch").defaultLayout).toBe("picture-in-picture");
		expect(retentionRatioOf(10.4, 13)).toBeCloseTo(0.8, 2);
		expect(retentionRatioOf(5, 0)).toBe(0);
	});
});

describe("voiceover capture analysis and assessment", () => {
	it("measures speech, silence and clipping from PCM WAV", () => {
		const sampleRate = 8000;
		const frames = sampleRate * 2;
		const bytes = new Uint8Array(44 + frames * 2);
		const view = new DataView(bytes.buffer);
		const ascii = (offset: number, text: string) => {
			for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
		};
		ascii(0, "RIFF");
		view.setUint32(4, 36 + frames * 2, true);
		ascii(8, "WAVE");
		ascii(12, "fmt ");
		view.setUint32(16, 16, true);
		view.setUint16(20, 1, true);
		view.setUint16(22, 1, true);
		view.setUint32(24, sampleRate, true);
		view.setUint32(28, sampleRate * 2, true);
		view.setUint16(32, 2, true);
		view.setUint16(34, 16, true);
		ascii(36, "data");
		view.setUint32(40, frames * 2, true);
		for (let i = 0; i < frames; i++) {
			const t = i / sampleRate;
			const inside = t >= 0.4 && t <= 1.5;
			const value = inside ? Math.sin(2 * Math.PI * 440 * t) * 0.3 * 32767 : 0;
			view.setInt16(44 + i * 2, Math.round(value), true);
		}
		const result = analyzePcmWav(bytes, { frameSec: 0.02, silenceDb: -45 });
		expect(result.durationSec).toBeCloseTo(2, 2);
		expect(result.peakDb).toBeGreaterThan(-12);
		expect(result.clippedSamples).toBe(0);
		expect(result.speechSpans.length).toBe(1);
		expect(result.silenceSpans.length).toBeGreaterThanOrEqual(2);
	});

	it("classifies technical and content failures with attempt limits", () => {
		const clipped = assessTake({ ...measurements, clippedSamples: 2, peakDb: -0.1 }, 25, checks, {
			priorAttempts: 0,
			format: "quick-demo",
		});
		expect(clipped.verdict).toBe("rejected");
		expect(clipped.muted).toBe(true);

		const silent = assessTake(
			{ ...measurements, rmsDb: -60, speechSpans: [], silenceSpans: [{ startSec: 0, endSec: 25 }] },
			25,
			checks,
			{ priorAttempts: 2, format: "quick-demo" },
		);
		expect(silent.verdict).toBe("rejected");

		const clean = assessTake(measurements, 25, checks, { priorAttempts: 0, format: "quick-demo" });
		expect(clean.verdict).toBe("accept");
		expect(clean.muted).toBe(false);

		const botched = assessTake(
			measurements,
			25,
			{ ...checks, botchedOrRepeated: true },
			{ priorAttempts: 0, format: "quick-demo" },
		);
		expect(botched.verdict).toBe("retake");
		expect(botched.muted).toBe(true);

		const lastChance = assessTake(
			measurements,
			25,
			{ ...checks, cleanlySpoken: false },
			{ priorAttempts: VOICEOVER_MAX_ATTEMPTS - 1, format: "quick-demo" },
		);
		expect(lastChance.verdict).toBe("needs-decision");
		expect(lastChance.muted).toBe(false);

		const soft = assessTake(
			measurements,
			25,
			{ ...checks, laneReadable: false },
			{ priorAttempts: 0, format: "quick-demo" },
		);
		expect(soft.verdict).toBe("soft-retake");
		expect(soft.softRetake).toBe(true);
		expect(soft.muted).toBe(false);
	});

	it("cleans only leading/trailing silence and generates deterministic room tone", () => {
		const bounds = cleanTakeBounds(
			{
				durationSec: 3,
				measurements: { ...measurements, speechSpans: [{ startSec: 0.4, endSec: 2.2 }] },
			},
			"quick-demo",
		);
		expect(bounds.trimStartSec).toBeCloseTo(0.34, 3);
		expect(bounds.trimEndSec).toBeCloseTo(2.45, 3);
		const a = createRoomToneWav(0.25, 8000);
		const b = createRoomToneWav(0.25, 8000);
		expect(a).toEqual(b);
		const tone = analyzePcmWav(a);
		expect(tone.durationSec).toBeCloseTo(0.25, 2);
	});

	it("retains words while trimming fillers and slow pauses", () => {
		const words = [
			{ text: "hello", startSec: 0, endSec: 0.5 },
			{ text: "um", startSec: 0.5, endSec: 0.8 },
			{ text: "world", startSec: 0.8, endSec: 1.4 },
		];
		const result = deriveRetention(words, {
			totalSec: 1.4,
			maxInternalPauseSec: 0.8,
			minRetentionRatio: 0.5,
			cutFillers: true,
		});
		expect(result.keepSpans.length).toBeGreaterThan(0);
		expect(result.removedSpans.some((span) => span.reason === "filler")).toBe(true);
		expect(result.retentionRatio).toBeGreaterThan(0.5);
		expect(result.tooAggressive).toBe(false);
	});
});

describe("voiceover scheduling and layout", () => {
	it("selects usable takes and shifts colliding beats without overlap", () => {
		const takes = [
			take({ id: "t1", selected: false, verdict: "retake", muted: true }),
			take({ id: "t2", selected: true, durationSec: 4, trimEndSec: 4 }),
		];
		expect(selectedTakeForBeat("beat_1", takes)?.id).toBe("t2");
		const placements = scheduleVoiceover(
			[beat({ id: "b1", anchorSec: 0 }), beat({ id: "b2", anchorSec: 1 })],
			[
				take({ id: "t1", beatId: "b1", durationSec: 4, trimStartSec: 0, trimEndSec: 4 }),
				take({ id: "t2", beatId: "b2", durationSec: 3, trimStartSec: 0, trimEndSec: 3 }),
			],
			{ maxShiftSec: 2 },
		);
		expect(placements).toHaveLength(2);
		expect(placements[1].startSec).toBeGreaterThanOrEqual(placements[0].endSec);
		expect(placements[1].driftSec).toBeGreaterThan(0);
	});

	it("derives a gap-free layout partition and freeze holds", () => {
		const segments = deriveLayoutSegments({
			segments: [{ startSec: 0, endSec: 10, punchIn: true }],
			defaultLayout: "picture-in-picture",
			pauses: [{ startSec: 3, endSec: 5 }],
			hideDuringPauses: true,
		});
		expect(segments.map((s) => [s.startSec, s.endSec, s.layout])).toEqual([[0, 10, "camera-only"]]);
		const mixed = deriveLayoutSegments({
			segments: [
				{ startSec: 0, endSec: 4 },
				{ startSec: 4, endSec: 8 },
			],
			defaultLayout: "picture-in-picture",
			pauses: [{ startSec: 1, endSec: 2 }],
			hideDuringPauses: true,
		});
		expect(mixed.map((s) => s.layout)).toEqual([
			"picture-in-picture",
			"hidden",
			"picture-in-picture",
		]);
		for (let i = 1; i < mixed.length; i++) {
			expect(mixed[i].startSec).toBeCloseTo(mixed[i - 1].endSec, 5);
		}
		expect(deriveFreezeHolds(10, [{ startSec: 1, endSec: 4 }])).toEqual([
			{ startSec: 0, endSec: 1 },
			{ startSec: 4, endSec: 10 },
		]);
	});
});

describe("voiceover screen supplement rail", () => {
	const clip = (overrides: Partial<VoiceoverScreenClip> = {}): VoiceoverScreenClip => ({
		id: "sc1",
		assetId: "asset_screen",
		outputStartMs: 2000,
		outputEndMs: 6000,
		sourceStartMs: 1000,
		sourceEndMs: 5000,
		speed: 1,
		origin: "user",
		reason: "",
		...overrides,
	});

	it("maps output and source clocks and reports three frame states", () => {
		const c = clip({
			speed: 2,
			outputStartMs: 1000,
			outputEndMs: 3000,
			sourceStartMs: 0,
			sourceEndMs: 4000,
		});
		expect(outputToSourceMs(c, 2000)).toBe(2000);
		expect(sourceToOutputMs(c, 2000)).toBe(2000);
		const list = [clip()];
		expect(screenFrameAt(list, 1000).kind).toBe("portrait");
		const active = screenFrameAt(list, 3000);
		expect(active.kind).toBe("screen");
		if (active.kind === "screen") expect(active.sourceMs).toBe(2000);
		const frozen = screenFrameAt(list, 9000);
		expect(frozen.kind).toBe("freeze");
		if (frozen.kind === "freeze") expect(frozen.sourceMs).toBe(5000);
	});

	it("applies last-write-wins, range replacement, gaps and recording creation", () => {
		const first = clip({
			id: "a",
			outputStartMs: 0,
			outputEndMs: 5000,
			sourceStartMs: 0,
			sourceEndMs: 5000,
		});
		const second = clip({
			id: "b",
			outputStartMs: 2000,
			outputEndMs: 4000,
			sourceStartMs: 0,
			sourceEndMs: 2000,
		});
		const placed = placeScreenClip([first], second);
		expect(placed.map((item) => [item.outputStartMs, item.outputEndMs])).toEqual([
			[0, 2000],
			[2000, 4000],
			[4000, 5000],
		]);
		const replaced = replaceScreenRange(placed, 3000, 4500, null);
		expect(resolveScreenGaps(replaced, 6000)).toEqual([
			{ startMs: 3000, endMs: 4500 },
			{ startMs: 5000, endMs: 6000 },
		]);
		const recorded = buildRecordedScreenClip({
			id: "rec1",
			assetId: "asset_rec",
			atOutputMs: 12000,
			outputLengthMs: 3000,
		});
		expect(recorded.outputStartMs).toBe(12000);
		expect(recorded.outputEndMs).toBe(15000);
		expect(recorded.sourceEndMs).toBe(3000);
	});

	it("audits screen clip overlap, missing asset and gaps", () => {
		const doc = createEmptyDocument({ projectId: "p", title: "t" });
		doc.screenClips = [
			clip({ id: "a", outputStartMs: 0, outputEndMs: 5000 }),
			clip({ id: "b", outputStartMs: 3000, outputEndMs: 8000 }),
		];
		const result = auditScreenClips(doc, 10000);
		const codes = result.issues.map((issue) => issue.code);
		expect(codes).toContain("vo_screen_overlap");
		expect(codes).toContain("vo_screen_missing_asset");
		expect(codes).toContain("vo_screen_gaps");
	});
});

describe("voiceover project materialization and audit", () => {
	it("creates a project and syncs voiceover takes/layouts into existing timeline fields", () => {
		const doc = createVoiceoverDocument({
			projectId: "proj_vo",
			title: "Quick Demo",
			format: "single-concept",
		});
		expect(voiceoverStateOf(doc)?.format).toBe("single-concept");
		const withClip = createEmptyDocument({ projectId: "proj_vo", title: "Quick Demo" });
		const clip = {
			id: "clip_1",
			assetId: "asset_screen",
			timelineStartSec: 0,
			timelineEndSec: 30,
			sourceStartSec: 0,
			wordRefs: [],
			origin: "user" as const,
			reason: "",
		};
		const state = voiceoverStateSchema.parse({
			format: "quick-demo",
			beats: [beat({ anchorSec: 1 })],
			takes: [take()],
			placements: [
				{
					id: "p1",
					beatId: "beat_1",
					takeId: "take_1",
					startSec: 1,
					endSec: 25,
					driftSec: 0,
					slipSec: 0,
				},
			],
			layoutSegments: [
				{ id: "l1", startSec: 0, endSec: 10, layout: "picture-in-picture", reason: "" },
				{ id: "l2", startSec: 10, endSec: 15, layout: "camera-only", reason: "" },
			],
		});
		const next = syncVoiceoverToDocument(
			{
				...withClip,
				assets: [
					assetSchema.parse({
						id: "asset_voice",
						kind: "audio",
						label: "take",
						originalPath: "/tmp/take.wav",
						durationSec: 25,
					}),
				],
				timeline: { ...withClip.timeline, clips: [clip] },
			},
			state,
		);
		expect(next.audioTracks.some((track) => (track.trackId ?? track.id).startsWith("vo:"))).toBe(
			true,
		);
		expect(next.layoutRegions?.length).toBe(2);
		expect(next.layoutRegions?.[1].preset).toBe("camera-only");
		expect(next.voiceover?.format).toBe("quick-demo");
		const audit = auditVoiceoverState(next, state);
		expect(audit.programmeEndSec).toBe(25);
		expect(audit.issues.some((issue) => issue.code === "vo_out_of_sync")).toBe(false);
	});

	it("reports overlap, drift, missing takes, hide-all and freeze holds", () => {
		const doc = createEmptyDocument({ projectId: "proj_vo", title: "Bad" });
		const state = voiceoverStateSchema.parse({
			format: "quick-demo",
			beats: [beat({ id: "b1", anchorSec: 0 }), beat({ id: "b2", anchorSec: 5 })],
			takes: [take({ id: "t1", beatId: "b1", verdict: "retake", muted: true })],
			placements: [
				{ id: "p1", beatId: "b1", takeId: "t1", startSec: 0, endSec: 8, driftSec: 5, slipSec: 0 },
				{ id: "p2", beatId: "b2", takeId: "t1", startSec: 6, endSec: 7, driftSec: 0, slipSec: 0 },
			],
			layoutSegments: [{ id: "l1", startSec: 0, endSec: 30, layout: "hidden", reason: "" }],
		});
		const audit = auditVoiceoverState(doc, state);
		const codes = audit.issues.map((issue) => issue.code);
		expect(codes).toContain("vo_retake_pending");
		expect(codes).toContain("vo_placement_overlap");
		expect(codes).toContain("vo_drift");
		expect(codes).toContain("vo_layout_hides_all");
		expect(codes).toContain("vo_missing_take_asset");
		expect(codes).toContain("vo_duration_out_of_bounds");
		expect(audit.ok).toBe(false);
	});
});
