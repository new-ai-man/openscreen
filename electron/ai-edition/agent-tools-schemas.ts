import { z } from "zod";

import { CHAPTER_TITLE_MAX_CHARS, MAX_CHAPTERS } from "../../src/lib/ai-edition/chapters";

import { AUDIO_FADE_MAX_MS } from "../../src/lib/ai-edition/document/audioTracks";

import {
	EDIT_CANDIDATE_KINDS,
	EDIT_PLAN_STYLES,
	MAX_EDIT_PLAN_CANDIDATES,
} from "../../src/lib/ai-edition/edit-plan";
import {
	type AxcutDocument,
	blurDataSchema,
	clipCropRegionSchema,
	figureDataSchema,
	shaderEffectKeyframeSchema,
	shaderEffectParamSchema,
	shaderEffectValueSchema,
} from "../../src/lib/ai-edition/schema";

import {
	MAX_ZOOM_SCALE,
	MIN_ZOOM_SCALE,
	zoomLevelFor,
} from "../../src/lib/ai-edition/timeline/zoom-scale";

import { LAYOUT_PRESETS } from "../../src/lib/layoutTypes";
import { SETTING_BOUNDS } from "../../src/lib/projectDefaults";
import { TEXT_FONT_FAMILIES } from "../../src/lib/textFonts";

import { zoomScaleLimit } from "../../src/native/sceneDescription";
import { ASPECT_RATIO_PRESETS } from "../../src/utils/aspectRatioUtils";
import type { AgentToolExecution } from "./agent-tools-helpers";
import { failure } from "./agent-tools-helpers";
import { CAPTION_TOOL_NAMES, MUTATING_CAPTION_TOOLS } from "./caption-tools";

export const secondsSchema = z.number().finite().nonnegative();

/** Span given to an agent-placed audio track when the asset has no probed duration
 *  yet. Short on purpose: a wrong guess the user has to lengthen beats one that
 *  silently covers the whole programme. */
export const DEFAULT_AGENT_AUDIO_SEC = 10;

export const addTrimArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
	assetId: z.string().min(1).optional(),
	// A cut belongs to ONE clip. Without this, a project where two clips draw from the same
	// asset (a duplicated clip) cannot say which of them the model meant, and the cut lands
	// on both. Resolved from the source range when the model omits it and only one clip
	// matches; ambiguity is reported back rather than guessed.
	clipId: z.string().min(1).optional(),
	reason: z.string().default(""),
});

/**
 * ponytail: the element schema is `addTrimArgs` itself, not a copy of it.
 *
 * A batch is N unitary calls and nothing else — same validation, same clip
 * resolution, same refusal wording — so the two can never drift into meaning
 * different things. A separate element schema would be one more place to forget
 * `clipId` the next time the unitary one grows a field.
 *
 * The `union(…, unknown)` is what makes "each item stands or falls alone" true for
 * MALFORMED items too, not just unplaceable ones. A bare `z.array(addTrimArgs)`
 * rejects the whole call the moment one entry is bad — and it rejects it in
 * LangChain, before `applyBatch` runs — so nine good cuts would be thrown away
 * with the tenth and `refused[index]` could never name it. Advertising the
 * union keeps the element shape in the JSON schema the model reads (it shows up
 * as `anyOf: [addTrim, {}]`) while letting a bad entry through to the unitary
 * executor, which refuses it by itself with the wording it always uses.
 *
 * No cap on the array. A half-hour recording has hundreds of silences, and the
 * point of this tool is precisely that it should not have to guess how many are
 * too many. Picking a number here would repeat the mistake `getTranscript` made
 * with its 800.
 */
export const addTrimsArgs = z.object({
	ranges: z.array(z.union([addTrimArgs, z.unknown()])).min(1),
});

export const removeWordsArgs = z.object({
	assetId: z.string().min(1).optional(),
	wordIds: z.array(z.string().min(1)).min(1),
});

export const setTrimArgs = z.object({
	trimRangeId: z.string().min(1),
	startSec: secondsSchema,
	endSec: secondsSchema,
});

