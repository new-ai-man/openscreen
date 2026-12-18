// One-tap edit plan (Oil Studio parity): FIND the cuts the classic clean-up pass
// would make — filler words, repeated/stuttered words and phrases, long pauses —
// as a reviewable list of candidates in SOURCE seconds, and VERIFY the user's (or
// the model's) cut/keep decisions over that list before anything is applied.
//
// The detector never writes the document. Applying a verified plan goes through
// the ordinary `addTrim` tool one cut at a time, so every cut is shaped by the
// same breath/merge rules as a manual trim and shows up as a normal timeline trim.

import { projectRawTimelineSecToPlayback, readSpeedRegions } from "../document/timeline";
import { joinSegmentText } from "../document/transcript";
import type { AxcutClip, AxcutDocument, AxcutTranscript } from "../schema";
import { trimAppliesToClip } from "../timeline/trim-mapping";
import { fillerSet, isFillerWord, normalizeWordToken } from "./lexicon";

export const EDIT_CANDIDATE_KINDS = ["filler", "repeat", "pause"] as const;
export type EditCandidateKind = (typeof EDIT_CANDIDATE_KINDS)[number];

export const EDIT_CANDIDATE_ACTIONS = ["cut", "keep", "review"] as const;
export type EditCandidateAction = (typeof EDIT_CANDIDATE_ACTIONS)[number];

export const EDIT_PLAN_STYLES = ["conservative", "standard", "compact"] as const;
export type EditPlanStyle = (typeof EDIT_PLAN_STYLES)[number];

export const DEFAULT_MIN_PAUSE_SEC = 0.8;
export const DEFAULT_KEEP_PAUSE_SEC = 0.15;
export const MIN_PAUSE_CUT_SEC = 0.15;
export const MAX_EDIT_PLAN_CANDIDATES = 200;

/** Pause thresholds per editing style, matching Oil Studio's conservative/standard/compact. */
export function editPlanStyleOptions(style: EditPlanStyle): {
	minPauseSec: number;
	keepPauseSec: number;
} {
	if (style === "conservative") return { minPauseSec: 1.4, keepPauseSec: 0.25 };
	if (style === "compact") return { minPauseSec: 0.4, keepPauseSec: 0.1 };
	return { minPauseSec: DEFAULT_MIN_PAUSE_SEC, keepPauseSec: DEFAULT_KEEP_PAUSE_SEC };
}

export interface EditPlanOptions {
	/** Restrict the scan to one asset's clips. */
	assetId?: string;
	/** Override the conservative default filler lexicon. */
	fillers?: string[];
	/** A silence at least this long (seconds) becomes a pause candidate. */
	minPauseSec?: number;
	/** Padding kept either side of a pause cut, next to the adjacent speech. */
	keepPauseSec?: number;
	/** Editing style preset; explicit `minPauseSec` / `keepPauseSec` win. */
	style?: EditPlanStyle;
	/** Kinds to detect; all three when omitted. */
	include?: EditCandidateKind[];
	maxCandidates?: number;
}

export interface EditPlanCandidate {
	id: string;
	kind: EditCandidateKind;
	assetId: string;
	clipId: string;
	/** SOURCE seconds of the asset — the coordinates `addTrim` takes. */
	sourceStartSec: number;
	sourceEndSec: number;
	/** The same span on the EXPORTED programme's clock, for showing to the user. */
	outputStartSec: number;
	outputEndSec: number;
	/** Words cut (for filler/repeat) or the pause description. */
	text: string;
	/** Word ids the cut covers, when the candidate is word-based. */
	wordIds?: string[];
	reason: string;
	/** 0–1; the clean-up pass cuts candidates at or above 0.7 by default. */
	confidence: number;
	suggestedAction: "cut" | "review";
}

export interface EditPlanDecision {
	candidateId: string;
	action: EditCandidateAction;
}

export type EditPlanIssueCode =
	| "unknown-candidate"
	| "duplicate-decision"
	| "invalid-action"
	| "uncovered"
	| "review-unresolved"
	| "empty-cut"
	| "overlapping-cut";

export interface EditPlanIssue {
	code: EditPlanIssueCode;
	candidateId?: string;
	message: string;
}

export interface EditPlanVerification {
	ok: boolean;
	issues: EditPlanIssue[];
	/** Candidates with a resolved cut/keep decision. */
	resolvedCount: number;
	/** Candidates with no decision at all. */
	uncoveredCount: number;
	cutCount: number;
	keepCount: number;
	reviewCount: number;
	/** Resolved candidates / total candidates (1 when there are none). */
	coverage: number;
}

