// Project audit: a read-only pre-flight over the saved document. It answers the
// questions a user asks right before export — is anything missing, is anything
// off the timeline, and what clean-up is still on the table — without touching
// the file. Pure: no store, no renderer, no IO.

import { programmeDurationSec } from "../chapters";
import { readSpeedRegions } from "../document/timeline";
import { detectEditPlan } from "../edit-plan";
import type { AxcutDocument } from "../schema";
import { auditScreenClips, auditVoiceover, type VoiceoverIssueCode } from "../voiceover/audit";
import { type ScreenDiagnostics, screenDiagnostics } from "../voiceover/context";

export type AuditSeverity = "error" | "warning" | "info";

export type AuditIssueCode =
	| "no_clips"
	| "empty_duration"
	| "missing_asset"
	| "clip_exceeds_media"
	| "no_transcript"
	| "audio_missing_asset"
	| "audio_outside_timeline"
	| "speed_region_overlap"
	| "chapters_unsorted"
	| "chapter_out_of_range"
	| "chapter_duplicate_start"
	| "no_chapters"
	| "cleanup_available"
	| VoiceoverIssueCode;

export interface AuditIssue {
	code: AuditIssueCode;
	severity: AuditSeverity;
	message: string;
	clipId?: string;
	assetId?: string;
	trackId?: string;
	chapterId?: string;
}

