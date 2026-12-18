// Apply a user-reviewed edit plan in the desktop UI: verify every candidate has
// a cut/keep decision, then turn each cut into an ordinary timeline trim through
// `addTrimToDocument` (same breath/merge shaping as the AI `applyEditPlan` tool).

import { addTrimToDocument } from "../document/cuts";
import type { AxcutDocument } from "../schema";
import {
	detectEditPlan,
	type EditPlanCandidate,
	type EditPlanDecision,
	type EditPlanVerification,
	verifyEditPlan,
} from "./index";

export type ApplyEditPlanResult =
	| {
			ok: true;
			document: AxcutDocument;
			appliedCount: number;
			keptCount: number;
			verification: EditPlanVerification;
	  }
	| { ok: false; error: string; verification?: EditPlanVerification };

export function applyEditPlanToDocument(
	document: AxcutDocument,
	decisions: readonly EditPlanDecision[],
	candidates: readonly EditPlanCandidate[] = detectEditPlan(document),
): ApplyEditPlanResult {
	if (candidates.length === 0) {
		return { ok: false, error: "The edit plan is empty — nothing to apply." };
	}
	const verification = verifyEditPlan(candidates, decisions);
	if (!verification.ok) {
		const shown = verification.issues
			.slice(0, 5)
			.map((issue) => `- ${issue.message}`)
			.join("\n");
		const more =
			verification.issues.length > 5 ? `\n… and ${verification.issues.length - 5} more.` : "";
		return {
			ok: false,
			error: `${shown}${more}`,
			verification,
		};
	}
	const byId = new Map(decisions.map((decision) => [decision.candidateId, decision.action]));
	let current = document;
	let appliedCount = 0;
	for (const candidate of candidates) {
		if (byId.get(candidate.id) !== "cut") continue;
		const label = candidate.text ? ` "${candidate.text.slice(0, 40)}"` : "";
		const added = addTrimToDocument(current, {
			assetId: candidate.assetId,
			clipId: candidate.clipId,
			startSec: candidate.sourceStartSec,
			endSec: candidate.sourceEndSec,
			reason: `edit plan: ${candidate.kind}${label}`,
			origin: "user",
		});
		if (!added.ok) {
			return { ok: false, error: `Could not apply candidate ${candidate.id}: ${added.error}` };
		}
		current = added.document;
		appliedCount += 1;
	}
	const keptCount = candidates.filter((c) => byId.get(c.id) === "keep").length;
	return { ok: true, document: current, appliedCount, keptCount, verification };
}
