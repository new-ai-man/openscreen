import { chaptersForDocument } from "../../src/lib/ai-edition/chapters";

import { collapseTracksToPills, trackGroupId } from "../../src/lib/ai-edition/document/audioTracks";

import { layoutRuns } from "../../src/lib/ai-edition/document/layout";

import {
	type AxcutDocument,
	type AxcutShaderEffect,
	type AxcutShaderEffectRange,
	shaderEffectSchema,
} from "../../src/lib/ai-edition/schema";
import {
	findShaderEffect,
	type ShaderEffectCheck,
	type ShaderEffectCheckLookup,
	type ShaderEffectImage,
	type ShaderEffectImageStored,
	shaderEffectCostAdvice,
} from "../../src/lib/ai-edition/shaderEffects";

import { hasAnyClipWithCamera } from "../../src/lib/ai-edition/timeline/camera";

import { coalesceRegionsForRuler } from "../../src/lib/ai-edition/timeline/timelineMap";
import { trimToTimelineSpan } from "../../src/lib/ai-edition/timeline/trim-mapping";
import {
	effectiveZoomScale,
	ZOOM_DEPTH_LEGEND,
} from "../../src/lib/ai-edition/timeline/zoom-scale";

import {
	chainedPans,
	transitionCutsMs,
	zoomTransitions,
} from "../../src/lib/ai-edition/timeline/zoom-transitions";
import type { CursorTelemetryContext } from "./agent-tools-context";
import { annotationForAgent, coalesceForAgent, formatSec } from "./agent-tools-helpers";
import { addEffectArgs, setEffectDefinitionArgs } from "./agent-tools-schemas";

export function roundSec(ms: number): number {
	return Math.round(ms) / 1000;
}

// Each zoom pill's camera moves in virtual ms, and how much of each a cut takes off (#1028).
// The pill shows the hold only: the move in runs before it, the move out after it, and a
// trim or a clip junction over either makes the export jump at the cut.
export function zoomTransitionsForAgent(document: AxcutDocument) {
	const legacy = document.legacyEditor as Record<string, unknown> | null;
	const speedRegions =
		(legacy?.speedRegions as
			| Array<{ id: string; startMs: number; endMs: number; speed: number }>
			| undefined) ?? [];
	// A trim with no clipId cuts every clip of its asset in playback, while the ruler maps it
	// through one: measured per clip, so a zoom on any of them learns of the cut.
	const trims = document.timeline.trimRanges.flatMap((trim) => {
		const clips =
			trim.clipId !== undefined
				? [trim]
				: document.timeline.clips
						.filter((clip) => clip.assetId === trim.assetId)
						.map((clip) => ({ ...trim, clipId: clip.id }));
		return clips.flatMap((anchored) => {
			const span = trimToTimelineSpan(anchored, document.timeline.clips);
			return span ? [{ startMs: span.start * 1000, endMs: span.end * 1000 }] : [];
		});
	});
	// Chained zooms pan from one to the next instead: no zoom-out, no zoom-in, nothing to cut
	// (a trim or a junction between them would have broken the chain). A junction is where a
	// clip starts after another: the timeline's own end has nothing after it to jump to.
	const zooms = coalesceForAgent(document.zoomRanges);
	const junctions = document.timeline.clips
		.filter((clip) => clip.timelineStartSec > 0)
		.map((clip) => ({
			startMs: clip.timelineStartSec * 1000,
			endMs: clip.timelineStartSec * 1000,
		}));
	const pans = chainedPans(zooms, speedRegions, [...trims, ...junctions]);
	return zooms.map((zoom, i) => {
		const transitions = zoomTransitions({ ...zoom, scale: effectiveZoomScale(zoom) }, speedRegions);
		const panOut = pans.find((p) => p.from === i);
		const panIn = pans.find((p) => p.to === i);
		const cut = transitionCutsMs(zoom, transitions, trims, junctions);
		return {
			zoom,
			transitions,
			cut: { ...cut, inMs: panIn ? 0 : cut.inMs, outMs: panOut ? 0 : cut.outMs },
			panTo: panOut && { zoomId: zooms[panOut.to].id, untilMs: panOut.untilMs },
			panFromZoomId: panIn && zooms[panIn.from].id,
		};
	});
}