export interface ProjectAudit {
	ok: boolean;
	/** Programme length on the export clock (trims skipped, speed applied). */
	durationSec: number;
	/** Raw ruler end of the last clip. */
	rawDurationSec: number;
	clipCount: number;
	audioTrackCount: number;
	chapterCount: number;
	transcriptWordCount: number;
	cleanup: {
		candidateCount: number;
		cutCount: number;
		potentialSavedSec: number;
	};
	/** Structured screen-rail report for voiceover projects (gaps, coverage, overlaps). */
	screenDiagnostics?: ScreenDiagnostics;
	issues: AuditIssue[];
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

export function auditDocument(document: AxcutDocument): ProjectAudit {
	const { clips, trimRanges } = document.timeline;
	const issues: AuditIssue[] = [];
	const assetById = new Map(document.assets.map((asset) => [asset.id, asset]));
	const durationSec = round(programmeDurationSec(document));

	let rawDurationSec = 0;
	let transcriptWordCount = 0;
	for (const transcript of document.transcripts) {
		transcriptWordCount += transcript.words.length;
	}
	if (document.transcript) {
		transcriptWordCount += document.transcript.words.length;
	}

	if (clips.length === 0) {
		issues.push({
			code: "no_clips",
			severity: "error",
			message: "The timeline has no clips to export.",
		});
	}

	for (const clip of clips) {
		const asset = assetById.get(clip.assetId);
		if (!asset) {
			issues.push({
				code: "missing_asset",
				severity: "error",
				message: `Clip ${clip.id} references missing asset ${clip.assetId}.`,
				clipId: clip.id,
				assetId: clip.assetId,
			});
		}
		const sourceEnd =
			clip.sourceEndSec ??
			asset?.durationSec ??
			clip.sourceStartSec + (clip.timelineEndSec - clip.timelineStartSec);
		const sourceLen = Math.max(0, sourceEnd - clip.sourceStartSec);
		rawDurationSec = Math.max(rawDurationSec, clip.timelineStartSec + sourceLen);
		if (asset?.durationSec !== undefined && clip.sourceEndSec !== undefined) {
			if (clip.sourceEndSec > asset.durationSec + 0.05) {
				issues.push({
					code: "clip_exceeds_media",
					severity: "warning",
					message: `Clip ${clip.id} ends at ${round(clip.sourceEndSec)}s, past the media's ${round(asset.durationSec)}s.`,
					clipId: clip.id,
					assetId: clip.assetId,
				});
			}
		}
	}
	rawDurationSec = round(rawDurationSec);

	if (clips.length > 0 && durationSec <= 0) {
		issues.push({
			code: "empty_duration",
			severity: "error",
			message: "The programme has zero duration after trims and speed changes.",
		});
	}
	if (clips.length > 0 && transcriptWordCount === 0) {
		issues.push({
			code: "no_transcript",
			severity: "info",
			message:
				"No transcript yet — captions, edit plan and chapter titles have no speech to work from.",
		});
	}

	for (const track of document.audioTracks) {
		if (!assetById.has(track.assetId)) {
			issues.push({
				code: "audio_missing_asset",
				severity: "warning",
				message: `Audio track ${track.id} references missing asset ${track.assetId}.`,
				trackId: track.id,
				assetId: track.assetId,
			});
		}
		if (rawDurationSec > 0 && track.startMs / 1000 > rawDurationSec + 0.05) {
			issues.push({
				code: "audio_outside_timeline",
				severity: "warning",
				message: `Audio track ${track.id} starts after the end of the timeline.`,
				trackId: track.id,
			});
		}
	}

	const speedRegions = [...readSpeedRegions(document)].sort((a, b) => a.startMs - b.startMs);
	for (let i = 1; i < speedRegions.length; i++) {
		if (speedRegions[i].startMs < speedRegions[i - 1].endMs - 0.5) {
			issues.push({
				code: "speed_region_overlap",
				severity: "warning",
				message: `Speed regions overlap around ${round(speedRegions[i].startMs / 1000)}s; only the first applies.`,
			});
		}
	}

	const chapters = document.chapters ?? [];
	const seenStarts = new Set<number>();
	let previousStart = -1;
	for (const chapter of chapters) {
		if (chapter.startSec < previousStart - 0.001) {
			issues.push({
				code: "chapters_unsorted",
				severity: "warning",
				message: `Chapter "${chapter.title}" is out of order.`,
				chapterId: chapter.id,
			});
		}
		previousStart = Math.max(previousStart, chapter.startSec);
		if (durationSec > 0 && chapter.startSec > durationSec + 0.05) {
			issues.push({
				code: "chapter_out_of_range",
				severity: "warning",
				message: `Chapter "${chapter.title}" starts after the programme ends.`,
				chapterId: chapter.id,
			});
		}
		const key = Math.round(chapter.startSec * 1000);
		if (seenStarts.has(key)) {
			issues.push({
				code: "chapter_duplicate_start",
				severity: "warning",
				message: `Chapter "${chapter.title}" shares its start time with another chapter.`,
				chapterId: chapter.id,
			});
		}
		seenStarts.add(key);
	}
	if (clips.length > 0 && chapters.length === 0 && durationSec >= 120) {
		issues.push({
			code: "no_chapters",
			severity: "info",
			message: "Long video with no chapters yet.",
		});
	}

	let candidates = [] as ReturnType<typeof detectEditPlan>;
	if (clips.length > 0 && transcriptWordCount > 0) {
		try {
			candidates = detectEditPlan(document);
		} catch {
			candidates = [];
		}
	}
	const cutCandidates = candidates.filter((candidate) => candidate.suggestedAction === "cut");
	const potentialSavedSec = round(
		cutCandidates.reduce(
			(total, candidate) => total + Math.max(0, candidate.outputEndSec - candidate.outputStartSec),
			0,
		),
	);
	if (cutCandidates.length > 0) {
		issues.push({
			code: "cleanup_available",
			severity: "info",
			message: `${cutCandidates.length} clean-up cut(s) found — about ${potentialSavedSec}s could be removed.`,
		});
	}

	const voiceoverAudit = auditVoiceover(document);
	if (voiceoverAudit) {
		for (const issue of voiceoverAudit.issues) {
			issues.push({ code: issue.code, severity: issue.severity, message: issue.message });
		}
	}
	let screenReport: ScreenDiagnostics | undefined;
	if (
		document.project.presentationMode === "voiceover" ||
		(document.screenClips?.length ?? 0) > 0
	) {
		const programmeEndMs = Math.round(
			Math.max(durationSec, voiceoverAudit?.programmeEndSec ?? 0) * 1000,
		);
		screenReport = screenDiagnostics(document.screenClips ?? [], programmeEndMs);
		const screenAudit = auditScreenClips(document, programmeEndMs);
		for (const issue of screenAudit.issues) {
			issues.push({ code: issue.code, severity: issue.severity, message: issue.message });
		}
		if (Math.abs(screenReport.durationMismatchMs) > 40) {
			issues.push({
				code: "vo_screen_duration_mismatch",
				severity: "warning",
				message: `Mainline duration ${round(screenReport.mainlineDurationMs / 1000)}s and screen clips end ${round(screenReport.screenClipsEndMs / 1000)}s differ by ${round(screenReport.durationMismatchMs / 1000)}s.`,
			});
		}
	}

	// trimRanges is read here so the field stays in the public summary counts.
	void trimRanges;
	return {
		ok: !issues.some((issue) => issue.severity === "error"),
		durationSec,
		rawDurationSec,
		clipCount: clips.length,
		audioTrackCount: document.audioTracks.length,
		chapterCount: chapters.length,
		transcriptWordCount,
		cleanup: {
			candidateCount: candidates.length,
			cutCount: cutCandidates.length,
			potentialSavedSec,
		},
		issues,
		...(screenReport ? { screenDiagnostics: screenReport } : {}),
	};
}