/** A crop the frame can hold: a non-empty rectangle inside it, in 0–1 fractions. */
export const cropRegionArgs = clipCropRegionSchema.refine(
	(c) => c.width > 0 && c.height > 0 && c.x + c.width <= 1 + 1e-6 && c.y + c.height <= 1 + 1e-6,
	"cropRegion must be a non-empty rectangle inside the frame: width and height above 0, x + width and y + height at most 1.",
);

export const setClipRangeArgs = z.object({
	clipId: z.string().min(1),
	sourceStartSec: secondsSchema.optional(),
	sourceEndSec: secondsSchema.optional(),
	cropRegion: cropRegionArgs
		.nullable()
		.optional()
		.describe(
			"The part of the source frame this clip shows, as 0–1 fractions of it ({x, y, width, height}); null shows the whole frame again.",
		),
	rotation: z
		.union([z.literal(0), z.literal(180)])
		.optional()
		.describe(
			"Turns the clip's picture: 180 shows it upside down (a camera mounted the wrong way up), 0 upright again.",
		),
});

/** `beforeClipId`, never an index, for the reason `moveClipArgs` gives. */
export const insertClipArgs = z.object({
	assetId: z.string().min(1),
	beforeClipId: z.string().min(1).nullish(),
	sourceStartSec: secondsSchema.default(0),
	sourceEndSec: secondsSchema.optional(),
});

export const duplicateClipArgs = z.object({
	clipId: z.string().min(1),
});

export const addAutoZoomsArgs = z.object({});

export const setAspectRatioArgs = z.object({
	aspectRatio: z
		.string()
		.describe(
			`"auto", one of ${ASPECT_RATIO_PRESETS.join(", ")}, or a token from getCurrentDocument's settingsContext.originalAspectRatios.`,
		),
});

export const replaceTimelineArgs = z.object({
	intervals: z.array(z.object({ startSec: secondsSchema, endSec: secondsSchema })).min(1),
	reason: z.string().default(""),
});

/**
 * ponytail: `beforeClipId`, never an index.
 *
 * `moveClip` (document/timeline.ts) takes an `insertIndex` interpreted against
 * the array AFTER the moved clip is removed — V4Timeline does the `-1` by hand
 * at its call site, with a comment about it. That is a fine internal contract
 * and a terrible one to hand a language model: off by one is silent here, and
 * "put the demo first" would land it second. A neighbour's id has no such
 * ambiguity. Null (or omitted) means last, which is the only position no
 * existing clip can name.
 *
 * There is deliberately NO `reason` field: `reason` is the clip's label ("intro",
 * "demo"), the only thing in the snapshot that lets the model tell two clips
 * apart. A reorder must not be able to overwrite it.
 */
export const moveClipArgs = z.object({
	clipId: z.string().min(1),
	beforeClipId: z.string().min(1).nullish(),
});

export const getTranscriptArgs = z.object({
	assetId: z.string().min(1).optional(),
});

// ponytail: an assetId, never a path. The model names a row of the document and
// the runtime resolves it to `asset.originalPath` behind the allow-list; letting
// it name a file instead would turn a read-only reporting tool into an arbitrary
// JSON reader on the user's disk.
export const getCursorTrackArgs = z.object({
	assetId: z.string().min(1).optional(),
});

// Effects (zoom / speed / annotation) are authored in *virtual* (edited-
// timeline) seconds — the position on the ruler the user sees — unlike clips
// and trims, which are source-time. The executor converts to the stored ms.
export const depthSchema = z.number().int().min(1).max(6);
export const focusSchema = z.object({ cx: z.number().min(0).max(1), cy: z.number().min(0).max(1) });

/** The zoom's 3D camera, as the editor's "3D camera" control offers it: the screen turned left or
 *  right, the camera orbiting the screen, or `none` for a flat screen. Stored and read back
 *  (getCurrentDocument) as `rotationPreset`, absent when flat. */
