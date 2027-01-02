// Additive voiceover project state (voiceover mode). Stored on the document as
// `voiceover`; every field is optional/defaulted so older documents load
// unchanged and an older build simply drops the key on save (no schema bump).
//
// This file is intentionally dependent on zod only: the schema package imports
// it, so nothing here may import the schema package back.

import { z } from "zod";

export const VOICEOVER_FORMATS = [
	"quick-demo",
	"single-concept",
	"tutorial",
	"feature-launch",
] as const;

export const voiceoverFormatSchema = z.enum(VOICEOVER_FORMATS);

export const voiceoverLayoutSchema = z.enum(["picture-in-picture", "camera-only", "hidden"]);

export type VoiceoverFormat = z.infer<typeof voiceoverFormatSchema>;
export type VoiceoverLayout = z.infer<typeof voiceoverLayoutSchema>;

export const voiceoverBeatSchema = z
	.object({
		id: z.string().min(1),
		text: z.string().min(1),
		/** Where on the raw screen recording this line belongs. */
		anchorSec: z.number().nonnegative().default(0),
		/** Allowed schedule window around the anchor. */
		rangeStartSec: z.number().nonnegative().optional(),
		rangeEndSec: z.number().nonnegative().optional(),
		/** Estimated spoken duration when no take has been recorded yet. */
		estimatedSec: z.number().nonnegative().default(0),
		/** Marks a deliberate slow-down/pause to retain during clean-up. */
		keepSlowPause: z.boolean().default(false),
	})
	.refine(
		(beat) => beat.rangeEndSec === undefined || beat.rangeEndSec >= (beat.rangeStartSec ?? 0),
		{
			message: "rangeEndSec must be >= rangeStartSec",
			path: ["rangeEndSec"],
		},
	);

export const voiceoverChecklistSchema = z.object({
	cleanlySpoken: z.boolean().default(true),
	botchedOrRepeated: z.boolean().default(false),
	longPausing: z.boolean().default(false),
	laneReadable: z.boolean().default(true),
	promiseDelivered: z.boolean().default(true),
});

export const voiceoverMeasurementsSchema = z.object({
	peakDb: z.number().default(-60),
	rmsDb: z.number().default(-60),
	floorDb: z.number().default(-60),
	clippedSamples: z.number().int().nonnegative().default(0),
	silenceSpans: z
		.array(z.object({ startSec: z.number().nonnegative(), endSec: z.number().nonnegative() }))
		.default([]),
	speechSpans: z
		.array(z.object({ startSec: z.number().nonnegative(), endSec: z.number().nonnegative() }))
		.default([]),
});

export const voiceoverTakeVerdictSchema = z.enum([
	"accept",
	"soft-retake",
	"retake",
	"needs-decision",
	"rejected",
]);

export const voiceoverTakeSchema = z.object({
	id: z.string().min(1),
	beatId: z.string().min(1),
	assetId: z.string().min(1),
	path: z.string().min(1),
	attempt: z.number().int().min(1).default(1),
	durationSec: z.number().nonnegative(),
	measurements: voiceoverMeasurementsSchema.default({
		peakDb: -60,
		rmsDb: -60,
		floorDb: -60,
		clippedSamples: 0,
		silenceSpans: [],
		speechSpans: [],
	}),
	checklist: voiceoverChecklistSchema.default({
		cleanlySpoken: true,
		botchedOrRepeated: false,
		longPausing: false,
		laneReadable: true,
		promiseDelivered: true,
	}),
	verdict: voiceoverTakeVerdictSchema.default("accept"),
	reason: z.string().default(""),
	trimStartSec: z.number().nonnegative().default(0),
	trimEndSec: z.number().nonnegative().optional(),
	slipSec: z.number().default(0),
	selected: z.boolean().default(false),
	muted: z.boolean().default(false),
});

export const voiceoverPlacementSchema = z.object({
	id: z.string().min(1),
	beatId: z.string().min(1),
	takeId: z.string().min(1),
	startSec: z.number().nonnegative(),
	endSec: z.number().nonnegative(),
	driftSec: z.number().default(0),
	slipSec: z.number().default(0),
});