/** The transitions this edit cut that were not cut, or not this way, before it: the warning a
 * zoom or trim write carries, like `cursorAnchor`: reported, never refused. */
export function cutTransitionsReport(before: AxcutDocument, after: AxcutDocument) {
	const cutsOf = (document: AxcutDocument) =>
		zoomTransitionsForAgent(document).flatMap(({ zoom, cut }) =>
			(["in", "out"] as const)
				.map((side) => ({
					zoomId: zoom.id,
					side,
					cutSec: roundSec(side === "in" ? cut.inMs : cut.outMs),
					by: (side === "in" ? cut.inByJunction : cut.outByJunction) ? "junction" : "trim",
					key: `${zoom.id}:${side}:${zoom.startMs}:${zoom.endMs}`,
				}))
				.filter((c) => c.cutSec > 0),
		);
	const known = new Set(cutsOf(before).map((c) => `${c.key}:${c.cutSec}`));
	const cuts = cutsOf(after)
		.filter((c) => !known.has(`${c.key}:${c.cutSec}`))
		.map(({ key: _key, ...c }) => c);
	return cuts.length ? { cutTransitions: cuts } : {};
}

/** The moves a trim (or, with `byJunction`, a clip junction) cuts: in, out, both or none. */
export function cutSides(cut: ReturnType<typeof transitionCutsMs>, byJunction: boolean) {
	const cutIn = cut.inMs > 0 && cut.inByJunction === byJunction;
	const cutOut = cut.outMs > 0 && cut.outByJunction === byJunction;
	return cutIn ? (cutOut ? "both" : "in") : cutOut ? "out" : undefined;
}

