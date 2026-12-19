import { type AxcutDocument } from "../../src/lib/ai-edition/schema";
import {
	type ShaderEffectCheckLookup,
	type ShaderEffectImageStored,
} from "../../src/lib/ai-edition/shaderEffects";

import type { StylePreset } from "../../src/lib/ai-edition/stylePresets";

import { type CursorTrackSample } from "../../src/lib/ai-edition/timeline/cursor-track";

import { trimAppliesToClip } from "../../src/lib/ai-edition/timeline/trim-mapping";

import type { AutoZoomSuggestion } from "../../src/lib/ai-edition/timeline/zoom-suggestions";

import type { SegmentationSupport } from "../../src/native/contracts";
import type { AgentToolExecution } from "./agent-tools-helpers";

/** The in-app agent's edit switch, as AI settings label it (`providerSettings.projectEditsLabel`). */
export const AGENT_EDITS_SETTING = "'Agent edits' in AI settings";

/**
 * The refusal the model gets for every write while `allowAgentEdits` is off.
 *
 * ponytail: it has to be ACTIONABLE, not merely negative. There is no
 * AbortSignal and no timeout anywhere on the product path, and the agent runs
 * at recursionLimit 1000: a bare "refused" invites a model to try the next
 * write tool, and the next, for as long as the provider will answer. So the
 * payload says what to do instead (state the edit, ask), that retrying is
 * pointless (every write is refused, not just this one), that claiming the edit
 * happened is forbidden, and where the user turns the setting back on. The
 * arguments are echoed back so the model can quote the exact edit it wanted
 * without a second round trip.
 *
 * The `{error}` envelope is the shape the workbench's wire oracle already
 * recognises as a failed tool result — a new one would read as a success.
 *
 * `setting` names the switch as the user sees it: the in-app agent's by default,
 * the MCP server's when an MCP client is refused (`openscreen-mcp-server.ts`).
 */
export function consentRequired(
	name: string,
	args: unknown,
	setting: string = AGENT_EDITS_SETTING,
): AgentToolExecution {
	return {
		ok: false,
		resultJson: JSON.stringify({
			error:
				"Edits are turned off: the user asked to be consulted before the timeline changes. " +
				"Nothing was modified.",
			code: "consent_required",
			tool: name,
			requestedArgs: args,
			howToProceed:
				"Describe the exact edit you would make — the tool, the times, the ids — and ask the " +
				"user to confirm it. Do NOT retry this call and do NOT reach for another write tool: " +
				"every one of them is refused while the setting is off. Never say an edit was applied. " +
				`If they want you to go ahead, they can turn on ${setting}.`,
		}),
	};
}

export interface AgentToolOptions {
	/**
	 * `allowAgentEdits` from the LLM config, threaded down as an explicit
	 * argument rather than read from a module global so this stays pure and
	 * testable. Only `false` refuses; `undefined` is "allowed", which keeps the
	 * three-argument call sites (and ~40 test assertions) working unchanged and
	 * mirrors `config.allowAgentEdits !== false`.
	 */
	editsAllowed?: boolean;
	/** Cursor telemetry resolved for THIS turn — see `CursorTelemetryContext`.
	 *  Absent means the runtime has no telemetry reader wired at all, which the
	 *  executor reports as "could not look", never as "there is none". */
	cursorTelemetry?: CursorTelemetryContext;
	/** Whether this machine can cut out the camera background, asked only by the two tools that
	 *  report it. Absent where nothing can ask the compositor: reported as not checked. */
	cameraSegmentation?: () => SegmentationSupport;
	/** The compositor's check of the WGSL this call writes (`checkShaderEffect`), asked beforehand
	 *  by the async wrapper (`shaderEffectToCheck`). Absent where nothing can: the effect is stored
	 *  unchecked, and the result says `validated: false`. */
	checkShaderEffect?: ShaderEffectCheckLookup;
	/** OpenScreen's copy of the image file this call attaches to an effect, stored beforehand by
	 *  the async wrapper (`effectImageToStore`), or why it could not be. Absent where nothing can
	 *  store one: a call that attaches an image is then refused. */
	effectImage?: ShaderEffectImageStored;
	/** `addAutoZooms`' plan, made by the async wrapper from the recorded clicks. Absent means
	 *  no cursor reader is wired here, which the tool reports as "could not look". */
	autoZooms?: AutoZoomPlan;
	/** The user's saved style presets, read by the async wrapper for the two preset tools.
	 *  Absent where nothing can read them: only the built-in one is offered, and that is said. */
	stylePresets?: StylePreset[];
}

