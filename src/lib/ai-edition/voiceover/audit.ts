// Read-only pre-flight for voiceover projects. Reuses the existing project
// audit result shape so `openscreen audit` can include these checks when the
// document carries a voiceover state.

import type { AxcutDocument } from "../schema";
import { formatPreset } from "./formats";
import { deriveFreezeHolds } from "./schedule";
import type { VoiceoverState } from "./schema";
import { resolveScreenGaps, screenClipDurationMs } from "./screen";

export type VoiceoverIssueCode =
	| "vo_no_beats"
	| "vo_beat_without_take"
	| "vo_retake_pending"
	| "vo_needs_decision"
	| "vo_placement_overlap"
	| "vo_drift"
	| "vo_missing_take_asset"
	| "vo_layout_hides_all"
	| "vo_room_tone_missing"
	| "vo_out_of_sync"
	| "vo_freeze_hold"
	| "vo_duration_out_of_bounds"
	| "vo_no_slate"
	| "vo_screen_overlap"
	| "vo_screen_missing_asset"
	| "vo_screen_invalid_range"
	| "vo_screen_gaps"
	| "vo_screen_duration_mismatch";

export interface VoiceoverIssue {
	code: VoiceoverIssueCode;
	severity: "error" | "warning" | "info";
	message: string;
}

export interface VoiceoverAuditResult {
	ok: boolean;
	programmeEndSec: number;
	issues: VoiceoverIssue[];
}

const round = (value: number) => Math.round(value * 1000) / 1000;

export function auditVoiceoverState(
	document: AxcutDocument,
	stateInput: VoiceoverState,
): VoiceoverAuditResult {
	const issues: VoiceoverIssue[] = [];
	const preset = formatPreset(stateInput.format);
	const assetIds = new Set(document.assets.map((asset) => asset.id));

	if (stateInput.beats.length === 0) {
		issues.push({
			code: "vo_no_beats",
			severity: "warning",
			message: "Voiceover project has no beats/script lines yet.",
		});
	}
	if (!stateInput.slate) {
		issues.push({
			code: "vo_no_slate",
			severity: "info",
			message: "No slate configured for voiceover takes.",
		});
	}
	for (const beat of stateInput.beats) {
		const candidates = stateInput.takes.filter(
			(item) => item.beatId === beat.id && item.verdict !== "rejected",
		);
		const take = candidates.find((item) => item.selected) ?? candidates[candidates.length - 1];
		if (!take) {
			issues.push({
				code: "vo_beat_without_take",
				severity: "warning",
				message: `Beat ${beat.id} has no usable take yet.`,
			});
		} else if (take.verdict === "retake") {
			issues.push({
				code: "vo_retake_pending",
				severity: "warning",
				message: `Beat ${beat.id} still needs a retake (${take.reason || "attempt flagged"}).`,
			});
		} else if (take.verdict === "needs-decision") {
			issues.push({
				code: "vo_needs_decision",
				severity: "warning",
				message: `Beat ${beat.id} reached the 3-attempt limit and awaits a keep/re-record choice.`,
			});
		}
	}
	for (const take of stateInput.takes) {
		if (take.verdict === "rejected") continue;
		if (!assetIds.has(take.assetId)) {
			issues.push({
				code: "vo_missing_take_asset",
				severity: "error",
				message: `Take ${take.id} references asset ${take.assetId}, which is not in the project.`,
			});
		}
	}
	const placements = [...stateInput.placements].sort((a, b) => a.startSec - b.startSec);
	let programmeEndSec = 0;
	for (let i = 0; i < placements.length; i++) {
		const current = placements[i];
		programmeEndSec = Math.max(programmeEndSec, current.endSec);
		if (current.endSec <= current.startSec) {
			issues.push({
				code: "vo_placement_overlap",
				severity: "error",
				message: `Placement ${current.id} has zero duration.`,
			});
		}
		const next = placements[i + 1];
		if (next && next.startSec < current.endSec - 0.001) {
			issues.push({
				code: "vo_placement_overlap",
				severity: "error",
				message: `Placements ${current.id} and ${next.id} overlap.`,
			});
		}
		if (current.driftSec > 4.001) {
			issues.push({
				code: "vo_drift",
				severity: "warning",
				message: `Placement ${current.id} drifts ${round(current.driftSec)}s past its anchor.`,
			});
		}
	}
	if (programmeEndSec > 0) {
		if (programmeEndSec < preset.minDurationSec) {
			issues.push({
				code: "vo_duration_out_of_bounds",
				severity: "info",
				message: `Voiceover is ${round(programmeEndSec)}s, below ${preset.label}'s ${preset.minDurationSec}s target minimum.`,
			});
		}
		if (programmeEndSec > preset.maxDurationSec) {
			issues.push({
				code: "vo_duration_out_of_bounds",
				severity: "warning",
				message: `Voiceover is ${round(programmeEndSec)}s, above ${preset.label}'s ${preset.maxDurationSec}s target maximum.`,
			});
		}
	}
	if (
		stateInput.layoutSegments.length > 0 &&
		!stateInput.layoutSegments.some((segment) => segment.layout !== "hidden")
	) {
		issues.push({
			code: "vo_layout_hides_all",
			severity: "error",
			message: "The layout schedule hides the portrait for the whole programme.",
		});
	}
	const longPauseCount = stateInput.takes.reduce(
		(count, take) =>
			count +
			(!take.muted && take.verdict !== "rejected"
				? take.measurements.silenceSpans.filter((span) => span.endSec - span.startSec >= 2.4).length
				: 0),
		0,
	);
	if (longPauseCount > 0 && !stateInput.roomTone) {
		issues.push({
			code: "vo_room_tone_missing",
			severity: "warning",
			message: "Long pauses (>2.4s) exist but no room tone was captured to cover clean-up joins.",
		});
	}
	const syncedTracks = document.audioTracks.filter((track) =>
		(track.trackId ?? track.id).startsWith("vo:"),
	);
	if (placements.length !== syncedTracks.length) {
		issues.push({
			code: "vo_out_of_sync",
			severity: "warning",
			message: `Voiceover state has ${placements.length} placement(s) but the document has ${syncedTracks.length} voiceover track(s); run sync.`,
		});
	}
	const screenCoverage = document.timeline.clips.map((clip) => ({
		startSec: clip.timelineStartSec,
		endSec: clip.timelineEndSec,
	}));
	const freezeHolds =
		programmeEndSec > 0 && screenCoverage.length > 0
			? deriveFreezeHolds(programmeEndSec, screenCoverage)
			: [];
	for (const hold of freezeHolds) {
		issues.push({
			code: "vo_freeze_hold",
			severity: stateInput.freezeHolds.some(
				(existing) =>
					existing.startSec <= hold.startSec + 0.001 && existing.endSec >= hold.endSec - 0.001,
			)
				? "info"
				: "warning",
			message: `Programme ${round(hold.startSec)}–${round(hold.endSec)}s has no screen clip and needs a freeze hold.`,
		});
	}
	return {
		ok: !issues.some((issue) => issue.severity === "error"),
		programmeEndSec: round(programmeEndSec),
		issues,
	};
}