// Compact projection of the document for the model: everything it needs to
// reference ids and times, nothing it doesn't (no waveform paths, no history).
//
// Three clearly-separated groups, each with its OWN time-base spelled out so the
// model never has to guess:
//   • clips   — arranged segments; source-time in/out + their timeline position.
//   • trims   — source-time cuts inside a clip (do not split the clip).
//   • effects — zoom / speed / annotation, in *virtual* (edited-timeline)
//     seconds, i.e. positions on the ruler after clips + trims are applied.
//
// ponytail: what a projection LEAVES OUT is a claim too, and two omissions here
// were being read by the model as facts about the project.
//   • `cameraTrack` — the assets went out as `{id, label, durationSec}`, so two
//     projects identical except for a linked webcam were literally
//     indistinguishable. `addCameraFullscreen` answered ok either way, and the
//     model placed a full-camera region on a project with no camera and
//     reported it done. `hasCameraTrack` is the exact parity of `hasTranscript`
//     below, which had already solved the same problem for the transcript.
//   • the zoom's real strength — `depth` went out bare. It is an ORDINAL, so a
//     reader turns "3" into "3×" while the frame renders 1.80×; and when a
//     migrated v1.7 project carries `customScale`, `depth` is inert and nothing
//     said so. `renderedScale` is `effectiveZoomScale`, the renderer's own
//     function, so the number the model reports is the number the viewer sees.
export function documentSnapshotForModel(
	document: AxcutDocument,
	cursorTelemetry?: CursorTelemetryContext,
): Record<string, unknown> {
	const availability = cursorTelemetry?.availableByAssetId;
	const legacy = document.legacyEditor as Record<string, unknown> | null;
	const speedRegions =
		(legacy?.speedRegions as
			| Array<{ id: string; startMs: number; endMs: number; speed: number }>
			| undefined) ?? [];
	const cameraFullscreenRegions =
		(legacy?.cameraFullscreenRegions as
			| Array<{ id: string; startMs: number; endMs: number }>
			| undefined) ?? [];
	// The global Auto-Focus toggle OVERRIDES each region's own focusMode at
	// render (sceneDescription.ts:703) and the inspector disables the per-region
	// control while it is on. Reporting the stored mode would hand the model a
	// second thing to be confidently wrong about, so the projection reports the
	// EFFECTIVE mode and the flag that decides it.
	const autoFocusAll = legacy?.autoFocusAll === true;
	return {
		timeBaseNote:
			"clips and trims are in source-time seconds; zooms, speedRegions, annotations, cameraFullscreenRegions, effects and audioTracks are in virtual (edited-timeline) seconds: the editor's ruler, where a trim leaves a hole instead of shortening it and a speed region stretches nothing. The exported video's clock skips those holes and plays sped-up spans faster, so it differs from the ruler once there are any.",
		audioNote:
			"audioTracks are imported voiceover / music files laid over the recording. They are clip-anchored like every other region, so they travel with their clip through reorder and trim, and they play at 1x whatever a speed region does to the picture under them. addAudio places an EXISTING asset of kind 'audio': if the project has none, a file has to be imported first (importMedia, where it is offered), so never invent an id.",
		zoomNote:
			`renderedScale is what the viewer sees (depth is an ordinal, not a factor: ${ZOOM_DEPTH_LEGEND}). ` +
			"When a zoom carries customScale it wins over depth and depthIsOverridden is true — " +
			"a setZoom that only changes depth on such a zoom clears customScale so the depth takes effect. " +
			"startSec–endSec is where the zoom HOLDS: it animates in over zoomInFromSec–startSec and out over " +
			"endSec–zoomOutUntilSec (transitionSec of screen time each; a speed region scales that on the " +
			"timeline, longer above 1x and shorter below, so read the bounds rather than adding transitionSec). cutByTrim names the move a trim cuts into (in, out or both), cutByJunction the move a clip junction cuts (the clip ends before the move does): the export jumps at that cut. " +
			"Two zooms at most 1.5 s apart on screen, with no trim or clip junction between them, are CHAINED: " +
			"no zoom-out and back in, the camera pans from the first (panToZoomId, panUntilSec: 1 s of screen " +
			"time from its endSec, which can run into the next span) to the second (panFromZoomId). " +
			"focusMode auto follows the recorded pointer instead of holding focus; hideCursor: true hides the pointer while the zoom is on screen (absent, it shows).",
		annotationNote:
			"Each annotation reports its box the way addAnnotation and setAnnotation take it: x/y its centre, width/height its size, in percent of `box`. box 'frame' is the output frame (text and arrows, which padding and zooms never move); box 'footage' is the recording's picture (a blur, which stays on what it hides when the picture moves). A text also reports its look (fontSize, color, background, bold, animation), an arrow (type 'figure') its figureData, a blur its blurData.",
		project: { id: document.project.id, title: document.project.title },
		layoutSegments: layoutRuns(document).map((r) => ({
			id: r.ids[0],
			startSec: r.start,
			endSec: r.end,
			preset: r.member.preset,
		})),
		layoutNote:
			"layoutSegments use RAW document-timeline seconds, matching addLayoutChange.timeSec and moveLayoutBoundary.timeSec. Layouts form a continuous partition. A change lasts until the next one. Removing a change extends the preceding layout. Camera presets require linked webcam footage (assets[].hasCameraTrack).",
		primaryAssetId: document.project.primaryAssetId ?? document.assets[0]?.id ?? null,
		autoFocusAll,
		hasAnyCamera: hasAnyClipWithCamera(document.assets, document.timeline.clips),
		cursorNote:
			"assets[].hasCursorTelemetry says whether recorded pointer telemetry exists for that " +
			"asset. true — call getCursorTrack to read the recorded pointer track. " +
			"false — this asset was checked and has none (imported footage, or a recording made " +
			"without the cursor recorder). null — it was NOT checked from here; say that, and do " +
			"not report it as the project having no cursor data.",
		assets: document.assets.map((a) => ({
			id: a.id,
			label: a.label,
			// "audio" is an imported voiceover / music file: it is never a clip, it is
			// played by an audio track. Without this the model sees an asset it cannot
			// explain and tries to place it on the timeline as footage.
			kind: a.kind,
			durationSec: a.durationSec ?? null,
			hasCameraTrack: a.cameraTrack != null,
			cameraVisible: a.cameraTrack?.visible ?? false,
			// Three-valued on purpose (see `CursorTelemetryContext`): `null` is
			// "not checked", and it must never render as `false`. The whole defect
			// was a runtime that could not look being read as a project that has
			// nothing — same field, same three states, one honest projection.
			//
			// `?? null`, not `?? false`: an asset MISSING from the map is one whose
			// probe threw. Defaulting that to `false` would put our failure back in
			// the answer as their fact, one layer lower down.
			hasCursorTelemetry: availability?.[a.id] ?? null,
			// Whether getTranscriptWords can read it; transcribe makes one when it is false.
			hasTranscript: document.transcripts.some((t) => t.assetId === a.id),
			// A verdict a past run left on the media ("no-audio", "unsupported-audio").
			...(a.transcriptionFailure
				? {
						transcriptionFailure: {
							kind: a.transcriptionFailure.kind,
							message: a.transcriptionFailure.message,
						},
					}
				: {}),
		})),
		// ponytail: `index`, `reason` and `origin` are here because without them a
		// clip cannot be DESIGNATED. "Put the demo first" is unanswerable when the
		// only handles are `clip_1`/`clip_2` and two indistinguishable source
		// windows — the label the user sees lives in `reason`, and it was not being
		// sent. A reorder tool without this is a tool the model cannot aim.
		clips: document.timeline.clips.map((c, index) => ({
			id: c.id,
			index,
			assetId: c.assetId,
			reason: c.reason,
			origin: c.origin,
			sourceStartSec: c.sourceStartSec,
			sourceEndSec: c.sourceEndSec ?? null,
			timelineStartSec: c.timelineStartSec,
			timelineEndSec: c.timelineEndSec,
			// Only when set: absent is the whole frame.
			...(c.cropRegion ? { cropRegion: c.cropRegion } : {}),
			// Only when turned: absent is upright.
			...(c.rotation === 180 ? { rotation: 180 } : {}),
		})),
		trimRanges: document.timeline.trimRanges.map((s) => ({
			id: s.id,
			assetId: s.assetId,
			// The clip the cut is on — the only thing separating two cuts over the same
			// media. `null` is a pre-v7 cut that still applies to every clip of its asset.
			clipId: s.clipId ?? null,
			startSec: s.startSec,
			endSec: s.endSec,
			reason: s.reason,
		})),
		chapters: chaptersForDocument(document).map((c) => ({
			title: c.title,
			startSec: c.startSec,
		})),
		chapterNote:
			"chapters[].startSec is on the EXPORTED programme's clock (the same clock as subtitle exports), not the source or ruler clock. Empty means no chapters have been set.",
		zoomRanges: zoomTransitionsForAgent(document).map(
			({ zoom: z, transitions, cut, panTo, panFromZoomId }) => ({
				id: z.id,
				startSec: roundSec(z.startMs),
				endSec: roundSec(z.endMs),
				...(panFromZoomId ? { panFromZoomId } : { zoomInFromSec: roundSec(transitions.inFromMs) }),
				...(panTo
					? { panToZoomId: panTo.zoomId, panUntilSec: roundSec(panTo.untilMs) }
					: { zoomOutUntilSec: roundSec(transitions.outUntilMs) }),
				transitionSec: roundSec(transitions.durationMs),
				...(cutSides(cut, false) ? { cutByTrim: cutSides(cut, false) } : {}),
				...(cutSides(cut, true) ? { cutByJunction: cutSides(cut, true) } : {}),
				depth: z.depth,
				renderedScale: effectiveZoomScale(z),
				// Emitted only when set: an unconditional `customScale: null` on every
				// zoom of every snapshot is noise the reader learns to skip, which is
				// how the field would go unnoticed again.
				...(z.customScale != null ? { customScale: z.customScale, depthIsOverridden: true } : {}),
				...(z.rotationPreset ? { rotationPreset: z.rotationPreset } : {}),
				focus: z.focus,
				focusMode: autoFocusAll ? "auto" : (z.focusMode ?? "manual"),
				...(z.hideCursor ? { hideCursor: true } : {}),
				source: z.source ?? "manual",
			}),
		),
		speedRegions: coalesceForAgent(speedRegions).map((s) => ({
			id: s.id,
			startSec: roundSec(s.startMs),
			endSec: roundSec(s.endMs),
			speed: s.speed,
		})),
		annotations: coalesceForAgent(document.annotations, true).map((a) => ({
			id: a.id,
			startSec: roundSec(a.startMs),
			endSec: roundSec(a.endMs),
			...annotationForAgent(a),
		})),
		cameraFullscreenRegions: coalesceForAgent(cameraFullscreenRegions).map((c) => ({
			id: c.id,
			startSec: roundSec(c.startMs),
			endSec: roundSec(c.endMs),
		})),
		// Where each effect is posed, and how. The code is not here: getEffect reads it.
		effects: coalesceForAgent(document.shaderEffectRanges ?? []).map((r) => ({
			id: r.id,
			effectId: r.effectId,
			name: findShaderEffect(document, r.effectId)?.name ?? null,
			startSec: roundSec(r.startMs),
			endSec: roundSec(r.endMs),
			target: r.target,
			values: r.values,
			...(r.animate ? { animate: r.animate } : {}),
		})),
		effectDefinitions: (document.shaderEffects ?? []).map((e) => ({
			effectId: e.id,
			name: e.name,
			description: e.description,
			contract: e.contract,
			lines: e.code.split("\n").length,
			regions: coalesceForAgent(
				(document.shaderEffectRanges ?? []).filter((r) => r.effectId === e.id),
			).length,
			cost: e.cost ?? null,
			params: e.params,
			// The size of the image the code reads with image(), when the effect has one.
			...(e.image ? { image: { width: e.image.width, height: e.image.height } } : {}),
		})),
		// Imported audio, collapsed to the pills the ruler draws — a track ventilated
		// across a clip boundary is several fragments the user sees as one thing, and
		// the model has to name what the user sees.
		audioTracks: collapseTracksToPills(document.audioTracks).map((t) => ({
			id: trackGroupId(t),
			startSec: roundSec(t.startMs),
			endSec: roundSec(t.endMs),
			assetId: t.assetId,
			// Which lane it sits on. Also decides whether it is transcribed at all.
			kind: t.kind,
			// Where in the FILE the track starts playing, in that file's own seconds.
			offsetSec: roundSec(t.offsetMs),
			gainDb: t.gainDb,
			muted: t.muted,
			loop: t.loop,
			fadeInMs: t.fadeInMs,
			fadeOutMs: t.fadeOutMs,
		})),
		hasTranscript: document.transcripts.length > 0 || document.transcript !== null,
		// The names and terms Whisper is primed with on every transcription (setVocabulary).
		vocabulary: document.project.vocabulary ?? null,
	};
}