/** What the timeline wand would add, and what each recording's cursor read gave. */
export interface AutoZoomPlan {
	suggestions: AutoZoomSuggestion[];
	/** assetId → the read's verdict, for every video asset with a clip on the timeline. */
	telemetry: Record<string, CursorTelemetryLoad["status"]>;
}

/**
 * What the runtime managed to find out about cursor telemetry this turn.
 *
 * ponytail: the three states are the whole point, and collapsing any two of them
 * is the defect. "There is no telemetry for this asset" is a fact about the
 * project. "I have no way to look" is a fact about me. The measured failure was
 * the model reporting the second as the first — it probed an empty sandbox and
 * concluded the recording had no pointer data — so the payloads keep them apart
 * and the prompt tells the model to keep them apart too.
 */
export interface CursorTelemetryContext {
	/** assetId → whether a sidecar exists. A MISSING key means "not checked",
	 *  which the snapshot reports as null, never false. */
	availableByAssetId?: Record<string, boolean>;
	/** The samples the async tool wrapper loaded before entering the executor.
	 *  `executeAgentTool` is synchronous — deliberately, it is the pure gate every
	 *  mutation passes through — so the IO happens outside and the verdict comes
	 *  in as data. */
	load?: CursorTelemetryLoad;
}

export type CursorTelemetryLoad =
	| { status: "ok"; assetId: string; samples: CursorTrackSample[]; durationSec?: number }
	/** We looked; this asset has no sidecar. */
	| { status: "no-sidecar"; assetId: string }
	/** We could NOT look: no reader wired, path refused, file unreadable. */
	| { status: "unavailable"; assetId: string | null; note?: string };

/** Resolves the asset a cursor/transcript question is about: the argument if it
 *  names one, otherwise the project's primary asset. Shared so the async wrapper
 *  in `deep-agent/service.ts` loads telemetry for exactly the asset the executor
 *  will then report on. */
export function resolveCursorAssetId(
	document: AxcutDocument,
	assetId?: string | null,
): string | null {
	return assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id ?? null;
}

// ─── What the pointer was doing where the zoom landed ──────────────────────
//
// ponytail: `focus` is the one thing a zoom write says that nothing ever
// checked. A span covering no clip is refused, a depth outside the table is
// refused, and the result reports the span that really landed — but a focus on
// the pointer and a focus half a frame off it produced byte-identical results,
// so a caller had no way to find out which of the two it had just written. The
// result now carries where the pointer ACTUALLY was over the window the zoom
// landed on, beside the focus the call used.
//
// It informs; it decides nothing. Framing a slide, a face, or a corner the
// pointer never visits is a legitimate zoom: nothing is moved, nothing is
// refused, and this is a measurement the caller is free to disagree with. The
// only thing that changes is that the difference is on the page instead of
// nowhere.

/** Per-axis median, not the mean. A pointer that crosses the frame and comes
 *  back averages to the middle of a path it spent no time on, while the median
 *  lands where it actually sat. `spread` is what says whether either number
 *  describes anything. */