export const rotationPresetSchema = z.enum(["none", "left", "right", "orbit"]);

/** The inspector's focus mode: `manual` holds `focus`, `auto` follows the recorded pointer. */
export const focusModeSchema = z.enum(["manual", "auto"]);

/** The inspector's free zoom level: a factor, refused outside the range it accepts. The clip's own
 *  limit (`zoomScaleLimit`) is checked once the zoom is placed, as the inspector checks it. */
export const customScaleSchema = z
	.number()
	.min(MIN_ZOOM_SCALE)
	.max(MAX_ZOOM_SCALE)
	.describe(
		`A free zoom level, as a factor (${MIN_ZOOM_SCALE}–${MAX_ZOOM_SCALE}, e.g. 2 for 2×), in place of depth. Refused past the clip's own limit, the deepest its recording takes before it blurs; the refusal names it.`,
	);

export const addZoomArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
	// No schema default: the MCP server, the in-app agent and addZooms all parse the arguments
	// before the tool runs, and a default filled in there reads as a depth passed next to
	// customScale. The handler applies 3 when neither level is given.
	depth: depthSchema
		.optional()
		.describe("Defaults to 3 when neither depth nor customScale is given."),
	focus: focusSchema.default({ cx: 0.5, cy: 0.5 }),
	rotationPreset: rotationPresetSchema.default("none"),
	focusMode: focusModeSchema.default("manual"),
	hideCursor: z.boolean().default(false),
	customScale: customScaleSchema.optional(),
});

/** A zoom with its 3D camera set: `none` drops the key, as a flat zoom never carries it. */
export function withRotationPreset<Z extends { rotationPreset?: unknown }>(
	zoom: Z,
	preset: z.infer<typeof rotationPresetSchema>,
): Z {
	const { rotationPreset: _previous, ...flat } = zoom;
	return (preset === "none" ? flat : { ...flat, rotationPreset: preset }) as Z;
}

/** `customScale` as the inspector's typed level writes it: to the hundredth, and a level the depth
 *  table has as that depth (`zoomLevelFor`). Empty when the caller passed none. */
export function zoomLevelArg(customScale: number | undefined): {
	depth?: 1 | 2 | 3 | 4 | 5 | 6;
	customScale?: number;
} {
	return customScale === undefined ? {} : zoomLevelFor(Math.round(customScale * 100) / 100);
}

/** depth and customScale are two ways of saying one thing: both at once has no single meaning. */
export function refuseTwoLevels(args: unknown): AgentToolExecution | null {
	const raw = (args ?? {}) as { depth?: unknown; customScale?: unknown };
	return raw.depth !== undefined && raw.customScale !== undefined
		? failure("Pass depth or customScale, not both: they set the same zoom level.")
		: null;
}

/**
 * The inspector's bound on a typed level: the deepest the clip under the zoom takes before its
 * recording blurs (`zoomScaleLimit`, the bound the scene applies), the tightest over every
 * fragment. Refused rather than clamped, as the inspector refuses it, so the caller hears the limit.
 */
export function refuseScalePastLimit(
	next: AxcutDocument,
	ids: string[],
	customScale: number | undefined,
): AgentToolExecution | null {
	if (customScale === undefined) return null;
	const scale = Math.round(customScale * 100) / 100;
	const limit = Math.min(...ids.map((id) => zoomScaleLimit(next, id)));
	return scale > limit
		? failure(
				`The zoom was NOT written: customScale ${scale} is deeper than this clip takes (${limit}× at most), past which its recording blurs. Pick ${limit} or less.`,
			)
		: null;
}

/** focusMode, hideCursor and customScale as the snapshot reports them, for a write's result. */
export function zoomBehaviourReport(
	zoom: AxcutDocument["zoomRanges"][number],
	document: AxcutDocument,
): Record<string, unknown> {
	const autoFocusAll = (document.legacyEditor as Record<string, unknown> | null)?.autoFocusAll;
	return {
		focusMode: autoFocusAll === true ? "auto" : (zoom.focusMode ?? "manual"),
		...(autoFocusAll === true && zoom.focusMode !== "auto"
			? { focusModeOverriddenByAutoFocusAll: true }
			: {}),
		...(zoom.hideCursor ? { hideCursor: true } : {}),
		...(zoom.customScale != null ? { customScale: zoom.customScale } : {}),
	};
}

