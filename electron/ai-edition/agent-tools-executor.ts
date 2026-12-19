import { DEFAULT_TEXT_PLATE } from "../../src/lib/ai-edition/annotations/background";
import {
	convertAnnotationKind,
	DEFAULT_ANNOTATION_BOX,
} from "../../src/lib/ai-edition/annotations/placement";
import { cleanupTranscript, findFillerWordIds } from "../../src/lib/ai-edition/captions/cleanup";
import {
	parseSubtitleFile,
	transcriptFromSubtitleCues,
} from "../../src/lib/ai-edition/captions/subtitleImport";
import {
	programmeDurationSec,
	proposeChapters,
	validateChapterDrafts,
} from "../../src/lib/ai-edition/chapters";
import { clipRotation } from "../../src/lib/ai-edition/clipRotation";
import {
	collapseTracksToPills,
	patchAudioTrack,
	placeAudioTrackInDocument,
	trackGroupId,
} from "../../src/lib/ai-edition/document/audioTracks";
import { createId } from "../../src/lib/ai-edition/document/ids";
import {
	addLayoutChange,
	applyLayoutSpan,
	defaultLayoutPreset,
	layoutRuns,
	moveLayoutBoundary,
	setLayoutPreset,
} from "../../src/lib/ai-edition/document/layout";
import { resolveAspectRatioValue } from "../../src/lib/ai-edition/document/outputFormat";
import {
	duplicateClip,
	insertAssetClip,
	moveClip,
	planTimelineReplacement,
	removeClip,
	removeRegion,
	replaceTimeline,
	setClipCrop,
	setClipRotation,
	setClipSourceRange,
} from "../../src/lib/ai-edition/document/timeline";
import { setDocumentWordText, withTranscript } from "../../src/lib/ai-edition/document/transcript";
import {
	detectEditPlan,
	type EditPlanDecision,
	verifyEditPlan,
} from "../../src/lib/ai-edition/edit-plan";
import {
	type AxcutAnnotationRegion,
	type AxcutDocument,
	type AxcutShaderEffect,
	type AxcutShaderEffectRange,
	shaderEffectSchema,
} from "../../src/lib/ai-edition/schema";
import {
	findShaderEffect,
	SHADER_EFFECT_CONTRACT,
	type ShaderEffectCheck,
	storedShaderEffectAnimate,
	storedShaderEffectValues,
	withShaderEffectAnimate,
} from "../../src/lib/ai-edition/shaderEffects";
import { getEditorSettings } from "../../src/lib/ai-edition/store/editorSettings";

import { appendAutoZoomSuggestions } from "../../src/lib/ai-edition/timeline/apply-auto-zooms";

import { isGeneratedAssetId } from "../../src/lib/ai-edition/timeline/clip-parts";
import { buildCursorTrack } from "../../src/lib/ai-edition/timeline/cursor-track";
import { breatheCut, mergeCloseCuts } from "../../src/lib/ai-edition/timeline/cut-breath";
import {
	coalesceRegionsForRuler,
	replacePillSpan,
	resolvePillIds,
} from "../../src/lib/ai-edition/timeline/timelineMap";
import { trimAppliesToClip } from "../../src/lib/ai-edition/timeline/trim-mapping";
import { effectiveZoomScale } from "../../src/lib/ai-edition/timeline/zoom-scale";

import { annotationFootageRect } from "../../src/native/sceneDescription";
import type { AgentToolOptions } from "./agent-tools-context";
import { consentRequired, cursorAnchorReport, resolveCursorAssetId } from "./agent-tools-context";
import type { AgentToolExecution, ModifierKind } from "./agent-tools-helpers";
import {
	anchorForAgent,
	annotationForAgent,
	applyAnnotationLook,
	coalesceForAgent,
	coversNoClip,
	droppedByEdit,
	failure,
	formatSec,
	landingAfterPillEdit,
	landingOf,
	landingReport,
	landingSuffix,
	modifierIds,
	noCameraUnderSpan,
	placeTextOnFrame,
	refuseIfBlocked,
	refuseShapeMismatch,
	resolveSpanMs,
	shapeAnnotation,
	toMs,
} from "./agent-tools-helpers";
import {
	addAnnotationArgs,
	addAudioArgs,
	addAutoZoomsArgs,
	addCameraFullscreenArgs,
	addEffectArgs,
	addLayoutChangeArgs,
	addSpeedArgs,
	addTrimArgs,
	addTrimsArgs,
	addZoomArgs,
	addZoomsArgs,
	applyEditPlanArgs,
	cleanupCaptionsArgs,
	DEFAULT_AGENT_AUDIO_SEC,
	duplicateClipArgs,
	getCursorTrackArgs,
	getEffectArgs,
	getTranscriptArgs,
	getTranscriptWordsArgs,
	importSubtitlesArgs,
	insertClipArgs,
	isMutatingTool,
	moveClipArgs,
	moveLayoutBoundaryArgs,
	proposeChaptersArgs,
	proposeEditPlanArgs,
	refuseScalePastLimit,
	refuseTwoLevels,
	removeClipArgs,
	removeModifierArgs,
	removeTrimArgs,
	removeWordsArgs,
	replaceTimelineArgs,
	setAnnotationArgs,
	setAspectRatioArgs,
	setAudioArgs,
	setCameraFullscreenArgs,
	setChaptersArgs,
	setClipRangeArgs,
	setEffectArgs,
	setEffectDefinitionArgs,
	setLayoutPresetArgs,
	setSpeedArgs,
	setTrimArgs,
	setWordTextArgs,
	setZoomArgs,
	withRotationPreset,
	zoomBehaviourReport,
	zoomLevelArg,
} from "./agent-tools-schemas";
import {
	attachedEffectImage,
	checkedEffectDefinition,
	cutTransitionsReport,
	documentSnapshotForModel,
	effectBlocked,
	effectCostReport,
	roundSec,
} from "./agent-tools-snapshot";
import { executeCaptionTool } from "./caption-tools";
import {
	editorSettingsSnapshot,
	executeApplyStylePreset,
	executeListStylePresets,
	executeSetEditorSettings,
} from "./editor-settings-tool";
import { measureTextInShippedFonts } from "./text-measure";

/**
 * Runs `unitName` once per item, folding the document forward.
 *
 * ponytail: the batch tools exist to save ROUND TRIPS, not to mean something new.
 * Replaying the unitary executor is what guarantees that — anchoring, clip
 * resolution, clamping, the wording of every refusal, all identical by
 * construction rather than by a second implementation staying in step. A batch
 * of N is exactly N unitary calls minus N-1 round trips, and `agent-tools.test`
 * asserts that against a document built the long way.
 *
 * ponytail: PARTIAL application, deliberately. `replaceTimeline` is the repo's
 * other array-taking tool and it refuses in one block — "Refused … Nothing was
 * modified" — which is right for a tool that rebuilds the whole timeline and
 * ruinous for one that adds ten independent cuts: a single bad bound would throw
 * away nine good ones and the model would have to guess which. So each item
 * stands or falls alone, and the result says which did what. `ok:false` is kept
 * for the case where NOTHING landed, because that is the only one where the
 * document did not move.
 */
function applyBatch(
	document: AxcutDocument,
	unitName: "addTrim" | "addZoom",
	items: unknown[],
	options: AgentToolOptions | undefined,
	noun: string,
): AgentToolExecution {
	let current = document;
	const applied: Array<Record<string, unknown>> = [];
	const refused: Array<{ index: number; error: string }> = [];

	items.forEach((item, index) => {
		const execution = executeAgentTool(current, unitName, JSON.stringify(item), options);
		let payload: Record<string, unknown> = {};
		try {
			payload = JSON.parse(execution.resultJson) as Record<string, unknown>;
		} catch {
			payload = { error: execution.resultJson };
		}
		if (execution.ok && execution.document) {
			current = execution.document;
			applied.push({ index, ...payload });
		} else {
			refused.push({ index, error: String(payload.error ?? "refused") });
		}
	});

	// Nothing landed: the document is untouched, so say so the way every other
	// refusal does rather than reporting a success with an empty list.
	if (applied.length === 0) {
		return failure(
			`No ${noun} was added. ` +
				refused.map((r) => `[${r.index}] ${r.error}`).join(" | ") +
				" Nothing was modified.",
		);
	}

	const refusedSuffix = refused.length ? `, ${refused.length} refused` : "";
	return {
		ok: true,
		document: current,
		// The counts come first on purpose: the model must be able to see that one
		// of ten was refused WITHOUT re-reading the document, and know which one.
		resultJson: JSON.stringify({
			requested: items.length,
			appliedCount: applied.length,
			refusedCount: refused.length,
			applied,
			...(refused.length ? { refused } : {}),
		}),
		summary: `added ${applied.length} ${noun}${applied.length === 1 ? "" : "s"}${refusedSuffix}`,
	};
}

/** The clips as the model would have to name them, for an error about an id it
 *  got wrong — a bare "Unknown clip: demo" leaves it guessing twice. */
function clipRoster(document: AxcutDocument): string {
	const clips = document.timeline.clips;
	if (clips.length === 0) return "The timeline has no clips.";
	return `The timeline is: ${clips.map((c) => `${c.id}${c.reason ? ` (${c.reason})` : ""}`).join(", ")}.`;
}