/** A definition as it will be stored: schema-checked, then compiled by the compositor when one is
 *  wired, its cost cached. An error reads as the agent must act on it. */
export function checkedEffectDefinition(
	candidate: unknown,
	checker: ShaderEffectCheckLookup | undefined,
): { definition: AxcutShaderEffect; check: ShaderEffectCheck | null } | { error: string } {
	const parsed = shaderEffectSchema.safeParse(candidate);
	if (!parsed.success) {
		return {
			error: parsed.error.issues
				.map((i) => `${i.path.join(".") || "effect"}: ${i.message}`)
				.join("; "),
		};
	}
	const definition = parsed.data;
	const check =
		checker?.(definition.code, definition.params, definition.image !== undefined) ?? null;
	if (check?.error) return { error: `The effect does not compile:\n${check.error}` };
	const cost =
		check?.tier && typeof check.frameReads === "number"
			? { tier: check.tier, frameReads: check.frameReads }
			: undefined;
	return { definition: { ...definition, cost }, check };
}

export type ShaderEffectSource = {
	code: string;
	params: Array<{ name: string; type: AxcutShaderEffect["params"][number]["type"] }>;
	/** The effect carries an image: its code may call `image()`. */
	image: boolean;
};

/** The image file `addEffect` or `setEffectDefinition` attaches, for `runDocumentTool` to store
 *  before the synchronous executor runs; `null` for a call that attaches none. */