interface SourceWord {
	id: string;
	text: string;
	token: string;
	startSec: number;
	endSec: number;
}

function roundMs(sec: number): number {
	return Math.round(sec * 1000) / 1000;
}

function transcriptForAsset(document: AxcutDocument, assetId: string): AxcutTranscript | null {
	return (
		document.transcripts.find((t) => t.assetId === assetId) ??
		(document.transcript?.assetId === assetId ? document.transcript : null)
	);
}

/**
 * Detect the edit-plan candidates for a document, ordered by their position in
 * the programme. Deterministic: the same document and options yield the same
 * ids, which is what lets `applyEditPlan` re-detect and verify against the
 * decisions of an earlier `proposeEditPlan` call.
 */
export function detectEditPlan(
	document: AxcutDocument,
	options: EditPlanOptions = {},
): EditPlanCandidate[] {
	const include = new Set<EditCandidateKind>(options.include ?? EDIT_CANDIDATE_KINDS);
	const fillers = fillerSet(options.fillers);
	const styleDefaults = editPlanStyleOptions(options.style ?? "standard");
	const minPause = Math.max(0.1, options.minPauseSec ?? styleDefaults.minPauseSec);
	const keepPause = Math.max(0, options.keepPauseSec ?? styleDefaults.keepPauseSec);
	const maxCandidates = Math.max(1, options.maxCandidates ?? MAX_EDIT_PLAN_CANDIDATES);
	const { clips, trimRanges } = document.timeline;
	const speed = readSpeedRegions(document);
	const ordered = [...clips]
		.filter((clip) => options.assetId === undefined || clip.assetId === options.assetId)
		.sort((a, b) => a.timelineStartSec - b.timelineStartSec);

	const candidates: EditPlanCandidate[] = [];
	const outputOf = (clip: AxcutClip, sourceSec: number): number => {
		const rulerSec = clip.timelineStartSec + (sourceSec - clip.sourceStartSec);
		return roundMs(projectRawTimelineSecToPlayback(clips, trimRanges, rulerSec, speed));
	};
	const makeCandidate = (
		clip: AxcutClip,
		kind: EditCandidateKind,
		id: string,
		sourceStartSec: number,
		sourceEndSec: number,
		text: string,
		reason: string,
		confidence: number,
		wordIds?: string[],
	): EditPlanCandidate => ({
		id,
		kind,
		assetId: clip.assetId,
		clipId: clip.id,
		sourceStartSec: roundMs(sourceStartSec),
		sourceEndSec: roundMs(sourceEndSec),
		outputStartSec: outputOf(clip, sourceStartSec),
		outputEndSec: outputOf(clip, sourceEndSec),
		text,
		...(wordIds ? { wordIds } : {}),
		reason,
		confidence,
		suggestedAction: confidence >= 0.7 ? "cut" : "review",
	});

	for (const clip of ordered) {
		const transcript = transcriptForAsset(document, clip.assetId);
		if (!transcript || transcript.words.length === 0) continue;
		const asset = document.assets.find((a) => a.id === clip.assetId);
		const clipEnd =
			clip.sourceEndSec ??
			asset?.durationSec ??
			transcript.words.at(-1)?.endSec ??
			clip.sourceStartSec;
		if (!(clipEnd > clip.sourceStartSec)) continue;
		const siblings = trimRanges.filter((trim) => trimAppliesToClip(trim, clip));

		// Words a cut can target: recorded (not synthesized), wholly inside this clip,
		// and not already removed by a trim on it — the same eligibility removeWords uses.
		const words: SourceWord[] = transcript.words
			.filter(
				(word) =>
					word.source !== "synth" &&
					word.endSec > word.startSec &&
					word.startSec >= clip.sourceStartSec &&
					word.endSec <= clipEnd &&
					!siblings.some((trim) => word.startSec < trim.endSec && word.endSec > trim.startSec),
			)
			.sort((a, b) => a.startSec - b.startSec)
			.map((word) => ({
				id: word.id,
				text: word.text,
				token: normalizeWordToken(word.text),
				startSec: word.startSec,
				endSec: word.endSec,
			}));
		if (words.length === 0) continue;

		const clipCandidates: EditPlanCandidate[] = [];
		const spannedWordIds = new Set<string>();
		const occupied: Array<{ startSec: number; endSec: number }> = [];

		// 1. Repeated word runs and adjacent repeated phrases — keep the last complete
		//    take and cut the earlier one(s). Scanned left to right so one stutter
		//    yields one candidate, not a pile of overlapping ones.
		if (include.has("repeat")) {
			let i = 0;
			while (i < words.length) {
				let matched = false;
				for (let length = 4; length >= 2 && !matched; length--) {
					if (i + 2 * length > words.length) continue;
					let same = true;
					for (let k = 0; k < length; k++) {
						const a = words[i + k];
						const b = words[i + length + k];
						if (!a.token || a.token !== b.token) {
							same = false;
							break;
						}
					}
					if (!same) continue;
					const cutWords = words.slice(i, i + length);
					const phrase = joinSegmentText(cutWords.map((w) => w.text));
					clipCandidates.push(
						makeCandidate(
							clip,
							"repeat",
							`repeat:${clip.assetId}:${clip.id}:${cutWords[0].id}`,
							cutWords[0].startSec,
							cutWords[cutWords.length - 1].endSec,
							phrase,
							`repeated phrase "${phrase}" — the earlier take is cut, the later one kept`,
							0.82,
							cutWords.map((w) => w.id),
						),
					);
					for (const w of cutWords) spannedWordIds.add(w.id);
					i += 2 * length;
					matched = true;
				}
				if (matched) continue;

				const token = words[i].token;
				let j = i + 1;
				while (j < words.length && token && words[j].token === token) j++;
				if (token && j - i >= 2) {
					const cutWords = words.slice(i, j - 1);
					const text = joinSegmentText(cutWords.map((w) => w.text));
					clipCandidates.push(
						makeCandidate(
							clip,
							"repeat",
							`repeat:${clip.assetId}:${clip.id}:${cutWords[0].id}`,
							cutWords[0].startSec,
							cutWords[cutWords.length - 1].endSec,
							text,
							`repeated word "${text}" ${j - i}× — the earlier repetition is cut, the last kept`,
							0.78,
							cutWords.map((w) => w.id),
						),
					);
					for (const w of cutWords) spannedWordIds.add(w.id);
					i = j;
				} else {
					i += 1;
				}
			}
		}

		// 2. Filler words (and runs of adjacent fillers), skipping anything a repeat
		//    candidate already cuts so two candidates never claim the same words.
		if (include.has("filler")) {
			let i = 0;
			while (i < words.length) {
				const first = words[i];
				if (spannedWordIds.has(first.id) || !isFillerWord(first.text, fillers)) {
					i += 1;
					continue;
				}
				let j = i + 1;
				while (
					j < words.length &&
					!spannedWordIds.has(words[j].id) &&
					isFillerWord(words[j].text, fillers) &&
					words[j].startSec - words[j - 1].endSec <= 0.25
				) {
					j += 1;
				}
				const group = words.slice(i, j);
				const text = joinSegmentText(group.map((w) => w.text));
				clipCandidates.push(
					makeCandidate(
						clip,
						"filler",
						`filler:${clip.assetId}:${clip.id}:${group[0].id}`,
						group[0].startSec,
						group[group.length - 1].endSec,
						text,
						`filler word${group.length > 1 ? "s" : ""} "${text}"`,
						0.72,
						group.map((w) => w.id),
					),
				);
				for (const w of group) spannedWordIds.add(w.id);
				i = j;
			}
		}

		for (const candidate of clipCandidates) {
			occupied.push({ startSec: candidate.sourceStartSec, endSec: candidate.sourceEndSec });
		}

		// 3. Long pauses between two kept words inside the clip, tightened to a short
		//    breath on each side of the speech that stays.
		if (include.has("pause")) {
			for (let i = 0; i + 1 < words.length; i++) {
				const prev = words[i];
				const next = words[i + 1];
				if (spannedWordIds.has(prev.id) || spannedWordIds.has(next.id)) continue;
				const gap = next.startSec - prev.endSec;
				if (gap < minPause) continue;
				const cutStart = prev.endSec + keepPause;
				const cutEnd = next.startSec - keepPause;
				const cutLen = cutEnd - cutStart;
				if (cutLen < MIN_PAUSE_CUT_SEC) continue;
				if (occupied.some((span) => cutStart < span.endSec && cutEnd > span.startSec)) continue;
				const confidence = cutLen >= 0.4 ? 0.7 : 0.55;
				const candidate = makeCandidate(
					clip,
					"pause",
					`pause:${clip.assetId}:${clip.id}:${Math.round(cutStart * 1000)}`,
					cutStart,
					cutEnd,
					`${gap.toFixed(2)}s pause`,
					`pause of ${gap.toFixed(2)}s between "${prev.text}" and "${next.text}" (keeps ${keepPause.toFixed(2)}s either side)`,
					confidence,
				);
				clipCandidates.push(candidate);
				occupied.push({ startSec: candidate.sourceStartSec, endSec: candidate.sourceEndSec });
			}
		}

		candidates.push(...clipCandidates);
	}

	candidates.sort((a, b) => a.outputStartSec - b.outputStartSec || a.id.localeCompare(b.id));
	return candidates.slice(0, maxCandidates);
}