/** Same contract as `addTrimsArgs`: the element schema IS the unitary one, and
 *  it is advertised rather than enforced so a bad region is refused by itself. */
export const addZoomsArgs = z.object({
	regions: z.array(z.union([addZoomArgs, z.unknown()])).min(1),
});

export const setZoomArgs = z.object({
	zoomId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
	depth: depthSchema.optional(),
	focus: focusSchema.optional(),
	rotationPreset: rotationPresetSchema.optional(),
	focusMode: focusModeSchema.optional(),
	hideCursor: z.boolean().optional(),
	customScale: customScaleSchema.optional(),
});

// The bound every speed reader applies (`readSpeedRegions`): refused here, so the agent hears
// why instead of seeing its 100x quietly play at 16x.
export const speedSchema = z
	.number()
	.min(SETTING_BOUNDS.playbackSpeed[0])
	.max(SETTING_BOUNDS.playbackSpeed[1]);

export const addSpeedArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
	speed: speedSchema.default(1.5),
});

export const setSpeedArgs = z.object({
	speedId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
	speed: speedSchema.optional(),
});

/** How a text annotation looks: the settings the editor's inspector offers for one. */
export const annotationLookArgs = {
	fontSize: z
		.number()
		.min(8)
		.max(200)
		.optional()
		.describe("Text size; 32 is the editor's default, a title reads well at 56 to 80."),
	fontFamily: z
		.enum(TEXT_FONT_FAMILIES)
		.optional()
		.describe("Typeface: one of the families the app ships and draws. Inter by default."),
	color: z.string().optional().describe("Text colour, a CSS colour such as #ffffff."),
	background: z
		.string()
		.optional()
		.describe('Colour of the plate behind the text, or "none" for no plate.'),
	bold: z.boolean().optional(),
	animation: z
		.enum(["none", "fade", "rise", "pop", "slide-left", "typewriter", "pulse"])
		.optional()
		.describe("How the text enters: typewriter types it out, pop springs it in, and so on."),
};

/** The kinds the inspector's type switch offers, image aside: an image needs a file read. */
export const annotationTypeSchema = z
	.enum(["text", "figure", "blur"])
	.describe(
		"text: words on the frame. figure: an arrow. blur: a privacy mask that blurs or pixelates what is under it, such as an email address or a token on screen.",
	);

/** What an arrow or a blur has instead of a text's look: its box, and its own data. */
export const annotationShapeArgs = {
	width: z
		.number()
		.positive()
		.max(100)
		.optional()
		.describe(
			"Box width, in percent of the annotation's box: the output frame for an arrow, the recording's picture for a blur. Not for text, whose box is its words.",
		),
	height: z
		.number()
		.positive()
		.max(100)
		.optional()
		.describe("Box height, in percent of the same box as width."),
	figureData: figureDataSchema.describe("An arrow's direction, colour and stroke width."),
	blurData: blurDataSchema.describe(
		"A blur's look: type blur or mosaic, shape rectangle or oval, color of the mosaic grid, intensity, blockSize.",
	),
};

export const addAnnotationArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
	type: annotationTypeSchema.default("text"),
	text: z.string().default(""),
	x: z.number().min(0).max(100).default(50),
	y: z.number().min(0).max(100).default(50),
	...annotationLookArgs,
	...annotationShapeArgs,
});

export const setAnnotationArgs = z.object({
	annotationId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
	type: annotationTypeSchema.optional(),
	text: z.string().optional(),
	x: z.number().min(0).max(100).optional(),
	y: z.number().min(0).max(100).optional(),
	...annotationLookArgs,
	...annotationShapeArgs,
});

