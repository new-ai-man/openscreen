// Shared editing panels for the captions inspector. The edit plan lives here
// rather than in its own dialog tab: it is the cut side of caption cleanup, and
// shares the cleanup style preset and review flow.

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { applyEditPlanToDocument } from "@/lib/ai-edition/edit-plan/applyPlan";
import {
	detectEditPlan,
	EDIT_PLAN_STYLES,
	type EditPlanCandidate,
	type EditPlanDecision,
	type EditPlanStyle,
	editPlanStyleOptions,
} from "@/lib/ai-edition/edit-plan/index";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { formatSec } from "@/lib/ai-edition/timeline/format";
import shellStyles from "./NewEditorShell.module.css";
import styles from "./StudioToolsDialog.module.css";

type Translate = ReturnType<typeof useScopedT>;

export interface StudioToolPanelProps {
	document: AxcutDocument;
	onWrite: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	t: Translate;
}

function kindLabel(t: Translate, kind: EditPlanCandidate["kind"]): string {
	if (kind === "filler") return t("studioTools.editPlan.kindFiller");
	if (kind === "repeat") return t("studioTools.editPlan.kindRepeat");
	return t("studioTools.editPlan.kindPause");
}

/** Cut suggestions for the chosen editing style, merged into the Cleanup tab. */
export function EditPlanPanel({ document, onWrite, t }: StudioToolPanelProps) {
	const [style, setStyle] = useState<EditPlanStyle>("standard");
	const candidates = useMemo(
		() => detectEditPlan(document, { style, ...editPlanStyleOptions(style) }),
		[document, style],
	);
	const [overrides, setOverrides] = useState<Record<string, "cut" | "keep">>({});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [seenDocument, setSeenDocument] = useState(document);

	// A new document (project switch or timeline edit) invalidates the decisions.
	if (seenDocument !== document) {
		setSeenDocument(document);
		setOverrides({});
		setError(null);
	}

	const decisionFor = (candidate: EditPlanCandidate): "cut" | "keep" =>
		overrides[candidate.id] ?? (candidate.suggestedAction === "cut" ? "cut" : "keep");

	const decisions: EditPlanDecision[] = candidates.map((candidate) => ({
		candidateId: candidate.id,
		action: decisionFor(candidate),
	}));
	const cutCount = decisions.filter((decision) => decision.action === "cut").length;
	const keepCount = decisions.length - cutCount;

	const setChoice = (candidateId: string, action: "cut" | "keep") => {
		setOverrides((previous) => ({ ...previous, [candidateId]: action }));
	};

	const setPlanStyle = (next: EditPlanStyle) => {
		if (next === style) return;
		setStyle(next);
		setOverrides({});
		setError(null);
	};

	const apply = async () => {
		if (busy || cutCount === 0) return;
		const result = applyEditPlanToDocument(document, decisions, candidates);
		if (!result.ok) {
			setError(result.error);
			return;
		}
		setBusy(true);
		try {
			const ok = await onWrite(() => result.document);
			if (ok) toast.success(t("studioTools.editPlan.applied", { count: result.appliedCount }));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<p className={styles.intro}>{t("studioTools.editPlan.intro")}</p>
			<div className={styles.field}>
				<span className={styles.label}>{t("studioTools.editPlan.style")}</span>
				<div
					className={styles.styleChips}
					role="group"
					aria-label={t("studioTools.editPlan.style")}
				>
					{EDIT_PLAN_STYLES.map((option) => (
						<button
							key={option}
							type="button"
							className={`${styles.styleChip} ${style === option ? styles.styleChipActive : ""}`}
							aria-pressed={style === option}
							onClick={() => setPlanStyle(option)}
						>
							{t(`studioTools.editPlan.style_${option}`)}
						</button>
					))}
				</div>
			</div>
			{candidates.length === 0 ? (
				<p className={styles.muted}>{t("studioTools.editPlan.empty")}</p>
			) : (
				<>
					<ul className={styles.list}>
						{candidates.map((candidate) => {
							const choice = decisionFor(candidate);
							return (
								<li key={candidate.id} className={styles.item}>
									<div className={styles.rowBetween}>
										<span className={styles.meta}>
											<span
												className={`${styles.badge} ${choice === "cut" ? styles.badgeCut : ""}`}
											>
												{kindLabel(t, candidate.kind)}
											</span>
											<span>
												{formatSec(candidate.outputStartSec)} – {formatSec(candidate.outputEndSec)}
											</span>
											<span>
												{t("studioTools.editPlan.confidence", {
													percent: Math.round(candidate.confidence * 100),
												})}
											</span>
										</span>
										<div className={styles.choice} role="group">
											<button
												type="button"
												className={`${styles.choiceBtn} ${styles.choiceCut}`}
												aria-pressed={choice === "cut"}
												onClick={() => setChoice(candidate.id, "cut")}
											>
												{t("studioTools.editPlan.cut")}
											</button>
											<button
												type="button"
												className={`${styles.choiceBtn} ${styles.choiceKeep}`}
												aria-pressed={choice === "keep"}
												onClick={() => setChoice(candidate.id, "keep")}
											>
												{t("studioTools.editPlan.keep")}
											</button>
										</div>
									</div>
									{candidate.text ? <p className={styles.text}>{candidate.text}</p> : null}
								</li>
							);
						})}
					</ul>
					{error ? (
						<p className={styles.error} role="alert">
							{error}
						</p>
					) : null}
					<div className={styles.actions}>
						<span className={styles.muted}>
							{t("studioTools.editPlan.summary", { cut: cutCount, keep: keepCount })}
						</span>
						<button
							type="button"
							className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
							disabled={busy || cutCount === 0}
							onClick={() => void apply()}
						>
							{busy
								? t("studioTools.editPlan.saving")
								: t("studioTools.editPlan.apply", { count: cutCount })}
						</button>
					</div>
				</>
			)}
		</>
	);
}