/**
 * Check a set of decisions against the candidates they claim to answer. A plan is
 * verified only when every candidate has exactly one valid decision, no `review`
 * is left unresolved (unless `allowReview`), and no two cuts overlap on the same
 * asset. Returns every problem found rather than stopping at the first.
 */
export function verifyEditPlan(
	candidates: readonly EditPlanCandidate[],
	decisions: readonly EditPlanDecision[],
	options: { allowReview?: boolean } = {},
): EditPlanVerification {
	const issues: EditPlanIssue[] = [];
	const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
	const chosen = new Map<string, EditPlanDecision>();
	for (const decision of decisions) {
		if (!byId.has(decision.candidateId)) {
			issues.push({
				code: "unknown-candidate",
				candidateId: decision.candidateId,
				message: `Unknown candidateId "${decision.candidateId}" — it is not in the proposed plan.`,
			});
			continue;
		}
		if (chosen.has(decision.candidateId)) {
			issues.push({
				code: "duplicate-decision",
				candidateId: decision.candidateId,
				message: `Candidate "${decision.candidateId}" has more than one decision.`,
			});
			continue;
		}
		if (!(EDIT_CANDIDATE_ACTIONS as readonly string[]).includes(decision.action)) {
			issues.push({
				code: "invalid-action",
				candidateId: decision.candidateId,
				message: `Candidate "${decision.candidateId}" has invalid action "${String(decision.action)}" — use cut, keep or review.`,
			});
			continue;
		}
		chosen.set(decision.candidateId, decision);
	}

	let cutCount = 0;
	let keepCount = 0;
	let reviewCount = 0;
	const cuts: EditPlanCandidate[] = [];
	for (const candidate of candidates) {
		const decision = chosen.get(candidate.id);
		if (!decision) {
			issues.push({
				code: "uncovered",
				candidateId: candidate.id,
				message: `No decision for candidate "${candidate.id}" (${candidate.kind} at ${candidate.sourceStartSec.toFixed(2)}s: ${candidate.reason}). Decide cut or keep for every candidate.`,
			});
			continue;
		}
		if (decision.action === "review") {
			reviewCount += 1;
			if (!options.allowReview) {
				issues.push({
					code: "review-unresolved",
					candidateId: candidate.id,
					message: `Candidate "${candidate.id}" is marked review; it must be confirmed as cut or keep before the plan is applied.`,
				});
			}
			continue;
		}
		if (decision.action === "cut") {
			cutCount += 1;
			if (!(candidate.sourceEndSec > candidate.sourceStartSec)) {
				issues.push({
					code: "empty-cut",
					candidateId: candidate.id,
					message: `Candidate "${candidate.id}" has an empty cut range.`,
				});
				continue;
			}
			cuts.push(candidate);
		} else {
			keepCount += 1;
		}
	}

	const orderedCuts = [...cuts].sort(
		(a, b) =>
			a.assetId.localeCompare(b.assetId) ||
			a.clipId.localeCompare(b.clipId) ||
			a.sourceStartSec - b.sourceStartSec,
	);
	for (let i = 1; i < orderedCuts.length; i++) {
		const prev = orderedCuts[i - 1];
		const next = orderedCuts[i];
		if (
			prev.assetId === next.assetId &&
			prev.clipId === next.clipId &&
			next.sourceStartSec < prev.sourceEndSec - 0.0005
		) {
			issues.push({
				code: "overlapping-cut",
				candidateId: next.id,
				message: `Cut "${next.id}" overlaps cut "${prev.id}" (${prev.sourceStartSec.toFixed(2)}s–${prev.sourceEndSec.toFixed(2)}s vs ${next.sourceStartSec.toFixed(2)}s–${next.sourceEndSec.toFixed(2)}s). Keep one of them.`,
			});
		}
	}

	const resolvedCount = cutCount + keepCount;
	const uncoveredCount = candidates.length - chosen.size;
	return {
		ok: issues.length === 0 && uncoveredCount === 0,
		issues,
		resolvedCount,
		uncoveredCount,
		cutCount,
		keepCount,
		reviewCount,
		coverage: candidates.length === 0 ? 1 : resolvedCount / candidates.length,
	};
}