/** A track's fade, capped where the inspector's slider stops. */
export const fadeMsSchema = z.number().int().min(0).max(AUDIO_FADE_MAX_MS);

export const addAudioArgs = z.object({
	assetId: z.string().min(1),
	startSec: secondsSchema,
	endSec: secondsSchema.optional(),
	kind: z.enum(["voiceover", "music"]).default("music"),
	offsetSec: secondsSchema.default(0),
	gainDb: z.number().min(-60).max(12).default(0),
	fadeInMs: fadeMsSchema.default(0),
	fadeOutMs: fadeMsSchema.default(0),
});

export const setAudioArgs = z.object({
	audioId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
	kind: z.enum(["voiceover", "music"]).optional(),
	offsetSec: secondsSchema.optional(),
	gainDb: z.number().min(-60).max(12).optional(),
	muted: z.boolean().optional(),
	loop: z.boolean().optional(),
	fadeInMs: fadeMsSchema.optional(),
	fadeOutMs: fadeMsSchema.optional(),
});

export const addCameraFullscreenArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
});

export const effectTargetSchema = z.enum(["image", "text", "both"]);
export const effectValuesSchema = z.record(z.string(), shaderEffectValueSchema);
// Per parameter, its whole keyframe list; an empty list removes that parameter's animation.
export const effectAnimateSchema = z.record(
	z.string(),
	z.array(shaderEffectKeyframeSchema).max(64),
);
// The file of the image an effect reads: OpenScreen keeps its own copy of it.
export const effectImagePathSchema = z.string().min(1).max(4096);

export const addEffectArgs = z.object({
	startSec: secondsSchema,
	endSec: secondsSchema,
	effectId: z.string().min(1).optional(),
	effect: z
		.object({
			name: z.string().min(1).max(60),
			description: z.string().max(500),
			code: z.string().min(1).max(65_536),
			params: z.array(shaderEffectParamSchema).max(32).optional(),
			image: effectImagePathSchema.optional(),
		})
		.optional(),
	values: effectValuesSchema.optional(),
	animate: effectAnimateSchema.optional(),
	target: effectTargetSchema.optional(),
});

export const setEffectArgs = z.object({
	effectRegionId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
	values: effectValuesSchema.optional(),
	animate: effectAnimateSchema.optional(),
	target: effectTargetSchema.optional(),
});

export const setEffectDefinitionArgs = z.object({
	effectId: z.string().min(1),
	name: z.string().min(1).max(60).optional(),
	description: z.string().max(500).optional(),
	code: z.string().min(1).max(65_536).optional(),
	params: z.array(shaderEffectParamSchema).max(32).optional(),
	// A file to read from now on, or `null` to take the image away.
	image: effectImagePathSchema.nullable().optional(),
});

export const getEffectArgs = z.object({
	effectId: z.string().min(1),
});

export const setCameraFullscreenArgs = z.object({
	cameraFullscreenId: z.string().min(1),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
});

export const getTranscriptWordsArgs = z.object({
	assetId: z.string().min(1).optional(),
	startSec: secondsSchema.optional(),
	endSec: secondsSchema.optional(),
});

export const setWordTextArgs = z.object({
	wordId: z.string().min(1),
	text: z.string(),
	assetId: z.string().min(1).optional(),
});

export const removeTrimArgs = z.object({
	trimRangeId: z.string().min(1),
});

export const addLayoutChangeArgs = z.object({
	timeSec: secondsSchema,
	preset: z.enum(LAYOUT_PRESETS),
});
export const setLayoutPresetArgs = z.object({
	layoutId: z.string().min(1),
	preset: z.enum(LAYOUT_PRESETS),
});
export const moveLayoutBoundaryArgs = z.object({
	layoutId: z.string().min(1),
	timeSec: secondsSchema,
});

export const removeModifierArgs = z.object({
	id: z.string().min(1),
});

export const removeClipArgs = z.object({
	clipId: z.string().min(1),
});