export function medianOf(values: number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = sorted.length >> 1;
	return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function round3(value: number): number {
	return Math.round(value * 1000) / 1000;
}

/**
 * Where the recorded pointer was over the span a zoom write LANDED on.
 *
 * A zoom is authored in VIRTUAL seconds and the pointer is recorded on the
 * asset's SOURCE clock, so something has to map between them — and that map
 * already exists, computed once by `anchorRawRegionsToClips`, which writes
 * `sourceStartSec`/`sourceEndSec` onto every fragment as it ventilates a span
 * across clips. So the source windows are read back OFF THE FRAGMENTS the write
 * just stored, never re-derived from `timelineStartSec`. A second derivation
 * would be free to drift, and it would drift on exactly the cases that make this
 * report worth having: a CLAMPED span and a span SPLIT across two clips both
 * land on source windows that are not the ones asked for, and both are already
 * right in the anchors. A fragment whose clip draws on another asset contributes
 * nothing — this telemetry does not describe that media.
 *
 * Absence is never a claim. The field is left OFF when the runtime holds no
 * telemetry for the footage under the span, which covers "no reader wired",
 * "this asset has no sidecar" and "the zoom landed on another asset's clip"
 * alike; none of those is evidence about the recording, and the tool description
 * says so. `available: false` is emitted only for the two things that ARE
 * findings about this span: nothing was recorded over it, or everything recorded
 * over it is cut out of playback.
 */
export function cursorAnchorReport(
	// `id` is not read; it is what makes this a fragment of a stored region rather
	// than an all-optional bag TypeScript would let any object satisfy.
	regions: Array<{ id: string; clipId?: string; sourceStartSec?: number; sourceEndSec?: number }>,
	document: AxcutDocument,
	focus: { cx: number; cy: number },
	telemetry: CursorTelemetryContext | undefined,
): Record<string, unknown> | undefined {
	const load = telemetry?.load;
	if (load?.status !== "ok") return undefined;
	const byId = new Map(document.timeline.clips.map((c) => [c.id, c]));
	const windows = regions.flatMap((region) => {
		const clip = region.clipId ? byId.get(region.clipId) : undefined;
		if (!clip || clip.assetId !== load.assetId) return [];
		if (region.sourceStartSec === undefined || region.sourceEndSec === undefined) return [];
		return [{ clip, startSec: region.sourceStartSec, endSec: region.sourceEndSec }];
	});
	if (windows.length === 0) return undefined;

	const xs: number[] = [];
	const ys: number[] = [];
	let cutOut = 0;
	for (const sample of load.samples) {
		if (
			!Number.isFinite(sample.timeMs) ||
			!Number.isFinite(sample.cx) ||
			!Number.isFinite(sample.cy)
		) {
			continue;
		}
		const atSec = sample.timeMs / 1000;
		const covering = windows.find((w) => atSec >= w.startSec && atSec <= w.endSec);
		if (!covering) continue;
		// `trimAppliesToClip` is THE rule for "is this cut on this clip", and the
		// fragment names its clip, so the question is answered exactly once here.
		// A trimmed instant is one the viewer never reaches: a position argued from
		// frames that do not play would be the same kind of untruth as a span that
		// reports the edges it was asked for rather than the ones it got.
		if (
			document.timeline.trimRanges.some(
				(t) => trimAppliesToClip(t, covering.clip) && atSec >= t.startSec && atSec <= t.endSec,
			)
		) {
			cutOut += 1;
			continue;
		}
		xs.push(sample.cx);
		ys.push(sample.cy);
	}

	if (xs.length === 0) {
		return cutOut > 0
			? {
					available: false,
					reason: "trimmed-out",
					note:
						"The pointer WAS recorded over this span, but a trim cuts every one of those " +
						"instants out of playback, so none of them describes what a viewer sees here.",
				}
			: {
					available: false,
					reason: "no-samples",
					note:
						"This recording's pointer telemetry covers no instant of this span. That is a " +
						"fact about this span, not about the recording.",
				};
	}

	const cx = medianOf(xs);
	const cy = medianOf(ys);
	let spread = 0;
	for (let i = 0; i < xs.length; i += 1) {
		spread = Math.max(spread, Math.hypot(xs[i] - cx, ys[i] - cy));
	}
	return {
		available: true,
		// Echoed, including the default a call that omitted `focus` silently got:
		// "you asked for the centre" is the half of the comparison the caller
		// cannot reconstruct from its own arguments.
		focus: { cx: focus.cx, cy: focus.cy },
		cursor: { cx: round3(cx), cy: round3(cy) },
		offset: round3(Math.hypot(cx - focus.cx, cy - focus.cy)),
		spread: round3(spread),
		samples: xs.length,
	};
}
