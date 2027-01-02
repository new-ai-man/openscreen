import { describe, expect, it } from "vitest";
import { documentFingerprint } from "./context";
import { createVoiceoverDocument } from "./project";
import { applyLayoutSegmentEdit } from "./proposal";
import { buildVoiceoverRenderDocument } from "./render";
import { voiceoverScreenClipSchema } from "./schema";

function baseDocument() {
	const base = createVoiceoverDocument({ projectId: "p", title: "VO", format: "tutorial" });
	return {
		...base,
		assets: [
			{
				id: "cam",
				kind: "video" as const,
				label: "Camera",
				originalPath: "/tmp/camera.mp4",
				durationSec: 10,
				cameraTrack: null,
			},
			{
				id: "screen",
				kind: "video" as const,
				label: "Screen",
				originalPath: "/tmp/screen.mp4",
				durationSec: 10,
				cameraTrack: null,
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "main",
					assetId: "cam",
					sourceStartSec: 0,
					sourceEndSec: 10,
					timelineStartSec: 0,
					timelineEndSec: 10,
					wordRefs: [],
					origin: "user" as const,
					reason: "main",
				},
			],
		},
		voiceover: {
			...base.voiceover!,
			placements: [
				{ id: "pl", beatId: "b", takeId: "t", startSec: 0, endSec: 10, driftSec: 0, slipSec: 0 },
			],
		},
	};
}

describe("voiceover render projection", () => {
	it("projects screen clips, held gaps and portrait before the first screen clip", () => {
		const document = {
			...baseDocument(),
			screenClips: [
				voiceoverScreenClipSchema.parse({
					id: "s1",
					assetId: "screen",
					outputStartMs: 2000,
					outputEndMs: 5000,
					sourceStartMs: 0,
					sourceEndMs: 3000,
				}),
				voiceoverScreenClipSchema.parse({
					id: "s2",
					assetId: "screen",
					outputStartMs: 7000,
					outputEndMs: 9000,
					sourceStartMs: 0,
					sourceEndMs: 2000,
				}),
			],
		};
		const rendered = buildVoiceoverRenderDocument(document);
		expect(
			rendered.timeline.clips.map((clip) => [clip.timelineStartSec, clip.timelineEndSec]),
		).toEqual([
			[0, 2],
			[2, 5],
			[5, 7],
			[7, 9],
			[9, 10],
		]);
		const [, screen, freeze, screen2, freeze2] = rendered.timeline.clips;
		expect(screen.screenSourceStartSec).toBe(0);
		expect(screen.webcamSourceStartSec).toBe(2);
		expect(freeze.freezeAtSec).toBeDefined();
		expect(freeze.freezeAtSec).toBe(3);
		expect(freeze2.freezeAtSec).toBe(2);
		expect(freeze.webcamSourceStartSec).toBe(5);
		expect(screen2.screenSourceStartSec).toBe(0);
		expect(rendered.layoutRegions?.map((region) => region.preset)).toEqual([
			"camera-only",
			"picture-in-picture",
			"picture-in-picture",
			"picture-in-picture",
			"picture-in-picture",
		]);
		// Idempotent: the rendered copy is not wrapped again.
		expect(buildVoiceoverRenderDocument(rendered)).toBe(rendered);
	});

	it("maps speed onto the screen clock without stretching the clip output window", () => {
		const document = {
			...baseDocument(),
			screenClips: [
				voiceoverScreenClipSchema.parse({
					id: "fast",
					assetId: "screen",
					outputStartMs: 2000,
					outputEndMs: 4000,
					sourceStartMs: 1000,
					sourceEndMs: 5000,
					speed: 2,
				}),
			],
		};
		const screen = buildVoiceoverRenderDocument(document).timeline.clips[1];
		expect(screen).toMatchObject({
			sourceStartSec: 2,
			sourceEndSec: 4,
			timelineStartSec: 2,
			timelineEndSec: 4,
			screenSourceStartSec: 1,
			screenSpeed: 2,
		});
	});

	it("applies per-range portrait layouts and clears them back to automatic", () => {
		const document = {
			...baseDocument(),
			screenClips: [
				voiceoverScreenClipSchema.parse({
					id: "s1",
					assetId: "screen",
					outputStartMs: 0,
					outputEndMs: 4000,
					sourceEndMs: 4000,
				}),
			],
		};
		const full = applyLayoutSegmentEdit(
			document,
			{ startSec: 1, endSec: 2, layout: "camera-only" },
			documentFingerprint(document),
		);
		expect(
			buildVoiceoverRenderDocument(full).layoutRegions?.find((r) => r.startMs === 1000)?.preset,
		).toBe("camera-only");
		const hidden = applyLayoutSegmentEdit(
			full,
			{ startSec: 2, endSec: 3, layout: "hidden" },
			documentFingerprint(full),
		);
		expect(
			buildVoiceoverRenderDocument(hidden).layoutRegions?.find((r) => r.startMs === 2000)?.preset,
		).toBe("no-webcam");
		const cleared = applyLayoutSegmentEdit(
			hidden,
			{ startSec: 1, endSec: 3, layout: null },
			documentFingerprint(hidden),
		);
		expect(cleared.voiceover?.layoutSegments.some((s) => s.startSec >= 1 && s.endSec <= 3)).toBe(
			false,
		);
	});
});