export const voiceoverLayoutSegmentSchema = z
	.object({
		id: z.string().min(1),
		startSec: z.number().nonnegative(),
		endSec: z.number().nonnegative(),
		layout: voiceoverLayoutSchema,
		reason: z.string().default(""),
	})
	.refine((segment) => segment.endSec >= segment.startSec, {
		message: "endSec must be >= startSec",
		path: ["endSec"],
	});

export const voiceoverRoomToneSchema = z.object({
	path: z.string().min(1).optional(),
	assetId: z.string().min(1).optional(),
	durationSec: z.number().positive(),
	gainDb: z.number().default(-48),
});

export const voiceoverSlateSchema = z.object({
	title: z.string().min(1),
	format: voiceoverFormatSchema,
	cue: z.string().default(""),
	holdSec: z.number().nonnegative().default(1.5),
	devTag: z.string().default("DEV PREVIEW"),
	showOnEveryTake: z.boolean().default(false),
});

export const voiceoverFreezeHoldSchema = z.object({
	id: z.string().min(1),
	startSec: z.number().nonnegative(),
	endSec: z.number().nonnegative(),
	reason: z.string().default(""),
});

export const voiceoverStateSchema = z.object({
	version: z.literal(1).default(1),
	format: voiceoverFormatSchema.default("quick-demo"),
	mode: z.enum(["voiceover-only", "with-screen"]).default("voiceover-only"),
	paused: z.boolean().default(false),
	beats: z.array(voiceoverBeatSchema).default([]),
	takes: z.array(voiceoverTakeSchema).default([]),
	placements: z.array(voiceoverPlacementSchema).default([]),
	layoutSegments: z.array(voiceoverLayoutSegmentSchema).default([]),
	freezeHolds: z.array(voiceoverFreezeHoldSchema).default([]),
	roomTone: voiceoverRoomToneSchema.nullable().default(null),
	slate: voiceoverSlateSchema.nullable().default(null),
	hideDuringPauses: z.boolean().default(false),
	hideOnClickOverlap: z.boolean().default(false),
});

export const voiceoverScreenClipSchema = z
	.object({
		id: z.string().min(1),
		assetId: z.string().min(1),
		outputStartMs: z.number().nonnegative(),
		outputEndMs: z.number().nonnegative(),
		sourceStartMs: z.number().nonnegative().default(0),
		sourceEndMs: z.number().nonnegative(),
		speed: z.number().positive().default(1),
		cursorPath: z.string().optional(),
		eventsPath: z.string().optional(),
		origin: z.enum(["user", "agent", "system"]).default("user"),
		reason: z.string().default(""),
	})
	.refine((clip) => clip.outputEndMs > clip.outputStartMs, {
		message: "outputEndMs must be greater than outputStartMs",
		path: ["outputEndMs"],
	})
	.refine((clip) => clip.sourceEndMs > clip.sourceStartMs, {
		message: "sourceEndMs must be greater than sourceStartMs",
		path: ["sourceEndMs"],
	});

export type VoiceoverScreenClip = z.infer<typeof voiceoverScreenClipSchema>;
export type PresentationMode = "screen" | "voiceover";

export type VoiceoverBeat = z.infer<typeof voiceoverBeatSchema>;
export type VoiceoverChecklist = z.infer<typeof voiceoverChecklistSchema>;
export type VoiceoverMeasurements = z.infer<typeof voiceoverMeasurementsSchema>;
export type VoiceoverTakeVerdict = z.infer<typeof voiceoverTakeVerdictSchema>;
export type VoiceoverTake = z.infer<typeof voiceoverTakeSchema>;
export type VoiceoverPlacement = z.infer<typeof voiceoverPlacementSchema>;
export type VoiceoverLayoutSegment = z.infer<typeof voiceoverLayoutSegmentSchema>;
export type VoiceoverRoomTone = z.infer<typeof voiceoverRoomToneSchema>;
export type VoiceoverSlate = z.infer<typeof voiceoverSlateSchema>;
export type VoiceoverFreezeHold = z.infer<typeof voiceoverFreezeHoldSchema>;
export type VoiceoverState = z.infer<typeof voiceoverStateSchema>;