export const editPlanOptionsSchema = z.object({
	assetId: z.string().min(1).optional(),
	fillers: z.array(z.string().min(1)).max(200).optional(),
	minPauseSec: z.number().min(0.1).max(30).optional(),
	keepPauseSec: z.number().min(0).max(2).optional(),
	style: z.enum(EDIT_PLAN_STYLES).optional(),
	include: z.array(z.enum(EDIT_CANDIDATE_KINDS)).min(1).optional(),
	maxCandidates: z.number().int().min(1).max(MAX_EDIT_PLAN_CANDIDATES).optional(),
});

export const proposeEditPlanArgs = editPlanOptionsSchema;

export const editPlanDecisionSchema = z.object({
	candidateId: z.string().min(1),
	action: z.enum(["cut", "keep", "review"]),
});

export const applyEditPlanArgs = z.object({
	decisions: z.array(editPlanDecisionSchema).max(MAX_EDIT_PLAN_CANDIDATES * 2),
	allowReview: z.boolean().optional(),
	options: editPlanOptionsSchema.optional(),
});

export const cleanupCaptionsArgs = z.object({
	assetId: z.string().min(1).optional(),
	stripFillers: z.boolean().optional(),
	fillers: z.array(z.string().min(1)).max(200).optional(),
	fixSplitWords: z.boolean().optional(),
	dedupeRepeats: z.boolean().optional(),
	fixCasing: z.boolean().optional(),
	rules: z
		.array(
			z.object({
				find: z.string().min(1),
				replace: z.string(),
				regex: z.boolean().optional(),
				caseSensitive: z.boolean().optional(),
			}),
		)
		.max(100)
		.optional(),
});

export const importSubtitlesArgs = z.object({
	assetId: z.string().min(1).optional(),
	format: z.enum(["auto", "srt", "vtt", "ass", "ssa"]).optional(),
	language: z.string().min(1).max(35).optional(),
	content: z.string().min(1).max(500_000),
});

export const proposeChaptersArgs = z.object({
	targetChapterSec: z.number().min(5).max(600).optional(),
	minChapterSec: z.number().min(1).max(300).optional(),
	maxChapters: z.number().int().min(1).max(MAX_CHAPTERS).optional(),
});

export const setChaptersArgs = z.object({
	chapters: z
		.array(
			z.object({
				title: z.string().min(1).max(CHAPTER_TITLE_MAX_CHARS),
				startSec: z.number().min(0),
			}),
		)
		.max(MAX_CHAPTERS),
});

/**
 * Every tool the model is handed, in the order `buildTools` builds them.
 *
 * The roster lives here, beside `MUTATING_TOOL_NAMES`, rather than in
 * `deep-agent/service.ts` where `buildTools` is: the workbench needs to name the
 * surface from its L0 layer, and importing the service would drag LangChain into
 * a layer that deliberately runs on zod and pure document helpers alone.
 *
 * It is hand-written — the schemas differ per tool, so nothing can generate it —
 * but it is not free-floating: `deep-agent/service.test.ts` asserts it equals
 * `buildTools(...).map(t => t.name)`, and that test runs in CI. Adding a tool
 * without adding it here fails the suite.
 *
 * ponytail: there used to be two more copies of this list, one in that test and
 * one in `workbench/lib/prompts.ts`, neither derived from anything. The
 * workbench's copy sat at 19 entries from the day it was written while the agent
 * grew to 21 (`addTrims`/`addZooms`, commit 560d368e). Nothing caught it,
 * because `npm run wb` is not part of CI — so the bench asserted a surface the
 * product had not had for some time.
 */