export function executeAgentTool(
	document: AxcutDocument,
	name: string,
	rawArgs: string,
	options?: AgentToolOptions,
): AgentToolExecution {
	let args: unknown = {};
	if (rawArgs.trim()) {
		try {
			args = JSON.parse(rawArgs);
		} catch {
			return failure(`Tool arguments are not valid JSON: ${rawArgs.slice(0, 120)}`);
		}
	}

	// ponytail: THE guard for `allowAgentEdits`. It sits here, in front of the
	// switch, because this function is the single gate every document mutation
	// passes through — the two production callers (`documentTool` for the main
	// agent and, through it, any sub-agent) and the workbench alike. A guard in
	// the event sink could not work: the sink is an observer, called from inside
	// the tool body, and by the time it fires the edit has happened.
	//
	// Reads stay open on purpose. A model that cannot call getCurrentDocument or
	// getTranscript cannot describe the edit it is asking permission for, and
	// would answer "I have no tool for that" — false, and worse than silence.
	if (options?.editsAllowed === false && isMutatingTool(name)) {
		return consentRequired(name, args);
	}

	switch (name) {
		case "getCaptions":
		case "setCaptionSettings":
		case "getCaptionTranslationUnits":
		case "putCaptionTranslation":
		case "removeCaptionTranslation":
		case "setVocabulary":
			return executeCaptionTool(document, name, args);

		case "setAspectRatio": {
			// The format alone, kept for clients that know it: setEditorSettings does the work.
			const parsed = setAspectRatioArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const previous = getEditorSettings(document).aspectRatio;
			const execution = executeSetEditorSettings(
				document,
				{ aspectRatio: parsed.data.aspectRatio },
				options?.cameraSegmentation?.() ?? null,
			);
			if (!execution.ok) return execution;
			return {
				...execution,
				resultJson: JSON.stringify({ aspectRatio: parsed.data.aspectRatio, previous }),
				summary: `set the format to ${parsed.data.aspectRatio}`,
			};
		}

		case "listStylePresets":
			return executeListStylePresets(document, options?.stylePresets);
		case "applyStylePreset":
			return executeApplyStylePreset(
				document,
				args,
				options?.stylePresets,
				options?.cameraSegmentation?.() ?? null,
			);

		case "setEditorSettings":
			return executeSetEditorSettings(document, args, options?.cameraSegmentation?.() ?? null);

		case "getCurrentDocument": {
			return {
				ok: true,
				resultJson: JSON.stringify({
					...documentSnapshotForModel(document, options?.cursorTelemetry),
					...editorSettingsSnapshot(document, options?.cameraSegmentation?.() ?? null),
				}),
			};
		}

		case "getCursorTrack": {
			const parsed = getCursorTrackArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const assetId = resolveCursorAssetId(document, parsed.data.assetId);
			if (!assetId)
				return failure("Project has no assets — there is nothing to read telemetry for.");
			if (!document.assets.some((a) => a.id === assetId)) {
				return failure(`Unknown asset: ${assetId}`);
			}
			const load = options?.cursorTelemetry?.load;
			// ponytail: `ok: true` on all three branches, including the two that
			// return nothing. None of them is a failure of the CALL — the question
			// was answered, and the answer is "none" or "I could not look". Marking
			// them ok:false would push the model to retry a tool whose verdict will
			// not change, and there is no timeout anywhere on this path.
			if (!load || load.status === "unavailable") {
				return {
					ok: true,
					resultJson: JSON.stringify({
						available: false,
						reason: "unavailable",
						assetId,
						note:
							load?.note ??
							"Cursor telemetry cannot be read in this run — no reader is wired to this " +
								"runtime. This says nothing about whether the recording has any: report " +
								"the limit as yours, and do not tell the user the project has no cursor data.",
					}),
				};
			}
			if (load.status === "no-sidecar") {
				return {
					ok: true,
					resultJson: JSON.stringify({
						available: false,
						reason: "no-sidecar",
						assetId: load.assetId,
						note:
							"Checked: this asset has no cursor-telemetry sidecar. That normally means it " +
							"was imported rather than recorded with OpenScreen's cursor recorder. This is " +
							"a fact about the asset, not a limit of yours.",
					}),
				};
			}
			const asset = document.assets.find((a) => a.id === load.assetId);
			const track = buildCursorTrack({
				assetId: load.assetId,
				samples: load.samples,
				durationSec: load.durationSec ?? asset?.durationSec ?? 0,
				clips: document.timeline.clips,
				trimRanges: document.timeline.trimRanges,
			});
			return { ok: true, resultJson: JSON.stringify({ available: true, ...track }) };
		}

		case "getTranscript": {
			const parsed = getTranscriptArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const assetId =
				parsed.data.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			const transcript =
				document.transcripts.find((t) => t.assetId === assetId) ??
				(document.transcript?.assetId === assetId ? document.transcript : null);
			if (!transcript) {
				return failure(`No transcript for asset ${assetId ?? "(none)"}.`);
			}
			// ponytail: no cap. There used to be a `.slice(0, 800)` here, guarded by
			// "words would blow the context" — written believing a segment was a
			// phrase. On the production path a segment IS one word
			// (src/lib/captioning/transcribe.ts: whisper's word timings are mapped
			// one-to-one), so the cap cut the transcript at the 800th WORD — around
			// five minutes of speech — and said nothing about it. The model read a
			// fifth of a half-hour recording, cut the silences it could see, and
			// reported the job done, because nothing in the payload told it otherwise.
			//
			// A whole 30-minute transcript is ~285k characters, ~70k tokens: large,
			// and well inside every model this app talks to. If a recording ever does
			// get near a window, the honest fix is to know the window — the app has no
			// per-model context budget today — not to guess a number here and drop the
			// rest in silence.
			const segments = transcript.segments.map((s) => ({
				id: s.id,
				kind: s.kind,
				startSec: s.startSec,
				endSec: s.endSec,
				text: s.text,
			}));
			return {
				ok: true,
				resultJson: JSON.stringify({ assetId, language: transcript.language, segments }),
			};
		}

		// The word-level read. `getTranscript` answers in SEGMENTS, whose ids belong to a
		// different namespace than the words — so on its own it cannot address anything
		// `setWordText` takes. This is the one that can. It is separate rather than folded
		// in because a whole transcript is already ~70k tokens and most turns never touch a
		// word; the span filter is there so fixing one name costs one phrase, not the film.
		case "getTranscriptWords": {
			const parsed = getTranscriptWordsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const assetId =
				parsed.data.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			const transcript =
				document.transcripts.find((t) => t.assetId === assetId) ??
				(document.transcript?.assetId === assetId ? document.transcript : null);
			if (!transcript) {
				return failure(`No transcript for asset ${assetId ?? "(none)"}.`);
			}
			const from = parsed.data.startSec ?? Number.NEGATIVE_INFINITY;
			const to = parsed.data.endSec ?? Number.POSITIVE_INFINITY;
			const words = transcript.words
				.filter((word) => word.endSec >= from && word.startSec <= to)
				.map((word) => ({
					id: word.id,
					text: word.text,
					startSec: word.startSec,
					endSec: word.endSec,
					// Only the words that are NOT plain transcription say so, so the common
					// case costs nothing to read.
					...(word.source ? { source: word.source } : {}),
					...(word.originalText !== undefined ? { originalText: word.originalText } : {}),
				}));
			return {
				ok: true,
				resultJson: JSON.stringify({
					assetId,
					language: transcript.language,
					total: transcript.words.length,
					returned: words.length,
					words,
				}),
			};
		}

		// Correcting what the transcriber HEARD. This writes text and nothing else: the
		// captions follow it, the film does not move. The tool for making a spoken word go
		// away is addTrim, which removes its audio with it.
		case "setWordText": {
			const parsed = setWordTextArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const assetId =
				parsed.data.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			if (!assetId) return failure("Project has no assets — nothing to correct.");
			const { wordId, text } = parsed.data;
			const transcript = document.transcripts.find((t) => t.assetId === assetId);
			const before = transcript?.words.find((word) => word.id === wordId);
			if (!before) {
				return failure(
					`No word ${wordId} in the transcript for asset ${assetId}. ` +
						`Call getTranscriptWords to read the ids.`,
				);
			}
			if (before.text === text) {
				return failure(`Word ${wordId} already reads "${text}" — nothing to change.`);
			}
			// This tool exists to fix a name the transcriber misheard. An INSERTED word was
			// never heard: retyping it resizes the clip it plays on and asks for generated
			// media of a new length, which is the gesture the editor gates on `insertionsEnabled`
			// — and that gate lives in the renderer, where the chat does not run. Refused here
			// unconditionally rather than mirrored, because the agent has no business authoring
			// generated media at all.
			if (isGeneratedAssetId(assetId)) {
				return failure(
					`Word ${wordId} was added to the transcript, not heard — the chat cannot rewrite it.`,
				);
			}
			let next: AxcutDocument;
			try {
				next = setDocumentWordText(document, assetId, wordId, text);
			} catch (error) {
				return failure(error instanceof Error ? error.message : String(error));
			}
			const after = next.transcripts
				.find((t) => t.assetId === assetId)
				?.words.find((word) => word.id === wordId);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					wordId,
					assetId,
					text: after?.text ?? text,
					was: before.text,
					// Absent once the word is back to what the transcriber said — the pair is
					// cleared on that round trip, and the model should be able to see it.
					originalText: after?.originalText,
					blanked: text.trim().length === 0,
				}),
				summary:
					text.trim().length === 0 ? `blanked "${before.text}"` : `"${before.text}" → "${text}"`,
			};
		}

		case "removeWords": {
			const parsed = removeWordsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { assetId: selectedAssetId, wordIds } = parsed.data;
			if (new Set(wordIds).size !== wordIds.length) {
				return failure("Duplicate word IDs in one request. Nothing was modified.");
			}

			// Resolve every ID before writing anything. Word IDs, rather than guessed
			// timestamps, designate which occurrence of a repeated word is speech to cut.
			const transcripts = [...document.transcripts];
			if (
				document.transcript &&
				!transcripts.some((transcript) => transcript.assetId === document.transcript?.assetId)
			) {
				transcripts.push(document.transcript);
			}
			const selected: Array<{
				wordId: string;
				text: string;
				assetId: string;
				clipId: string;
				index: number;
				startSec: number;
				endSec: number;
			}> = [];
			for (const wordId of wordIds) {
				const matches = transcripts
					.filter(
						(transcript) => selectedAssetId === undefined || transcript.assetId === selectedAssetId,
					)
					.flatMap((transcript) =>
						transcript.words.flatMap((word, index) =>
							word.id === wordId ? [{ assetId: transcript.assetId, word, index }] : [],
						),
					);
				if (matches.length !== 1) {
					return failure(
						matches.length === 0
							? `Unknown transcript word ID: ${wordId}. Call getTranscriptWords to read the IDs. Nothing was modified.`
							: `Word ID ${wordId} appears more than once in the transcripts. Pass the assetId used for getTranscriptWords. Nothing was modified.`,
					);
				}
				const { assetId, word, index } = matches[0];
				const asset = document.assets.find((candidate) => candidate.id === assetId);
				if (!asset || isGeneratedAssetId(assetId) || word.source === "synth") {
					return failure(`Word ${wordId} has no recorded source asset. Nothing was modified.`);
				}
				const { startSec, endSec } = word;
				if (
					!Number.isFinite(startSec) ||
					!Number.isFinite(endSec) ||
					startSec < 0 ||
					endSec <= startSec ||
					(asset.durationSec !== undefined &&
						(!Number.isFinite(asset.durationSec) || endSec > asset.durationSec))
				) {
					return failure(`Word ${wordId} has invalid source timestamps. Nothing was modified.`);
				}
				const clips = document.timeline.clips.filter((clip) => {
					const clipEnd = clip.sourceEndSec ?? asset.durationSec;
					return (
						clip.assetId === assetId &&
						clipEnd !== undefined &&
						Number.isFinite(clipEnd) &&
						startSec >= clip.sourceStartSec &&
						endSec <= clipEnd
					);
				});
				if (clips.length !== 1) {
					return failure(
						`Word ${wordId} must be fully contained in exactly one clip; found ${clips.length}. Nothing was modified.`,
					);
				}
				const clip = clips[0];
				if (
					document.timeline.trimRanges.some(
						(trim) =>
							trimAppliesToClip(trim, clip) && startSec < trim.endSec && endSec > trim.startSec,
					)
				) {
					return failure(`Word ${wordId} is already cut by a trim. Nothing was modified.`);
				}
				selected.push({
					wordId,
					text: word.text,
					assetId,
					clipId: clip.id,
					index,
					startSec,
					endSec,
				});
			}

			// Words that follow one another in the transcript go out as ONE cut: a phrase or a
			// flubbed take cut word by word would leave the gaps between its words playing.
			selected.sort((a, b) => a.assetId.localeCompare(b.assetId) || a.index - b.index);
			const runs: Array<typeof selected> = [];
			for (const word of selected) {
				const last = runs.at(-1)?.at(-1);
				if (
					last?.assetId === word.assetId &&
					last.clipId === word.clipId &&
					last.index + 1 === word.index
				) {
					runs.at(-1)?.push(word);
				} else {
					runs.push([word]);
				}
			}

			let current = document;
			const removed: Array<Record<string, unknown>> = [];
			for (const run of runs) {
				const first = run[0];
				const ids = run.map((word) => word.wordId).join(", ");
				const execution = executeAgentTool(
					current,
					"addTrim",
					JSON.stringify({
						assetId: first.assetId,
						clipId: first.clipId,
						startSec: first.startSec,
						endSec: run[run.length - 1].endSec,
						reason: "removed words",
					}),
					options,
				);
				if (!execution.ok || !execution.document) {
					return failure(`Could not cut ${ids}: ${execution.resultJson}. Nothing was modified.`);
				}
				const { trimRangeId } = JSON.parse(execution.resultJson) as { trimRangeId: string };
				const trim = execution.document.timeline.trimRanges.find(
					(range) => range.id === trimRangeId,
				);
				const clip = current.timeline.clips.find((candidate) => candidate.id === first.clipId);
				const asset = current.assets.find((candidate) => candidate.id === first.assetId);
				const clipEnd = clip?.sourceEndSec ?? asset?.durationSec;
				if (
					!trim ||
					!clip ||
					clipEnd === undefined ||
					trim.clipId !== first.clipId ||
					!Number.isFinite(trim.startSec) ||
					!Number.isFinite(trim.endSec) ||
					trim.startSec < clip.sourceStartSec ||
					trim.endSec > clipEnd ||
					trim.endSec <= trim.startSec
				) {
					return failure(`Cut for ${ids} left its clip. Nothing was modified.`);
				}
				current = execution.document;
				for (const word of run) {
					removed.push({
						wordId: word.wordId,
						text: word.text,
						assetId: word.assetId,
						clipId: word.clipId,
						wordStartSec: word.startSec,
						wordEndSec: word.endSec,
						trimRangeId,
						startSec: trim.startSec,
						endSec: trim.endSec,
					});
				}
			}
			return {
				ok: true,
				document: current,
				resultJson: JSON.stringify({
					requested: wordIds.length,
					removedCount: removed.length,
					removed,
					...cutTransitionsReport(document, current),
				}),
				summary: `removed ${removed.length} word${removed.length === 1 ? "" : "s"}`,
			};
		}

		case "proposeEditPlan": {
			const parsed = proposeEditPlanArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const candidates = detectEditPlan(document, parsed.data);
			return {
				ok: true,
				resultJson: JSON.stringify({
					total: candidates.length,
					candidates,
					note:
						candidates.length === 0
							? "No edit-plan candidates were found — nothing to suggest."
							: "Candidates are in SOURCE seconds (sourceStartSec/sourceEndSec — the span addTrim takes); outputStartSec/outputEndSec are on the exported programme's clock for display. Show the list to the user and get an explicit cut/keep for EVERY candidate, then call applyEditPlan with one decision per candidate. Use allowReview only if the user wants items left undecided.",
				}),
			};
		}

		case "applyEditPlan": {
			const parsed = applyEditPlanArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const candidates = detectEditPlan(document, parsed.data.options ?? {});
			if (candidates.length === 0) {
				return failure(
					"The edit plan is empty — there are no candidates to apply, so nothing was modified.",
				);
			}
			const verification = verifyEditPlan(candidates, parsed.data.decisions, {
				allowReview: parsed.data.allowReview === true,
			});
			if (!verification.ok) {
				const shown = verification.issues
					.slice(0, 5)
					.map((issue) => `- ${issue.message}`)
					.join("\n");
				const more =
					verification.issues.length > 5 ? `\n… and ${verification.issues.length - 5} more.` : "";
				return failure(
					`The edit plan is not verified yet — nothing was modified:\n${shown}${more}`,
				);
			}
			const decisions = new Map<string, EditPlanDecision["action"]>(
				parsed.data.decisions.map((d) => [d.candidateId, d.action]),
			);
			let current = document;
			const applied: Array<{
				candidateId: string;
				kind: string;
				sourceStartSec: number;
				sourceEndSec: number;
				trimRangeId: string;
				startSec: number;
				endSec: number;
			}> = [];
			for (const candidate of candidates) {
				if (decisions.get(candidate.id) !== "cut") continue;
				const label = candidate.text ? ` "${candidate.text.slice(0, 40)}"` : "";
				const execution = executeAgentTool(
					current,
					"addTrim",
					JSON.stringify({
						assetId: candidate.assetId,
						clipId: candidate.clipId,
						startSec: candidate.sourceStartSec,
						endSec: candidate.sourceEndSec,
						reason: `edit plan: ${candidate.kind}${label}`,
					}),
					options,
				);
				if (!execution.ok || !execution.document) {
					return failure(
						`Could not apply candidate ${candidate.id}: ${execution.resultJson}. Nothing was modified.`,
					);
				}
				current = execution.document;
				const result = JSON.parse(execution.resultJson) as {
					trimRangeId: string;
					startSec: number;
					endSec: number;
				};
				applied.push({
					candidateId: candidate.id,
					kind: candidate.kind,
					sourceStartSec: candidate.sourceStartSec,
					sourceEndSec: candidate.sourceEndSec,
					trimRangeId: result.trimRangeId,
					startSec: result.startSec,
					endSec: result.endSec,
				});
			}
			const kept = candidates.filter((c) => decisions.get(c.id) === "keep").map((c) => c.id);
			const reviewed = candidates.filter((c) => decisions.get(c.id) === "review").map((c) => c.id);
			return {
				ok: true,
				document: current,
				resultJson: JSON.stringify({
					appliedCount: applied.length,
					applied,
					kept,
					reviewed,
					...cutTransitionsReport(document, current),
				}),
				summary: `applied ${applied.length} edit-plan cut${applied.length === 1 ? "" : "s"} (kept ${kept.length})`,
			};
		}

		case "cleanupCaptions": {
			const parsed = cleanupCaptionsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const opts = parsed.data;
			const hasOperation =
				opts.stripFillers === true ||
				opts.fixSplitWords === true ||
				opts.dedupeRepeats === true ||
				opts.fixCasing === true ||
				(opts.rules?.length ?? 0) > 0;
			if (!hasOperation) {
				return failure(
					"Nothing to do: pass stripFillers, fixSplitWords, dedupeRepeats, fixCasing, or at least one rule. Nothing was modified.",
				);
			}
			const assetId = opts.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			if (!assetId) return failure("Project has no assets — no transcript to clean.");
			if (!document.assets.some((a) => a.id === assetId)) {
				return failure(`Unknown asset: ${assetId}. Nothing was modified.`);
			}
			const readTranscript = (doc: AxcutDocument) =>
				doc.transcripts.find((t) => t.assetId === assetId) ??
				(doc.transcript?.assetId === assetId ? doc.transcript : null);
			let current = document;
			let transcript = readTranscript(current);
			if (!transcript) {
				return failure(`Asset ${assetId} has no transcript to clean. Nothing was modified.`);
			}
			let fillerWordIds: string[] = [];
			if (opts.stripFillers) {
				fillerWordIds = findFillerWordIds(transcript, opts.fillers);
				if (fillerWordIds.length > 0) {
					const execution = executeAgentTool(
						current,
						"removeWords",
						JSON.stringify({ assetId, wordIds: fillerWordIds }),
						options,
					);
					if (!execution.ok || !execution.document) {
						return failure(
							`Could not cut the filler words: ${execution.resultJson}. Nothing was modified.`,
						);
					}
					current = execution.document;
					const refreshed = readTranscript(current);
					if (!refreshed) {
						return failure(
							`Asset ${assetId} has no transcript after cutting fillers. Nothing was modified.`,
						);
					}
					transcript = refreshed;
				}
			}
			let cleaned: ReturnType<typeof cleanupTranscript>;
			try {
				cleaned = cleanupTranscript(transcript, {
					fixSplitWords: opts.fixSplitWords === true,
					dedupeRepeats: opts.dedupeRepeats === true,
					fixCasing: opts.fixCasing === true,
					rules: opts.rules,
				});
			} catch (error) {
				return failure(
					`Caption cleanup failed: ${error instanceof Error ? error.message : String(error)}. Nothing was modified.`,
				);
			}
			if (cleaned.transcript !== transcript) {
				current = withTranscript(current, cleaned.transcript);
			}
			return {
				ok: true,
				document: current,
				resultJson: JSON.stringify({
					assetId,
					fillerWordsCut: fillerWordIds.length,
					fillerWordIds,
					splitWordsMerged: cleaned.splitWordsMerged,
					repeatsRemoved: cleaned.repeatsRemoved,
					rulesApplied: cleaned.rulesApplied,
					casingFixed: cleaned.casingFixed,
					changes: cleaned.changes,
					...cutTransitionsReport(document, current),
				}),
				summary: `cleaned captions: cut ${fillerWordIds.length} filler word${fillerWordIds.length === 1 ? "" : "s"}, merged ${cleaned.splitWordsMerged}, removed ${cleaned.repeatsRemoved} repeat${cleaned.repeatsRemoved === 1 ? "" : "s"}, applied ${cleaned.rulesApplied} rule edit${cleaned.rulesApplied === 1 ? "" : "s"}, fixed ${cleaned.casingFixed} casing`,
			};
		}

		case "importSubtitles": {
			const parsed = importSubtitlesArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const format = parsed.data.format ?? "auto";
			const assetId =
				parsed.data.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			if (!assetId) {
				return failure("Project has no assets — nothing to import subtitles into.");
			}
			const asset = document.assets.find((a) => a.id === assetId);
			if (!asset) return failure(`Unknown asset: ${assetId}`);
			if (isGeneratedAssetId(assetId)) {
				return failure("Subtitles cannot be imported onto a generated asset.");
			}
			const existing = document.transcripts.find((t) => t.assetId === assetId) ?? null;
			let parsedFile: ReturnType<typeof parseSubtitleFile>;
			try {
				parsedFile = parseSubtitleFile(parsed.data.content, format);
			} catch (error) {
				return failure(
					error instanceof Error ? error.message : `Could not parse the subtitle file.`,
				);
			}
			if (parsedFile.cues.length === 0) {
				const warnings = parsedFile.warnings.length > 0 ? ` ${parsedFile.warnings.join(" ")}` : "";
				return failure(
					`No usable cues were found in the ${parsedFile.format.toUpperCase()} content.${warnings} Nothing was modified.`,
				);
			}
			const transcript = transcriptFromSubtitleCues(
				assetId,
				parsedFile.cues,
				parsed.data.language ?? existing?.language ?? "und",
			);
			const next = withTranscript(document, transcript);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					assetId,
					format: parsedFile.format,
					cueCount: parsedFile.cues.length,
					language: transcript.language,
					firstCueSec: parsedFile.cues[0].startSec,
					lastCueEndSec: parsedFile.cues[parsedFile.cues.length - 1].endSec,
					replacedExisting: existing !== null,
					previousSegmentCount: existing?.segments.length ?? 0,
					previousWordCount: existing?.words.length ?? 0,
					warnings: parsedFile.warnings,
					note: "The imported cues are now the asset's transcript segments with no word timings; existing caption translations keyed by old segment ids no longer line up.",
				}),
				summary: `imported ${parsedFile.cues.length} subtitle cue${parsedFile.cues.length === 1 ? "" : "s"} as the ${asset.label} transcript`,
			};
		}

		case "proposeChapters": {
			const parsed = proposeChaptersArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const duration = programmeDurationSec(document);
			const chapters = proposeChapters(document, parsed.data);
			const note =
				chapters.length === 0
					? `The programme is ${duration.toFixed(1)}s on the export clock (or has no spoken words) — too short to split automatically; write chapters yourself with setChapters.`
					: "Titles are the opening words of each chapter; rewrite them with setChapters. startSec values are on the EXPORTED programme's clock (the same clock as subtitle exports), not the source or ruler clock.";
			return {
				ok: true,
				resultJson: JSON.stringify({
					programmeDurationSec: Math.round(duration * 1000) / 1000,
					chapters,
					note,
				}),
			};
		}

		case "setChapters": {
			const parsed = setChaptersArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const duration = programmeDurationSec(document);
			const validation = validateChapterDrafts(parsed.data.chapters, duration);
			if (!validation.ok) {
				return failure(`${validation.error} Nothing was modified.`);
			}
			const { chapters: _previous, ...rest } = document;
			const next: AxcutDocument =
				validation.chapters.length > 0 ? { ...rest, chapters: validation.chapters } : rest;
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					chapters: validation.chapters,
					programmeDurationSec: Math.round(duration * 1000) / 1000,
					note:
						validation.chapters.length === 0
							? "Cleared all chapters."
							: "startSec is on the exported programme's clock (the same clock as subtitle exports).",
				}),
				summary:
					validation.chapters.length === 0
						? "cleared chapters"
						: `set ${validation.chapters.length} chapter${validation.chapters.length === 1 ? "" : "s"}`,
			};
		}

		case "addTrim": {
			const parsed = addTrimArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const assetId =
				parsed.data.assetId ?? document.project.primaryAssetId ?? document.assets[0]?.id;
			if (!assetId) return failure("Project has no assets — nothing to trim.");
			if (!document.assets.some((a) => a.id === assetId)) {
				return failure(`Unknown asset: ${assetId}`);
			}
			let startSec = Math.min(parsed.data.startSec, parsed.data.endSec);
			let endSec = Math.max(parsed.data.startSec, parsed.data.endSec);

			// Which clip the cut sits on. Named explicitly when the model says so; otherwise
			// inferred from the source range — but only when the answer is unique. Two clips
			// over the same asset covering that range is a real question the model has to
			// answer (their ids are in the snapshot), not one to settle by picking the first.
			const covering = document.timeline.clips.filter(
				(c) =>
					c.assetId === assetId &&
					endSec > c.sourceStartSec &&
					startSec < (c.sourceEndSec ?? Number.POSITIVE_INFINITY),
			);
			let clipId = parsed.data.clipId;
			if (clipId) {
				const target = document.timeline.clips.find((c) => c.id === clipId);
				if (!target) return failure(`Unknown clip: ${clipId}`);
				if (target.assetId !== assetId) {
					return failure(`Clip ${clipId} does not use asset ${assetId}.`);
				}
			} else if (covering.length === 1) {
				clipId = covering[0].id;
			} else if (covering.length > 1) {
				return failure(
					`${covering.length} clips use asset ${assetId} over ${formatSec(startSec)} – ${formatSec(
						endSec,
					)} (${covering.map((c) => c.id).join(", ")}). Pass clipId to say which one to trim.`,
				);
			}

			// Breath next to the speech that stays, and no one-frame flash against a cut
			// already on the same clip — the same shaping the transcript pane applies.
			const clip = document.timeline.clips.find((c) => c.id === clipId);
			const siblings = document.timeline.trimRanges.filter((t) =>
				clip ? trimAppliesToClip(t, clip) : t.assetId === assetId,
			);
			const transcript =
				document.transcripts.find((t) => t.assetId === assetId) ??
				(document.transcript?.assetId === assetId ? document.transcript : null);
			const words = (transcript?.words ?? [])
				.filter((w) => w.source !== "synth")
				.map((w) => {
					const mid = (w.startSec + w.endSec) / 2;
					const inClip =
						!clip || (mid >= clip.sourceStartSec && mid < (clip.sourceEndSec ?? Infinity));
					const cut = siblings.some((t) => mid >= t.startSec && mid < t.endSec);
					return { startSec: w.startSec, endSec: w.endSec, kept: inClip && !cut };
				});
			({ startSec, endSec } = mergeCloseCuts(
				breatheCut({ startSec, endSec }, words),
				siblings,
				document.assets.find((a) => a.id === assetId)?.video?.fps,
			));

			const trim = {
				id: createId("trim"),
				assetId,
				...(clipId ? { clipId } : {}),
				startSec,
				endSec,
				reason: parsed.data.reason,
				origin: "agent" as const,
			};
			const next: AxcutDocument = {
				...document,
				timeline: {
					...document.timeline,
					trimRanges: [...document.timeline.trimRanges, trim],
				},
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					trimRangeId: trim.id,
					startSec,
					endSec,
					...cutTransitionsReport(document, next),
				}),
				summary: `added trim ${formatSec(startSec)} – ${formatSec(endSec)}`,
			};
		}

		case "addTrims": {
			const parsed = addTrimsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			return applyBatch(document, "addTrim", parsed.data.ranges, options, "trim");
		}

		case "setTrim": {
			const parsed = setTrimArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { trimRangeId } = parsed.data;
			if (!document.timeline.trimRanges.some((r) => r.id === trimRangeId)) {
				return failure(`Unknown trim range: ${trimRangeId}`);
			}
			const startSec = Math.min(parsed.data.startSec, parsed.data.endSec);
			const endSec = Math.max(parsed.data.startSec, parsed.data.endSec);
			// Moving a cut out of the clip it is anchored to would leave it storing a range
			// nothing plays — silently inert. Re-point it at the clip the new range actually
			// lands in, but only when that clip is unique: with several candidates the old
			// anchor is the better guess than an arbitrary one.
			const reanchor = (trim: AxcutDocument["timeline"]["trimRanges"][number]) => {
				if (!trim.clipId) return undefined;
				const covers = (c: { sourceStartSec: number; sourceEndSec?: number }) =>
					endSec > c.sourceStartSec && startSec < (c.sourceEndSec ?? Number.POSITIVE_INFINITY);
				const current = document.timeline.clips.find((c) => c.id === trim.clipId);
				if (current && covers(current)) return trim.clipId;
				const candidates = document.timeline.clips.filter(
					(c) => c.assetId === trim.assetId && covers(c),
				);
				return candidates.length === 1 ? candidates[0].id : trim.clipId;
			};
			const next: AxcutDocument = {
				...document,
				timeline: {
					...document.timeline,
					trimRanges: document.timeline.trimRanges.map((r) =>
						r.id === trimRangeId ? { ...r, clipId: reanchor(r), startSec, endSec } : r,
					),
				},
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					trimRangeId,
					startSec,
					endSec,
					...cutTransitionsReport(document, next),
				}),
				summary: `moved trim to ${formatSec(startSec)} – ${formatSec(endSec)}`,
			};
		}

		case "setClipRange": {
			const parsed = setClipRangeArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { clipId, cropRegion, rotation } = parsed.data;
			const clip = document.timeline.clips.find((c) => c.id === clipId);
			if (!clip) return failure(`Unknown clip: ${clipId}. ${clipRoster(document)}`);
			const ranged =
				parsed.data.sourceStartSec !== undefined || parsed.data.sourceEndSec !== undefined;
			if (!ranged && cropRegion === undefined && rotation === undefined) {
				return failure(
					"Pass sourceStartSec / sourceEndSec, cropRegion, rotation, or any of them together: nothing to change.",
				);
			}
			const start = parsed.data.sourceStartSec ?? clip.sourceStartSec;
			const mediaSec = document.assets.find((a) => a.id === clip.assetId)?.durationSec;
			const end = parsed.data.sourceEndSec ?? clip.sourceEndSec ?? mediaSec;
			if (end === undefined) {
				return failure(`Clip ${clipId} has no known end yet: pass sourceEndSec too.`);
			}
			// Never past the media's known end, as insertClip bounds it: there is no picture there.
			const bound = (sec: number) => (mediaSec === undefined ? sec : Math.min(sec, mediaSec));
			const sourceStartSec = bound(Math.min(start, end));
			const sourceEndSec = bound(Math.max(start, end));
			if (ranged && mediaSec !== undefined && sourceStartSec >= mediaSec) {
				return failure(
					`That range starts at or past the end of ${clip.assetId}, which lasts ${formatSec(mediaSec)}.`,
				);
			}
			// The clip's Edit modal, as one document: the range through the one shared mutator
			// (which recomputes the clip's width and clamps / drops the anchored pills the new
			// window no longer covers), then the crop. `null` clears it, and so does the whole
			// frame: an untouched clip does not store the identity region.
			const wholeFrame =
				cropRegion?.x === 0 &&
				cropRegion.y === 0 &&
				cropRegion.width === 1 &&
				cropRegion.height === 1;
			const crop = cropRegion === undefined ? undefined : wholeFrame ? null : cropRegion;
			// The rotation first, as the dialog's Apply does it, then one pass for range and crop: the
			// fold weighs range, crop and rotation together. Without a range or a new crop, the clip's
			// own crop goes back through `setClipCrop`, which is what folds or splits the neighbours.
			const turned =
				rotation === undefined ? document : setClipRotation(document, clipId, rotation);
			const next = ranged
				? setClipSourceRange(turned, clipId, sourceStartSec, sourceEndSec, crop)
				: setClipCrop(turned, clipId, crop === undefined ? (clip.cropRegion ?? null) : crop);
			const dropped = droppedByEdit(document, next);
			const casualties = dropped.droppedModifierIds.length + dropped.droppedTrimIds.length;
			const after = next.timeline.clips.find((c) => c.id === clipId);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					clipId,
					sourceStartSec,
					sourceEndSec,
					// Folded into its neighbour, the clip is gone: it ended as the call framed and turned
					// it, which is how the neighbour it joined is framed and turned.
					cropRegion: after
						? (after.cropRegion ?? null)
						: crop === undefined
							? (clip.cropRegion ?? null)
							: crop,
					rotation: after ? clipRotation(after) : (rotation ?? clipRotation(clip)),
					// Its media now continues the clip before it, with the same framing: one clip.
					...(after
						? {}
						: { joinedIntoNeighbour: true, clipOrder: next.timeline.clips.map((c) => c.id) }),
					...dropped,
				}),
				summary:
					[
						ranged
							? `trimmed clip to ${formatSec(sourceStartSec)} – ${formatSec(sourceEndSec)}`
							: null,
						cropRegion !== undefined ? `cropped clip ${clipId}` : null,
						rotation !== undefined
							? `turned clip ${clipId} ${rotation === 180 ? "upside down" : "upright"}`
							: null,
					]
						.filter(Boolean)
						.join(", ") +
					(casualties > 0
						? ` — dropped ${[...dropped.droppedModifierIds, ...dropped.droppedTrimIds].join(", ")}`
						: ""),
			};
		}

		case "insertClip": {
			const parsed = insertClipArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { assetId } = parsed.data;
			const asset = document.assets.find((a) => a.id === assetId);
			const footage = document.assets.filter(
				(a) => a.kind === "video" && !isGeneratedAssetId(a.id),
			);
			const roster = footage.length
				? ` Footage in this project: ${footage.map((a) => `${a.id} (${a.label})`).join(", ")}.`
				: " This project has no footage to place.";
			if (!asset) return failure(`Unknown asset: ${assetId}.${roster}`);
			if (asset.kind === "audio") {
				return failure(
					`Asset ${assetId} is audio, not footage: lay it over the recording with addAudio.`,
				);
			}
			if (isGeneratedAssetId(assetId)) {
				return failure(`Asset ${assetId} is generated media, not footage you can place.${roster}`);
			}
			const beforeClipId = parsed.data.beforeClipId ?? null;
			const clips = document.timeline.clips;
			const index =
				beforeClipId === null ? clips.length : clips.findIndex((c) => c.id === beforeClipId);
			if (index < 0) return failure(`Unknown clip: ${beforeClipId}. ${clipRoster(document)}`);
			const durationSec = asset.durationSec;
			const requestedEnd = parsed.data.sourceEndSec ?? durationSec;
			if (requestedEnd === undefined) {
				return failure(
					`The length of ${assetId} is not known yet: pass sourceEndSec, in its source seconds, to say where the clip ends.`,
				);
			}
			const bound = (sec: number) => (durationSec === undefined ? sec : Math.min(sec, durationSec));
			const sourceStartSec = bound(parsed.data.sourceStartSec);
			const sourceEndSec = bound(requestedEnd);
			if (sourceEndSec <= sourceStartSec) {
				return failure(
					`The clip would be empty: ${formatSec(sourceStartSec)} – ${formatSec(sourceEndSec)} of ${assetId}` +
						(durationSec === undefined ? "." : `, which lasts ${formatSec(durationSec)}.`),
				);
			}
			const clipId = createId("clip");
			// The media panel's drop, through the same mutator.
			const next = insertAssetClip(document, index, {
				id: clipId,
				assetId,
				sourceStartSec,
				sourceEndSec,
				origin: "agent",
				reason: "",
			});
			const placed = next.timeline.clips.find((c) => c.id === clipId);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					clipId: placed ? clipId : null,
					assetId,
					sourceStartSec,
					sourceEndSec,
					...(placed
						? { timelineStartSec: placed.timelineStartSec, timelineEndSec: placed.timelineEndSec }
						: // Its media continues the clip before it, with the same framing: one clip.
							{ joinedIntoNeighbour: true }),
					clipOrder: next.timeline.clips.map((c) => c.id),
				}),
				summary:
					`inserted ${asset.label} ${formatSec(sourceStartSec)} – ${formatSec(sourceEndSec)} ` +
					(beforeClipId ? `before ${beforeClipId}` : "at the end"),
			};
		}

		case "duplicateClip": {
			const parsed = duplicateClipArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { clipId } = parsed.data;
			if (!document.timeline.clips.some((c) => c.id === clipId)) {
				return failure(`Unknown clip: ${clipId}. ${clipRoster(document)}`);
			}
			// The editor's Duplicate: the copy right after the original, with its own copy of
			// the original's cuts and anchored effects.
			const next = duplicateClip(document, clipId, "agent", "");
			// By id, not position: the pass every clip edit ends with can fold clips that
			// already met, which moves the positions.
			const before = new Set(document.timeline.clips.map((c) => c.id));
			const copy = next.timeline.clips.find((c) => !before.has(c.id));
			if (!copy) return failure(`Clip ${clipId} could not be copied. Nothing was modified.`);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					clipId: copy.id,
					of: clipId,
					timelineStartSec: copy.timelineStartSec,
					timelineEndSec: copy.timelineEndSec,
					clipOrder: next.timeline.clips.map((c) => c.id),
					copiedTrimIds: next.timeline.trimRanges
						.filter((t) => t.clipId === copy.id)
						.map((t) => t.id),
				}),
				summary: `duplicated ${clipId}`,
			};
		}

		case "addAutoZooms": {
			const parsed = addAutoZoomsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			if (document.timeline.clips.length === 0) {
				return failure("The timeline has no clips, so there is nothing to zoom on.");
			}
			const plan = options?.autoZooms;
			const reads = Object.values(plan?.telemetry ?? {});
			if (!plan || (reads.length > 0 && reads.every((status) => status === "unavailable"))) {
				return failure(
					"The recorded clicks could not be read from here, so no zoom was planned. This says nothing about whether the recording has any: report the limit as yours.",
				);
			}
			// The timeline wand's write: zooms on the clicks, clear of the zooms already there.
			const next = appendAutoZoomSuggestions(document, plan.suggestions);
			const before = new Set(document.zoomRanges.map((z) => z.id));
			const added = coalesceForAgent(next.zoomRanges).filter((z) => !before.has(z.id));
			return {
				ok: true,
				...(added.length ? { document: next } : {}),
				resultJson: JSON.stringify({
					added: added.length,
					zooms: added.map((z) => ({
						id: z.id,
						startSec: roundSec(z.startMs),
						endSec: roundSec(z.endMs),
						renderedScale: effectiveZoomScale(z),
						focus: z.focus,
					})),
					telemetry: plan.telemetry,
					...(added.length
						? cutTransitionsReport(document, next)
						: {
								note: "No click on the timeline calls for a new zoom: none was recorded, each one is already under a zoom, or they fall in the first seconds or on the stop.",
							}),
				}),
				...(added.length
					? { summary: `added ${added.length} automatic zoom${added.length === 1 ? "" : "s"}` }
					: {}),
			};
		}

		case "moveClip": {
			const parsed = moveClipArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { clipId } = parsed.data;
			const beforeClipId = parsed.data.beforeClipId ?? null;
			const clips = document.timeline.clips;
			const moving = clips.find((c) => c.id === clipId);
			if (!moving) return failure(`Unknown clip: ${clipId}. ${clipRoster(document)}`);
			if (beforeClipId === clipId) {
				return failure(
					`beforeClipId must name a different clip than clipId (both were ${clipId}); ` +
						`pass null to move it last.`,
				);
			}
			const remaining = clips.filter((c) => c.id !== clipId);
			let insertIndex = remaining.length;
			if (beforeClipId !== null) {
				insertIndex = remaining.findIndex((c) => c.id === beforeClipId);
				if (insertIndex < 0) {
					return failure(`Unknown clip: ${beforeClipId}. ${clipRoster(document)}`);
				}
			}
			let next: AxcutDocument;
			try {
				// The clip's OWN origin is passed back in: `moveClip` stamps whatever it
				// is given onto the clip, and a reorder is not a change of provenance —
				// a user's clip stays the user's. Empty reason keeps its label.
				next = moveClip(document, clipId, insertIndex, moving.origin, "");
			} catch (err) {
				return failure(err instanceof Error ? err.message : String(err));
			}
			const order = next.timeline.clips.map((c) => c.id);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					clipId,
					beforeClipId,
					clipOrder: order,
					// Nothing is destroyed by a reorder — say so, since the alternative
					// tool the model used to reach for destroyed plenty in silence.
					trimCount: next.timeline.trimRanges.length,
					...droppedByEdit(document, next),
				}),
				summary:
					`moved ${clipId} ${beforeClipId ? `before ${beforeClipId}` : "to the end"} ` +
					`(order: ${order.join(" → ")})`,
			};
		}

		case "replaceTimeline": {
			const parsed = replaceTimelineArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			// ponytail: refuse on the DAMAGE, not on the provenance. The old guard
			// tested `origin === "user"`, which missed every clip the agent itself had
			// placed — and disarmed itself, since a rebuild stamps its own output
			// `origin: "agent"`. `planTimelineReplacement` answers the question that
			// actually matters: what would this call cost?
			const plan = planTimelineReplacement(document, parsed.data.intervals);
			const objections: string[] = [];
			if (plan.reorderRequested) {
				objections.push(
					"- the intervals are not in ascending order, so this reads as a REORDER. " +
						"replaceTimeline sorts and merges its intervals, so the swap could not happen " +
						"at all: use moveClip (it preserves ids, trims and anchored effects).",
				);
			}
			if (plan.lostClipIds.length > 0) {
				objections.push(
					`- these clips would be merged away or dropped: ${plan.lostClipIds.join(", ")}. ` +
						"To shorten one, use setClipRange; to delete one, removeClip; to change the " +
						"order, moveClip; to cut a span inside one, addTrim.",
				);
			}
			if (plan.slidRegionIds.length > 0) {
				objections.push(
					`- these effects are anchored to those clips and would be re-anchored onto ` +
						`whatever footage moved under them: ${plan.slidRegionIds.join(", ")}.`,
				);
			}
			if (objections.length > 0) {
				return {
					ok: false,
					resultJson: JSON.stringify({
						error:
							"Refused: replaceTimeline would destroy work you were not asked to touch. " +
							"Nothing was modified.\n" +
							`${objections.join("\n")}\n` +
							"replaceTimeline rebuilds the whole timeline and is only for an explicit " +
							"'start over with these intervals' on a timeline with nothing to lose.",
						code: "would_destroy",
						reorderRequested: plan.reorderRequested,
						lostClipIds: plan.lostClipIds,
						slidRegionIds: plan.slidRegionIds,
					}),
				};
			}
			let next: AxcutDocument;
			try {
				next = replaceTimeline(document, parsed.data.intervals, parsed.data.reason, "agent");
			} catch (err) {
				return failure(err instanceof Error ? err.message : String(err));
			}
			const kept = parsed.data.intervals.length;
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					clipCount: next.timeline.clips.length,
					trimCount: next.timeline.trimRanges.length,
					// What survived, by name. The old result reported two counts, and a
					// model reading `trimCount: 0` after a rebuild had nothing telling it
					// WHICH cut had ceased to exist — which is what made "the silence trim
					// is preserved" so easy to write.
					preservedClipIds: plan.slots.map((s) => s.keepClipId).filter((id): id is string => !!id),
					...(plan.absorbedTrimIds.length ? { absorbedTrimIds: plan.absorbedTrimIds } : {}),
					...(plan.clippedTrimIds.length ? { clippedTrimIds: plan.clippedTrimIds } : {}),
				}),
				summary:
					`rebuilt timeline from ${kept} interval${kept === 1 ? "" : "s"} ` +
					`(${next.timeline.clips.length} clips, ${next.timeline.trimRanges.length} trims)` +
					(plan.absorbedTrimIds.length
						? ` — ${plan.absorbedTrimIds.join(", ")} now fall outside the kept spans`
						: ""),
			};
		}

		case "addZoom": {
			const parsed = addZoomArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const twoLevels = refuseTwoLevels(args);
			if (twoLevels) return twoLevels;
			const startMs = toMs(Math.min(parsed.data.startSec, parsed.data.endSec));
			const endMs = toMs(Math.max(parsed.data.startSec, parsed.data.endSec));
			const level = zoomLevelArg(parsed.data.customScale);
			const zoom = withRotationPreset(
				{
					id: createId("zoom"),
					startMs,
					endMs,
					depth: (parsed.data.depth ?? 3) as 1 | 2 | 3 | 4 | 5 | 6,
					...level,
					focus: parsed.data.focus,
					focusMode: parsed.data.focusMode,
					...(parsed.data.hideCursor ? { hideCursor: true } : {}),
					source: "manual" as const,
				} as AxcutDocument["zoomRanges"][number],
				parsed.data.rotationPreset,
			);
			const placed = anchorForAgent(zoom, document, "zoom");
			const landing = landingOf(placed, document);
			if (!landing.anchored) return coversNoClip("zoom", startMs / 1000, endMs / 1000, document);
			const next: AxcutDocument = {
				...document,
				zoomRanges: [...document.zoomRanges, ...placed] as AxcutDocument["zoomRanges"],
			};
			const pastLimit = refuseScalePastLimit(next, landing.ids, parsed.data.customScale);
			if (pastLimit) return pastLimit;
			// Measured over what was STORED, never over what was asked for: `placed`
			// is the clamped, ventilated truth, so the report cannot end up
			// describing a window the zoom does not occupy.
			const anchor = cursorAnchorReport(placed, document, zoom.focus, options?.cursorTelemetry);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					zoomId: landing.ids[0],
					depth: zoom.depth,
					...(zoom.rotationPreset ? { rotationPreset: zoom.rotationPreset } : {}),
					// The depth alone is an ordinal; reported on its own it is what the
					// model turns into "3×" for a frame that renders 1.80×.
					renderedScale: effectiveZoomScale(zoom),
					...zoomBehaviourReport(zoom, document),
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...(anchor ? { cursorAnchor: anchor } : {}),
					...cutTransitionsReport(document, next),
				}),
				summary:
					`added zoom ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)} ` +
					`at ${effectiveZoomScale(zoom).toFixed(2)}×` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addZooms": {
			const parsed = addZoomsArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			return applyBatch(document, "addZoom", parsed.data.regions, options, "zoom");
		}

		case "setZoom": {
			const parsed = setZoomArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const twoLevels = refuseTwoLevels(args);
			if (twoLevels) return twoLevels;
			const { zoomId } = parsed.data;
			const existing = document.zoomRanges.find((z) => z.id === zoomId);
			if (!existing) return failure(`Unknown zoom: ${zoomId}`);
			const { startMs, endMs } = resolveSpanMs(existing, parsed.data.startSec, parsed.data.endSec);
			const blocked = refuseIfBlocked("zoom", document.zoomRanges, zoomId, { startMs, endMs });
			if (blocked) return blocked;
			const zoomPill = new Set(resolvePillIds(document.zoomRanges, zoomId));
			// ponytail: a depth write CLEARS customScale, and that is the whole
			// point. `effectiveZoomScale` returns customScale when it is set, so on a
			// migrated v1.7 zoom (`migrate.ts:185` keeps both fields) a `setZoom
			// {depth: 6}` used to store the 6, answer ok, and leave the picture at
			// 1.10× forever — a write that could not do what every layer involved
			// believed it did. Dropping the override is destructive of a fine-tuned
			// value, so it happens only on an explicit depth write (which IS a
			// request to change the strength) and is named in the result and the
			// summary rather than done quietly.
			const clearsCustomScale =
				parsed.data.depth !== undefined &&
				document.zoomRanges.some((z) => zoomPill.has(z.id) && z.customScale != null);
			const level = zoomLevelArg(parsed.data.customScale);
			const { hideCursor, focusMode } = parsed.data;
			const rebuiltZooms = replacePillSpan(
				// payload edits first, applied to every region under the pill…
				document.zoomRanges.map((z) => {
					if (!zoomPill.has(z.id)) return z;
					const { customScale, hideCursor: wasHidden, ...rest } = z;
					// A level the table has is written as its depth, which drops the custom scale.
					const keepsScale = !clearsCustomScale && !("depth" in level);
					const edited = {
						...rest,
						...(keepsScale && customScale != null ? { customScale } : {}),
						// As the inspector writes it: shown is the absence of the flag.
						...((hideCursor ?? wasHidden) ? { hideCursor: true } : {}),
						...(parsed.data.depth !== undefined
							? { depth: parsed.data.depth as 1 | 2 | 3 | 4 | 5 | 6 }
							: {}),
						...level,
						...(parsed.data.focus ? { focus: parsed.data.focus } : {}),
						...(focusMode ? { focusMode } : {}),
					};
					return parsed.data.rotationPreset === undefined
						? edited
						: withRotationPreset(edited, parsed.data.rotationPreset);
				}),
				// …then the span: clamped against different-property pills, then re-ventilated.
				zoomId,
				startMs,
				endMs,
				document.timeline.clips,
				() => createId("zoom"),
			) as AxcutDocument["zoomRanges"];
			const landing = landingAfterPillEdit(document.zoomRanges, rebuiltZooms, zoomPill, document);
			if (!landing.anchored) return coversNoClip("zoom", startMs / 1000, endMs / 1000, document);
			const next: AxcutDocument = { ...document, zoomRanges: rebuiltZooms };
			const pastLimit = refuseScalePastLimit(next, landing.ids, parsed.data.customScale);
			if (pastLimit) return pastLimit;
			// Read back off the document, not off the request: the pill may have been
			// re-ventilated, and `renderedScale` is the only number the viewer sees.
			const landed = new Set(landing.ids);
			const strength = rebuiltZooms.find((z) => landed.has(z.id));
			// The EFFECTIVE focus, read off the document exactly like `renderedScale`
			// is: a setZoom that moved only the span still gets told what its
			// untouched focus now looks at, which is most of the reason to reshape a
			// zoom at all.
			const anchor = strength
				? cursorAnchorReport(
						rebuiltZooms.filter((z) => landed.has(z.id)),
						document,
						strength.focus,
						options?.cursorTelemetry,
					)
				: undefined;
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					zoomId: landing.ids[0] ?? zoomId,
					...(strength
						? {
								depth: strength.depth,
								renderedScale: effectiveZoomScale(strength),
								...(strength.rotationPreset ? { rotationPreset: strength.rotationPreset } : {}),
								...zoomBehaviourReport(strength, document),
							}
						: {}),
					...(clearsCustomScale ? { clearedCustomScale: true } : {}),
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...(anchor ? { cursorAnchor: anchor } : {}),
					...cutTransitionsReport(document, next),
				}),
				summary:
					`updated zoom ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					(strength ? ` at ${effectiveZoomScale(strength).toFixed(2)}×` : "") +
					(clearsCustomScale ? " (cleared its custom scale so the depth applies)" : "") +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addSpeed": {
			const parsed = addSpeedArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const startMs = toMs(Math.min(parsed.data.startSec, parsed.data.endSec));
			const endMs = toMs(Math.max(parsed.data.startSec, parsed.data.endSec));
			const legacy = (document.legacyEditor as Record<string, unknown>) ?? {};
			const prev = (legacy.speedRegions as unknown[] | undefined) ?? [];
			const region = { id: createId("speed"), startMs, endMs, speed: parsed.data.speed };
			const placed = anchorForAgent(region, document, "speed");
			const landing = landingOf(placed, document);
			if (!landing.anchored) {
				return coversNoClip("speed region", startMs / 1000, endMs / 1000, document);
			}
			const next: AxcutDocument = {
				...document,
				legacyEditor: { ...legacy, speedRegions: [...prev, ...placed] },
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					speedId: landing.ids[0],
					speed: region.speed,
					...landingReport(landing, startMs / 1000, endMs / 1000),
				}),
				summary:
					`added ${parsed.data.speed}× speed ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "setSpeed": {
			const parsed = setSpeedArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const legacy = (document.legacyEditor as Record<string, unknown>) ?? {};
			const prev =
				(legacy.speedRegions as
					| Array<{ id: string; startMs: number; endMs: number; speed: number }>
					| undefined) ?? [];
			const existing = prev.find((s) => s.id === parsed.data.speedId);
			const speedPill = new Set(resolvePillIds(prev, parsed.data.speedId));
			if (!existing) return failure(`Unknown speed region: ${parsed.data.speedId}`);
			const { startMs, endMs } = resolveSpanMs(existing, parsed.data.startSec, parsed.data.endSec);
			const blocked = refuseIfBlocked("speed region", prev, parsed.data.speedId, {
				startMs,
				endMs,
			});
			if (blocked) return blocked;
			const speed = parsed.data.speed ?? existing.speed;
			const rebuiltSpeeds = replacePillSpan(
				prev.map((s) => (speedPill.has(s.id) ? { ...s, speed } : s)),
				parsed.data.speedId,
				startMs,
				endMs,
				document.timeline.clips,
				() => createId("speed"),
			);
			const landing = landingAfterPillEdit(prev, rebuiltSpeeds, speedPill, document);
			if (!landing.anchored) {
				return coversNoClip("speed region", startMs / 1000, endMs / 1000, document);
			}
			const next: AxcutDocument = {
				...document,
				legacyEditor: { ...legacy, speedRegions: rebuiltSpeeds },
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					speedId: landing.ids[0] ?? parsed.data.speedId,
					speed,
					...landingReport(landing, startMs / 1000, endMs / 1000),
				}),
				summary:
					`updated speed to ${speed}× over ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addAnnotation": {
			const parsed = addAnnotationArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { type } = parsed.data;
			const mismatch = refuseShapeMismatch(type, {
				...parsed.data,
				text: parsed.data.text || undefined,
			});
			if (mismatch) return mismatch;
			const startMs = toMs(Math.min(parsed.data.startSec, parsed.data.endSec));
			const endMs = toMs(Math.max(parsed.data.startSec, parsed.data.endSec));
			// The editor's new text: its defaults, then whatever look the caller asked for, on the
			// output frame with the box fitted to the text around x/y (the text's centre).
			const text = placeTextOnFrame(
				{
					id: createId("ann"),
					startMs,
					endMs,
					type: "text" as const,
					content: parsed.data.text,
					textContent: parsed.data.text,
					position: { x: 0, y: 0 },
					size: { width: 0, height: 0 },
					style: applyAnnotationLook(
						{
							color: "#ffffff",
							backgroundColor: DEFAULT_TEXT_PLATE,
							fontSize: 32,
							fontFamily: "Inter",
							fontWeight: "bold",
							fontStyle: "normal",
							textDecoration: "none",
							textAlign: "center",
							textAnimation: "none",
						},
						parsed.data,
					),
					zIndex: Math.max(0, ...document.annotations.map((a) => a.zIndex)) + 1,
				} as AxcutAnnotationRegion,
				{ x: parsed.data.x, y: parsed.data.y },
				document,
			);
			// An arrow or a blur is that text switched to its kind, as the inspector's type switch
			// does it, then given its box around x/y and its data. Nothing to convert through: the
			// box is set right after, in the kind's own reference box.
			const ann =
				type === "text"
					? text
					: shapeAnnotation(
							{
								...text,
								...convertAnnotationKind(text, type, {
									footage: null,
									frameAspect: 0,
									measure: measureTextInShippedFonts,
								}),
							},
							{ x: parsed.data.x, y: parsed.data.y },
							{
								width: parsed.data.width ?? DEFAULT_ANNOTATION_BOX.width,
								height: parsed.data.height ?? DEFAULT_ANNOTATION_BOX.height,
							},
							parsed.data,
							args,
						);
			const placed = anchorForAgent(ann, document, "ann");
			const landing = landingOf(placed, document);
			if (!landing.anchored) {
				return coversNoClip("annotation", startMs / 1000, endMs / 1000, document);
			}
			const next: AxcutDocument = {
				...document,
				annotations: [...document.annotations, ...placed] as AxcutDocument["annotations"],
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					annotationId: landing.ids[0],
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...annotationForAgent(placed[0] as AxcutAnnotationRegion),
				}),
				summary:
					(type === "text"
						? `added annotation "${parsed.data.text.slice(0, 24)}"`
						: `added ${type === "blur" ? "blur" : "arrow"}`) +
					` ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "setAnnotation": {
			const parsed = setAnnotationArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { annotationId } = parsed.data;
			const existing = document.annotations.find((a) => a.id === annotationId);
			const annPill = new Set(
				resolvePillIds(document.annotations, annotationId, 0.001, { annotations: true }),
			);
			if (!existing) return failure(`Unknown annotation: ${annotationId}`);
			const { startMs, endMs } = resolveSpanMs(existing, parsed.data.startSec, parsed.data.endSec);

			const { x, y, text, type, width, height } = parsed.data;
			const mismatch = refuseShapeMismatch(type ?? existing.type, parsed.data);
			if (mismatch) return mismatch;
			const frameAspect = resolveAspectRatioValue(
				document,
				getEditorSettings(document).aspectRatio,
			);
			const edit = (original: AxcutAnnotationRegion): AxcutAnnotationRegion => {
				// The inspector's type switch, through the footage under this very fragment: the box
				// changes reference (a blur lives on the footage, the rest on the frame) without
				// moving on screen, and the previous kind's content is parked, not lost.
				const converted = type !== undefined && type !== original.type;
				const a = converted
					? {
							...original,
							...convertAnnotationKind(original, type, {
								footage: annotationFootageRect(document, original.id),
								frameAspect,
								measure: measureTextInShippedFonts,
							}),
						}
					: original;
				const next: AxcutAnnotationRegion = {
					...a,
					...(text !== undefined ? { content: text, textContent: text } : {}),
					style: applyAnnotationLook(a.style, parsed.data),
				};
				const centre = {
					x: x ?? a.position.x + a.size.width / 2,
					y: y ?? a.position.y + a.size.height / 2,
				};
				const moved = x !== undefined || y !== undefined;
				if (a.type === "text") {
					// A text box is the size of its text: refit it whenever the text, its size, its font
					// or its weight changes, around its centre or the new one. One saved before frame placement
					// moves onto the frame the first time it is moved, as the editor does.
					const resized =
						text !== undefined ||
						parsed.data.fontSize !== undefined ||
						parsed.data.fontFamily !== undefined ||
						parsed.data.bold !== undefined;
					return moved || (resized && a.space === "frame")
						? placeTextOnFrame(next, centre, document)
						: next;
				}
				const reshaped =
					moved ||
					converted ||
					width !== undefined ||
					height !== undefined ||
					parsed.data.figureData !== undefined ||
					parsed.data.blurData !== undefined;
				if (!reshaped) return next;
				// An image, an arrow or a blur keeps its size unless given one, and moves its centre,
				// inside its own box.
				return shapeAnnotation(
					next,
					centre,
					{ width: width ?? a.size.width, height: height ?? a.size.height },
					parsed.data,
					args,
				);
			};
			const rebuiltAnnotations = replacePillSpan(
				document.annotations.map((a) => (annPill.has(a.id) ? edit(a) : a)),
				annotationId,
				startMs,
				endMs,
				document.timeline.clips,
				() => createId("ann"),
				0.001,
				{},
				{ annotations: true },
			);
			const landing = landingAfterPillEdit(
				document.annotations,
				rebuiltAnnotations,
				annPill,
				document,
			);
			if (!landing.anchored) {
				return coversNoClip("annotation", startMs / 1000, endMs / 1000, document);
			}
			const next: AxcutDocument = { ...document, annotations: rebuiltAnnotations };
			const landed = rebuiltAnnotations.find((a) => a.id === landing.ids[0]);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					annotationId: landing.ids[0] ?? annotationId,
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...(landed ? annotationForAgent(landed) : {}),
				}),
				summary:
					`updated annotation ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addLayoutChange": {
			const parsed = addLayoutChangeArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { timeSec, preset } = parsed.data;
			const run = layoutRuns(document).find((r) => timeSec >= r.start && timeSec < r.end);
			if (!run) return failure("The layout change must be inside a clip.");
			if (preset !== "no-webcam") {
				const blind = noCameraUnderSpan(document, timeSec, Math.min(run.end, timeSec + 0.001));
				if (blind) return blind;
			}
			const next = addLayoutChange(document, timeSec, preset);
			if (next === document) return failure("This layout already applies here; nothing to change.");
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					layoutSegments: documentSnapshotForModel(next).layoutSegments,
				}),
				summary: `layout ${preset} from ${formatSec(timeSec)} until ${formatSec(run.end)}`,
			};
		}
		case "setLayoutPreset": {
			const parsed = setLayoutPresetArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const run = layoutRuns(document).find((r) => r.ids.includes(parsed.data.layoutId));
			if (!run) return failure(`Unknown layout: ${parsed.data.layoutId}`);
			if (parsed.data.preset !== "no-webcam") {
				const blind = noCameraUnderSpan(document, run.start, run.end);
				if (blind) return blind;
			}
			const next = setLayoutPreset(document, parsed.data.layoutId, parsed.data.preset);
			if (next === document)
				return failure("This passage already uses this layout; nothing to change.");
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					layoutSegments: documentSnapshotForModel(next).layoutSegments,
				}),
				summary: `changed layout to ${parsed.data.preset}`,
			};
		}
		case "moveLayoutBoundary": {
			const parsed = moveLayoutBoundaryArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const runs = layoutRuns(document);
			const index = runs.findIndex((r) => r.ids.includes(parsed.data.layoutId));
			if (index <= 0)
				return failure("Only an existing change after the first passage can be moved.");
			const next = moveLayoutBoundary(document, parsed.data.layoutId, parsed.data.timeSec);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					layoutSegments: documentSnapshotForModel(next).layoutSegments,
				}),
				summary: "moved layout change",
			};
		}
		case "addCameraFullscreen": {
			const parsed = addCameraFullscreenArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const startMs = toMs(Math.min(parsed.data.startSec, parsed.data.endSec));
			const endMs = toMs(Math.max(parsed.data.startSec, parsed.data.endSec));
			const region = { id: createId("camfull"), startMs, endMs };
			const placed = anchorForAgent(region, document, "camfull");
			const landing = landingOf(placed, document);
			if (!landing.anchored) {
				return coversNoClip("full-camera region", startMs / 1000, endMs / 1000, document);
			}
			const blind = noCameraUnderSpan(document, landing.startSec, landing.endSec);
			if (blind) return blind;
			const next = applyLayoutSpan(document, landing.startSec, landing.endSec, "camera-only");
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					cameraFullscreenId: layoutRuns(next).find(
						(r) => r.member.preset === "camera-only" && r.end > landing.startSec,
					)?.ids[0],
					...landingReport(landing, startMs / 1000, endMs / 1000),
				}),
				summary:
					`full-camera ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addEffect": {
			const parsed = addEffectArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { effectId, effect, values = {}, target = "image" } = parsed.data;
			if ((effectId === undefined) === (effect === undefined)) {
				return failure(
					"Pass either `effect` to write a new effect, or `effectId` to reuse one of this project's (getCurrentDocument lists them under effectDefinitions), not both.",
				);
			}
			let definition: AxcutShaderEffect;
			let check: ShaderEffectCheck | null = null;
			const created = effect !== undefined;
			if (effect) {
				const { image: imageFile, ...written } = effect;
				const attached =
					imageFile === undefined ? null : attachedEffectImage(imageFile, options?.effectImage);
				if (attached && "error" in attached) {
					return failure(`The effect was NOT placed: ${attached.error}`);
				}
				const checked = checkedEffectDefinition(
					{
						id: createId("fx"),
						...written,
						...(attached ? { image: attached.image } : {}),
						contract: SHADER_EFFECT_CONTRACT,
						params: effect.params ?? [],
						origin: "agent",
					},
					options?.checkShaderEffect,
				);
				if ("error" in checked) return failure(checked.error);
				({ definition, check } = checked);
			} else {
				const existing = findShaderEffect(document, effectId as string);
				if (!existing) return failure(`Unknown effect: ${effectId}.`);
				definition = existing;
			}
			const startMs = toMs(Math.min(parsed.data.startSec, parsed.data.endSec));
			const endMs = toMs(Math.max(parsed.data.startSec, parsed.data.endSec));
			const blocked = effectBlocked(document.shaderEffectRanges ?? [], startMs, endMs);
			if (blocked) return failure(`The effect was NOT placed: ${blocked}`);
			const animated = storedShaderEffectAnimate(definition, parsed.data.animate ?? {});
			if ("error" in animated) return failure(`The effect was NOT placed: ${animated.error}`);
			const region = {
				id: createId("fxr"),
				startMs,
				endMs,
				effectId: definition.id,
				values: storedShaderEffectValues(definition, values),
				...(animated.animate ? { animate: animated.animate } : {}),
				target,
			};
			const placed = anchorForAgent(region, document, "fxr");
			const landing = landingOf(placed, document);
			if (!landing.anchored) return coversNoClip("effect", startMs / 1000, endMs / 1000, document);
			const next: AxcutDocument = {
				...document,
				shaderEffects: created
					? [...(document.shaderEffects ?? []), definition]
					: (document.shaderEffects ?? []),
				shaderEffectRanges: [...(document.shaderEffectRanges ?? []), ...placed],
			};
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					effectRegionId: landing.ids[0],
					effectId: definition.id,
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...(created ? { validated: check !== null } : {}),
					...effectCostReport(definition, landing.startSec, landing.endSec),
				}),
				summary:
					`effect "${definition.name}" ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "setEffect": {
			const parsed = setEffectArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const prev = document.shaderEffectRanges ?? [];
			const existing = prev.find((r) => r.id === parsed.data.effectRegionId);
			if (!existing) return failure(`Unknown effect region: ${parsed.data.effectRegionId}`);
			const definition = findShaderEffect(document, existing.effectId);
			if (!definition) return failure(`Effect ${existing.effectId} is missing from the project.`);
			const pillIds = new Set(resolvePillIds(prev, existing.id));
			const pill = coalesceRegionsForRuler(prev).find((p) => p.ids.includes(existing.id));
			const { values, animate, target } = parsed.data;
			// Each parameter passed replaces its whole keyframe list; an empty list removes it.
			const animated = storedShaderEffectAnimate(definition, {
				...existing.animate,
				...animate,
			});
			if ("error" in animated) return failure(`The effect was NOT changed: ${animated.error}`);
			const { startMs, endMs } = resolveSpanMs(
				pill
					? { startMs: Math.round(pill.start * 1000), endMs: Math.round(pill.end * 1000) }
					: existing,
				parsed.data.startSec,
				parsed.data.endSec,
			);
			const blocked = effectBlocked(prev, startMs, endMs, pillIds);
			if (blocked) return failure(`The effect was NOT changed: ${blocked}`);
			const moved = parsed.data.startSec !== undefined || parsed.data.endSec !== undefined;
			// The span is replaced before the patch: patched first, the pill could take the same
			// values as a touching neighbour, coalesce with it, and move it along.
			const spanned = moved
				? replacePillSpan(prev, existing.id, startMs, endMs, document.timeline.clips, () =>
						createId("fxr"),
					)
				: prev;
			const others = new Set(prev.filter((r) => !pillIds.has(r.id)).map((r) => r.id));
			const rebuilt = spanned.map((r) => {
				if (others.has(r.id)) return r;
				const patched = {
					...r,
					values:
						values === undefined
							? r.values
							: storedShaderEffectValues(definition, { ...r.values, ...values }),
					target: target ?? r.target,
				};
				return animate === undefined ? patched : withShaderEffectAnimate(patched, animated.animate);
			});
			const landing = landingAfterPillEdit(prev, rebuilt, pillIds, document);
			if (!landing.anchored) return coversNoClip("effect", startMs / 1000, endMs / 1000, document);
			const next: AxcutDocument = { ...document, shaderEffectRanges: rebuilt };
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					effectRegionId: landing.ids[0] ?? existing.id,
					effectId: definition.id,
					...landingReport(landing, startMs / 1000, endMs / 1000),
					...effectCostReport(definition, landing.startSec, landing.endSec),
				}),
				summary:
					`updated effect "${definition.name}" ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "setEffectDefinition": {
			const parsed = setEffectDefinitionArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { effectId, image: imageFile, ...patch } = parsed.data;
			const existing = findShaderEffect(document, effectId);
			if (!existing) return failure(`Unknown effect: ${effectId}.`);
			const attached =
				typeof imageFile === "string" ? attachedEffectImage(imageFile, options?.effectImage) : null;
			if (attached && "error" in attached) {
				return failure(`The effect was NOT changed: ${attached.error}`);
			}
			// An image given or taken away recompiles too: `image()` exists only with one.
			const recompile =
				patch.code !== undefined || patch.params !== undefined || imageFile !== undefined;
			const candidate = {
				...existing,
				...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
				// A file replaces the image, `null` removes it, and nothing said keeps it.
				image: imageFile === undefined ? existing.image : attached?.image,
				cost: recompile ? undefined : existing.cost,
			};
			let definition: AxcutShaderEffect;
			let check: ShaderEffectCheck | null = null;
			if (recompile) {
				const checked = checkedEffectDefinition(candidate, options?.checkShaderEffect);
				if ("error" in checked) return failure(checked.error);
				({ definition, check } = checked);
			} else {
				const checked = shaderEffectSchema.safeParse(candidate);
				if (!checked.success) return failure(checked.error.message);
				definition = checked.data;
			}
			// The regions follow the new parameters: a removed one's value drops, bounds re-clamp. The
			// keyframes of a parameter removed or re-typed drop too; the others re-clamp.
			const typeOf = (params: AxcutShaderEffect["params"], name: string) =>
				params.find((p) => p.name === name)?.type;
			const keptAnimate = (animate: AxcutShaderEffectRange["animate"]) => {
				const kept = Object.entries(animate ?? {}).filter(
					([name]) => typeOf(definition.params, name) === typeOf(existing.params, name),
				);
				const stored = storedShaderEffectAnimate(definition, Object.fromEntries(kept));
				return "error" in stored ? undefined : stored.animate;
			};
			const next: AxcutDocument = {
				...document,
				shaderEffects: (document.shaderEffects ?? []).map((e) =>
					e.id === effectId ? definition : e,
				),
				shaderEffectRanges: (document.shaderEffectRanges ?? []).map((r) =>
					r.effectId === effectId
						? withShaderEffectAnimate(
								{ ...r, values: storedShaderEffectValues(definition, r.values) },
								keptAnimate(r.animate),
							)
						: r,
				),
			};
			const regions = coalesceForAgent(
				(next.shaderEffectRanges ?? []).filter((r) => r.effectId === effectId),
			);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					effectId,
					regions: regions.length,
					...(recompile ? { validated: check !== null } : {}),
					...(definition.cost ? { cost: definition.cost } : {}),
				}),
				summary: `updated effect "${definition.name}" (${regions.length} region${regions.length === 1 ? "" : "s"})`,
			};
		}

		case "getEffect": {
			const parsed = getEffectArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const effect = findShaderEffect(document, parsed.data.effectId);
			if (!effect) return failure(`Unknown effect: ${parsed.data.effectId}.`);
			const regions = coalesceForAgent(
				(document.shaderEffectRanges ?? []).filter((r) => r.effectId === effect.id),
			).map((r) => ({
				id: r.id,
				startSec: roundSec(r.startMs),
				endSec: roundSec(r.endMs),
				target: r.target,
				values: r.values,
				...(r.animate ? { animate: r.animate } : {}),
			}));
			return {
				ok: true,
				resultJson: JSON.stringify({ ...effect, regions }),
				summary: `read effect "${effect.name}"`,
			};
		}

		case "setCameraFullscreen": {
			const parsed = setCameraFullscreenArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const runs = layoutRuns(document);
			const index = runs.findIndex(
				(r) => r.member.preset === "camera-only" && r.ids.includes(parsed.data.cameraFullscreenId),
			);
			const existing = runs[index];
			if (!existing)
				return failure(`Unknown full-camera region: ${parsed.data.cameraFullscreenId}`);
			const { startMs, endMs } = resolveSpanMs(
				{ startMs: existing.start * 1000, endMs: existing.end * 1000 },
				parsed.data.startSec,
				parsed.data.endSec,
			);
			const placed = anchorForAgent({ id: createId("layout"), startMs, endMs }, document, "layout");
			const landing = landingOf(placed, document);
			if (!landing.anchored) {
				return coversNoClip("full-camera region", startMs / 1000, endMs / 1000, document);
			}
			const blindMove = noCameraUnderSpan(document, landing.startSec, landing.endSec);
			if (blindMove) return blindMove;
			const base = applyLayoutSpan(
				document,
				existing.start,
				existing.end,
				runs[index - 1]?.member.preset ?? defaultLayoutPreset(document),
			);
			const next = applyLayoutSpan(base, landing.startSec, landing.endSec, "camera-only");
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					cameraFullscreenId: layoutRuns(next).find(
						(r) => r.member.preset === "camera-only" && r.end > landing.startSec,
					)?.ids[0],
					...landingReport(landing, startMs / 1000, endMs / 1000),
				}),
				summary:
					`moved full-camera to ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "addAudio": {
			const parsed = addAudioArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { assetId, kind, offsetSec, gainDb, fadeInMs, fadeOutMs } = parsed.data;
			const asset = document.assets.find((a) => a.id === assetId);
			// Two distinct refusals, because they need two different corrections: an
			// unknown id is a hallucinated asset, a video id is the model reaching for
			// footage. Naming the audio the project HAS is what stops the retry loop.
			if (!asset) {
				const available = document.assets.filter((a) => a.kind === "audio");
				return failure(
					`Unknown asset: ${assetId}.` +
						(available.length
							? ` Imported audio in this project: ${available.map((a) => `${a.id} (${a.label})`).join(", ")}.`
							: " This project has no imported audio: a file has to be imported into it first (importMedia, where it is offered)."),
				);
			}
			if (asset.kind !== "audio") {
				return failure(
					`Asset ${assetId} is video, not audio. addAudio plays an imported audio file over the recording; to place footage on the timeline use insertClip.`,
				);
			}
			const durationSec = asset.durationSec ?? 0;
			// "Start the file at offsetSec" is only answerable when there is file left
			// there. Past the end it yields a track that plays silence, which the model
			// then reports as having placed audio. Unknown duration is not a refusal: an
			// import whose probe failed carries 0 until the renderer re-probes it.
			if (durationSec > 0 && offsetSec >= durationSec) {
				return failure(
					`offsetSec ${offsetSec}s is at or past the end of ${assetId} (${durationSec}s), so the track would play nothing. Pick an offset inside the file.`,
				);
			}
			// No endSec means "as long as the file is" — the natural span, and the one
			// the editor's own add uses, so the model never has to compute it.
			const startSec = parsed.data.startSec;
			const endSec =
				parsed.data.endSec ??
				startSec + Math.max(0.1, (durationSec || DEFAULT_AGENT_AUDIO_SEC) - offsetSec);
			const startMs = toMs(Math.min(startSec, endSec));
			const endMs = toMs(Math.max(startSec, endSec));
			const trackId = createId("audio");
			const withTrack = placeAudioTrackInDocument(
				document,
				{
					id: trackId,
					trackId,
					startMs,
					endMs,
					assetId,
					kind,
					durationSec,
					offsetMs: toMs(offsetSec),
					gainDb,
					loop: false,
					fadeInMs,
					fadeOutMs,
					muted: false,
					label: asset.label,
					origin: "agent",
				} as AxcutDocument["audioTracks"][number],
				() => createId("audio"),
				"create",
			);
			if (withTrack === document) {
				return coversNoClip("audio", startMs / 1000, endMs / 1000, document);
			}
			const placed = withTrack.audioTracks.filter((t) => trackGroupId(t) === trackId);
			const next: AxcutDocument = withTrack;
			const landing = landingOf(placed, document);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					audioId: trackId,
					...landingReport(landing, startMs / 1000, endMs / 1000),
				}),
				summary:
					`added ${kind} "${asset.label}" ${formatSec(landing.startSec)} – ${formatSec(landing.endSec)}` +
					landingSuffix(landing, startMs / 1000, endMs / 1000),
			};
		}

		case "setAudio": {
			const parsed = setAudioArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { audioId } = parsed.data;
			const pill = collapseTracksToPills(document.audioTracks).find(
				(t) => trackGroupId(t) === audioId,
			);
			if (!pill) return failure(`Unknown audio track: ${audioId}`);

			if (parsed.data.offsetSec !== undefined) {
				const asset = document.assets.find((a) => a.id === pill.assetId);
				const durationSec = asset?.durationSec ?? 0;
				if (durationSec > 0 && parsed.data.offsetSec >= durationSec) {
					return failure(
						`offsetSec ${parsed.data.offsetSec}s is at or past the end of ${pill.assetId} (${durationSec}s), so the track would play nothing.`,
					);
				}
			}

			// Payload first, through the helper that keeps every fragment of the group in
			// agreement — gain, mute, loop and the offset are all track-wide, and a patch
			// that reached only one fragment would split the pill in two.
			let next = patchAudioTrack(document, audioId, {
				...(parsed.data.gainDb !== undefined ? { gainDb: parsed.data.gainDb } : {}),
				...(parsed.data.muted !== undefined ? { muted: parsed.data.muted } : {}),
				...(parsed.data.loop !== undefined ? { loop: parsed.data.loop } : {}),
				...(parsed.data.fadeInMs !== undefined ? { fadeInMs: parsed.data.fadeInMs } : {}),
				...(parsed.data.fadeOutMs !== undefined ? { fadeOutMs: parsed.data.fadeOutMs } : {}),
				...(parsed.data.offsetSec !== undefined ? { offsetMs: toMs(parsed.data.offsetSec) } : {}),
			});

			// A span or lane change re-anchors: drop the group and lay it down again, so
			// the fragments are re-cut against the clips the new span covers rather than
			// patched in place against the old ones.
			const wantsRespan =
				parsed.data.startSec !== undefined ||
				parsed.data.endSec !== undefined ||
				parsed.data.kind !== undefined;
			if (wantsRespan) {
				const current =
					collapseTracksToPills(next.audioTracks).find((t) => trackGroupId(t) === audioId) ?? pill;
				const { startMs, endMs } = resolveSpanMs(current, parsed.data.startSec, parsed.data.endSec);
				// A `kind` flip re-clamps against the DESTINATION lane's neighbours, not the
				// one it is leaving — moving a take onto the music row must respect what is
				// already on the music row (issue #560).
				const moved = placeAudioTrackInDocument(
					next,
					{
						...current,
						id: audioId,
						trackId: audioId,
						startMs,
						endMs,
						...(parsed.data.kind !== undefined ? { kind: parsed.data.kind } : {}),
					},
					() => createId("audio"),
					"move",
				);
				if (moved === next) {
					return coversNoClip("audio", startMs / 1000, endMs / 1000, document);
				}
				next = moved;
			}

			const after = collapseTracksToPills(next.audioTracks).find(
				(t) => trackGroupId(t) === audioId,
			);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					audioId,
					startSec: roundSec(after?.startMs ?? pill.startMs),
					endSec: roundSec(after?.endMs ?? pill.endMs),
					fadeInMs: after?.fadeInMs ?? pill.fadeInMs,
					fadeOutMs: after?.fadeOutMs ?? pill.fadeOutMs,
				}),
				summary: `updated audio ${audioId} ${formatSec(roundSec(after?.startMs ?? pill.startMs))} – ${formatSec(roundSec(after?.endMs ?? pill.endMs))}`,
			};
		}

		case "removeTrim": {
			const parsed = removeTrimArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { trimRangeId } = parsed.data;
			if (!document.timeline.trimRanges.some((s) => s.id === trimRangeId)) {
				return failure(`Unknown trim range: ${trimRangeId}`);
			}
			const next = removeRegion(document, "trim", trimRangeId);
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({ removed: trimRangeId, kind: "trim" }),
				summary: `removed trim ${trimRangeId}`,
			};
		}

		case "removeModifier": {
			const parsed = removeModifierArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { id } = parsed.data;
			const legacy = (document.legacyEditor as Record<string, unknown>) ?? {};
			const speedRegions = (legacy.speedRegions as Array<{ id: string }> | undefined) ?? [];
			const cameraFullscreenRegions =
				(legacy.cameraFullscreenRegions as Array<{ id: string }> | undefined) ?? [];
			let kind: ModifierKind | null = null;
			if (document.zoomRanges.some((z) => z.id === id)) kind = "zoom";
			else if (document.annotations.some((a) => a.id === id)) kind = "annotation";
			else if (speedRegions.some((s) => s.id === id)) kind = "speed";
			else if (cameraFullscreenRegions.some((c) => c.id === id)) kind = "cameraFullscreen";
			else if (document.audioTracks.some((t) => trackGroupId(t) === id)) kind = "audio";
			else if ((document.shaderEffectRanges ?? []).some((r) => r.id === id)) kind = "shaderEffect";
			else if (layoutRuns(document).some((r) => r.ids.includes(id))) kind = "layout";
			if (kind === "layout" && layoutRuns(document)[0]?.ids.includes(id)) {
				return failure("The first layout cannot be removed. Change its preset instead.");
			}
			if (!kind) {
				return failure(
					`No zoom / speed / annotation / full-camera / audio / effect modifier with id ${id}. ` +
						`For a trim use removeTrim; for a clip use removeClip.`,
				);
			}
			const beforeIds = modifierIds(document, kind);
			const next = removeRegion(document, kind, id);
			const remainingIds = new Set(modifierIds(next, kind));
			const removedIds = beforeIds.filter((candidateId) => !remainingIds.has(candidateId));
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({ removed: id, removedIds, kind }),
				summary:
					removedIds.length === 1
						? `removed ${kind} ${id}`
						: `removed ${removedIds.length} ${kind} rows: ${removedIds.join(", ")}`,
			};
		}

		case "removeClip": {
			const parsed = removeClipArgs.safeParse(args);
			if (!parsed.success) return failure(parsed.error.message);
			const { clipId } = parsed.data;
			if (!document.timeline.clips.some((c) => c.id === clipId)) {
				return failure(`Unknown clip: ${clipId}`);
			}
			const next = removeClip(document, clipId);
			const dropped = droppedByEdit(document, next);
			const casualties = dropped.droppedModifierIds.length + dropped.droppedTrimIds.length;
			return {
				ok: true,
				document: next,
				resultJson: JSON.stringify({
					removed: clipId,
					clipCount: next.timeline.clips.length,
					...dropped,
				}),
				summary:
					`removed clip ${clipId}` +
					(casualties > 0
						? ` — dropped ${[...dropped.droppedModifierIds, ...dropped.droppedTrimIds].join(", ")}`
						: ""),
			};
		}

		default:
			return failure(`Unknown tool: ${name}`);
	}
}