export function auditScreenClips(
	document: AxcutDocument,
	programmeEndMs: number,
): VoiceoverAuditResult {
	const issues: VoiceoverIssue[] = [];
	const clips = document.screenClips ?? [];
	const assetIds = new Set(document.assets.map((asset) => asset.id));
	const ordered = [...clips].sort((a, b) => a.outputStartMs - b.outputStartMs);
	for (let i = 0; i < ordered.length; i++) {
		const clip = ordered[i];
		if (!assetIds.has(clip.assetId)) {
			issues.push({
				code: "vo_screen_missing_asset",
				severity: "error",
				message: `Screen clip ${clip.id} references asset ${clip.assetId}, which is not in the project.`,
			});
		}
		const expected = screenClipDurationMs(clip);
		const actual = clip.outputEndMs - clip.outputStartMs;
		if (Math.abs(expected - actual) > 40) {
			issues.push({
				code: "vo_screen_invalid_range",
				severity: "warning",
				message: `Screen clip ${clip.id} output span ${round(actual)}ms does not match its source window/speed (${round(expected)}ms).`,
			});
		}
		const next = ordered[i + 1];
		if (next && next.outputStartMs < clip.outputEndMs - 0.001) {
			issues.push({
				code: "vo_screen_overlap",
				severity: "warning",
				message: `Screen clips ${clip.id} and ${next.id} overlap on the output clock; resolve with placeScreenClip.`,
			});
		}
	}
	if (programmeEndMs > 0) {
		const gaps = resolveScreenGaps(clips, programmeEndMs);
		const uncoveredMs = gaps.reduce((sum, gap) => sum + (gap.endMs - gap.startMs), 0);
		if (uncoveredMs > 0) {
			issues.push({
				code: "vo_screen_gaps",
				severity: "info",
				message: `${gaps.length} screen gap(s), ${round(uncoveredMs / 1000)}s uncovered on the output clock (freeze/portrait fallback applies).`,
			});
		}
	}
	return {
		ok: !issues.some((issue) => issue.severity === "error"),
		programmeEndSec: round(programmeEndMs / 1000),
		issues,
	};
}

export function auditVoiceover(document: AxcutDocument): VoiceoverAuditResult | null {
	if (!document.voiceover) return null;
	return auditVoiceoverState(document, document.voiceover);
}