export const OPENSCREEN_TOOL_NAMES = [
	"getCurrentDocument",
	"getTranscript",
	"getTranscriptWords",
	"getCursorTrack",
	"setWordText",
	"removeWords",
	"addTrim",
	"addTrims",
	"setTrim",
	"setClipRange",
	"moveClip",
	"insertClip",
	"duplicateClip",
	"replaceTimeline",
	"addZoom",
	"addZooms",
	"addAutoZooms",
	"setZoom",
	"addSpeed",
	"setSpeed",
	"addAnnotation",
	"setAnnotation",
	"addLayoutChange",
	"setLayoutPreset",
	"moveLayoutBoundary",
	"addEffect",
	"setEffect",
	"setEffectDefinition",
	"getEffect",
	"addAudio",
	"setAudio",
	"removeTrim",
	"removeModifier",
	"removeClip",
	"setAspectRatio",
	"setEditorSettings",
	"listStylePresets",
	"applyStylePreset",
	"proposeEditPlan",
	"applyEditPlan",
	"cleanupCaptions",
	"importSubtitles",
	"proposeChapters",
	"setChapters",
	...CAPTION_TOOL_NAMES,
] as const;

/**
 * The tools `createDeepAgent` used to inject on top of ours, over an in-memory
 * backend that was EMPTY and that the model was not told was empty — the
 * mechanical cause of D1, where the agent ran `ls`/`glob` against that sandbox
 * and reported in good faith that the project held no cursor telemetry.
 *
 * The surface is gone, so this is no longer "tools we also get": it is the list
 * of names that must never appear again. A call to one of them now means the
 * model is hallucinating a filesystem it was never offered, which is a rarer but
 * still exact D1 tell — which is why the workbench scores it as well as pinning
 * it here.
 *
 * `execute` is included even though it vanished at runtime: it is in the
 * middleware's list too and only disappeared because the default backend is not
 * a sandbox. A sandbox backend would have made it a 26th tool. The workbench's
 * own copy of this list omitted it, so `isPhantomTool` could not flag the one
 * name a sandbox backend would have brought back.
 */
export const PHANTOM_TOOL_NAMES = [
	"ls",
	"read_file",
	"write_file",
	"edit_file",
	"glob",
	"grep",
	"execute",
	"write_todos",
	"task",
] as const;

/**
 * The tools that change the document. A LIST, not an inference: it gates the
 * checkpoint the chat-service takes before a write and the mutating/non-mutating
 * split the workbench scores its DSL axis on, and neither should quietly change
 * because someone edited a switch case.
 *
 * ponytail: this replaces `AGENT_TOOL_SPECS`, ~300 lines of JSON schema whose
 * own comment said "sent verbatim to the provider". It has not been sent
 * anywhere since the deep-agent landed: the model receives the zod schemas
 * built in `deep-agent/service.ts` and the prose in `TOOL_DESCRIPTIONS`. Two
 * descriptions of the same tools, only one of them reaching the model — and it
 * was the other one that humans read and kept up to date. The surviving
 * documentation duty is `TOOL_DESCRIPTIONS`; `service.test.ts` pins the three
 * remaining surfaces (descriptions, built tools, executor cases) to each other.
 */
export const MUTATING_TOOL_NAMES: ReadonlySet<string> = new Set([
	// Writes the transcript, not the timeline — but it writes the document, so it is a
	// consented edit like any other.
	"setWordText",
	"removeWords",
	"addTrim",
	"addTrims",
	"addZooms",
	"setTrim",
	"setClipRange",
	"moveClip",
	"insertClip",
	"duplicateClip",
	"replaceTimeline",
	"addZoom",
	"addAutoZooms",
	"setZoom",
	"addSpeed",
	"setSpeed",
	"addAnnotation",
	"setAnnotation",
	"addLayoutChange",
	"setLayoutPreset",
	"moveLayoutBoundary",
	"addCameraFullscreen",
	"setCameraFullscreen",
	"addEffect",
	"setEffect",
	"setEffectDefinition",
	"addAudio",
	"setAudio",
	"removeTrim",
	"removeModifier",
	"removeClip",
	"setAspectRatio",
	"setEditorSettings",
	"applyStylePreset",
	"applyEditPlan",
	"cleanupCaptions",
	"importSubtitles",
	"setChapters",
	...MUTATING_CAPTION_TOOLS,
]);

export function isMutatingTool(name: string): boolean {
	return MUTATING_TOOL_NAMES.has(name);
}