export function effectImageToStore(name: string, args: unknown): string | null {
	if (name === "addEffect") {
		const parsed = addEffectArgs.safeParse(args);
		return parsed.success ? (parsed.data.effect?.image ?? null) : null;
	}
	if (name === "setEffectDefinition") {
		const parsed = setEffectDefinitionArgs.safeParse(args);
		return parsed.success ? (parsed.data.image ?? null) : null;
	}
	return null;
}

/** The stored image for the file a call attaches, or why the call cannot go on. */
export function attachedEffectImage(
	source: string,
	stored: ShaderEffectImageStored | undefined,
): { image: ShaderEffectImage } | { error: string } {
	if (stored?.source !== source) {
		return { error: "This OpenScreen cannot give an effect an image: leave `image` out." };
	}
	return stored;
}

/** The code and parameter layout `addEffect` or `setEffectDefinition` will have the compositor
 *  check, read from the same arguments the executor reads; `null` for a call that compiles nothing.
 *  The check is asynchronous (a Metal compile takes 120 ms and more) and the executor is not: the
 *  async wrapper asks first, then hands the answer over (`shaderEffectCheckLookup`). */
export function shaderEffectToCheck(
	document: AxcutDocument,
	name: string,
	args: unknown,
): ShaderEffectSource | null {
	const layout = (
		params: ReadonlyArray<Pick<AxcutShaderEffect["params"][number], "name" | "type">>,
	) => params.map(({ name, type }) => ({ name, type }));
	if (name === "addEffect") {
		const parsed = addEffectArgs.safeParse(args);
		if (!parsed.success || !parsed.data.effect) return null;
		const { code, params, image } = parsed.data.effect;
		return { code, params: layout(params ?? []), image: image !== undefined };
	}
	if (name === "setEffectDefinition") {
		const parsed = setEffectDefinitionArgs.safeParse(args);
		if (!parsed.success) return null;
		const { effectId, code, params, image } = parsed.data;
		const existing = findShaderEffect(document, effectId);
		// With or without an image is another module: `image()` exists only with one.
		if (!existing || (code === undefined && params === undefined && image === undefined)) {
			return null;
		}
		return {
			code: code ?? existing.code,
			params: layout(params ?? existing.params),
			image: image === undefined ? existing.image !== undefined : image !== null,
		};
	}
	return null;
}

/** The executor's view of an answer asked for `source`: that answer for the same code and
 *  layout, `null` (not checked) for anything else. */
export function shaderEffectCheckLookup(
	source: ShaderEffectSource,
	check: ShaderEffectCheck | null,
): ShaderEffectCheckLookup {
	return (code, params, image) =>
		code === source.code &&
		image === source.image &&
		params.length === source.params.length &&
		params.every((p, i) => p.name === source.params[i].name && p.type === source.params[i].type)
			? check
			: null;
}

/** One effect at a time: the refusal names the one in the way, and the way out. */
export function effectBlocked(
	ranges: AxcutShaderEffectRange[],
	startMs: number,
	endMs: number,
	except: ReadonlySet<string> = new Set(),
): string | null {
	const wall = coalesceRegionsForRuler(ranges.filter((r) => !except.has(r.id))).find(
		(pill) => pill.start * 1000 < endMs && pill.end * 1000 > startMs,
	);
	if (!wall) return null;
	return (
		`${formatSec(startMs / 1000)} – ${formatSec(endMs / 1000)} would run into effect ${wall.ids[0]} ` +
		`at ${formatSec(wall.start)} – ${formatSec(wall.end)}, and one effect runs at a time. To combine ` +
		"two looks, write them in one shader (setEffectDefinition); otherwise pick a span clear of it."
	);
}

/** What an effect costs: its tier, and a recommendation when the tier runs longer than it is
 *  meant to. */
export function effectCostReport(definition: AxcutShaderEffect, startSec: number, endSec: number) {
	if (!definition.cost) return { cost: null };
	const advice = shaderEffectCostAdvice(definition.cost.tier, endSec - startSec);
	return {
		cost: {
			tier: definition.cost.tier,
			frameReads: definition.cost.frameReads,
			...(advice ? { advice } : {}),
		},
	};
}
