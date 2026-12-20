// Caption cleanup panel — shared by the Studio tools dialog and the captions
// inspector's Cleanup tab, so both entry points run the same pure transforms.

import { Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import type { CaptionTextRule } from "@/lib/ai-edition/captions/cleanup";
import { cleanupDocumentCaptions } from "@/lib/ai-edition/captions/cleanupDocument";
import { diagnoseDocumentCaptions } from "@/lib/ai-edition/captions/diagnostics";
import { createId } from "@/lib/ai-edition/document/ids";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import shellStyles from "./NewEditorShell.module.css";
import { Toggle } from "./panes/shared";
import { EditPlanPanel } from "./StudioToolPanels";
import styles from "./StudioToolsDialog.module.css";

type Translate = ReturnType<typeof useScopedT>;

export interface CleanupTabProps {
	document: AxcutDocument;
	onWrite: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	t: Translate;
}

/* ─── 2. Clean captions ────────────────────────────────────────────────── */

interface EditableRule extends CaptionTextRule {
	id: string;
}

export function CleanupTab({ document, onWrite, t }: CleanupTabProps) {
	const transcriptAssets = useMemo(() => {
		const ids: string[] = [];
		const add = (id: string) => {
			if (!ids.includes(id)) ids.push(id);
		};
		for (const transcript of document.transcripts) add(transcript.assetId);
		if (document.transcript) add(document.transcript.assetId);
		return ids.map((id) => ({
			id,
			label: document.assets.find((asset) => asset.id === id)?.label ?? id,
		}));
	}, [document]);

	const [selectedAssetId, setSelectedAssetId] = useState<string>("");
	const assetId =
		transcriptAssets.find((entry) => entry.id === selectedAssetId)?.id ??
		transcriptAssets.find((entry) => entry.id === document.project.primaryAssetId)?.id ??
		transcriptAssets[0]?.id ??
		"";

	const [stripFillers, setStripFillers] = useState(true);
	const [fixSplitWords, setFixSplitWords] = useState(true);
	const [dedupeRepeats, setDedupeRepeats] = useState(true);
	const [fixCasing, setFixCasing] = useState(true);
	const [rules, setRules] = useState<EditableRule[]>([]);
	const [busy, setBusy] = useState(false);

	const preview = useMemo(() => {
		if (!assetId) return null;
		return cleanupDocumentCaptions(document, assetId, {
			stripFillers,
			fixSplitWords,
			dedupeRepeats,
			fixCasing,
			rules: rules.map(({ find, replace, regex, caseSensitive }) => ({
				find,
				replace,
				regex,
				caseSensitive,
			})),
		});
	}, [document, assetId, stripFillers, fixSplitWords, dedupeRepeats, fixCasing, rules]);

	const diagnostics = useMemo(
		() => (assetId ? diagnoseDocumentCaptions(document, assetId) : null),
		[document, assetId],
	);
	const fillerCount = preview?.ok ? preview.fillerWordsCut : 0;
	const changeCount = preview?.ok ? preview.cleaned.changes.length : 0;
	const hasWork = fillerCount > 0 || changeCount > 0;
	const previewError = preview && !preview.ok ? preview.error : null;
	const changes = preview?.ok ? preview.cleaned.changes : [];

	const addRule = () => {
		setRules((previous) => [
			...previous,
			{ id: createId("rule"), find: "", replace: "", regex: false, caseSensitive: false },
		]);
	};
	const updateRule = (id: string, patch: Partial<EditableRule>) => {
		setRules((previous) => previous.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
	};
	const removeRule = (id: string) => {
		setRules((previous) => previous.filter((rule) => rule.id !== id));
	};

	const apply = async () => {
		if (busy || !preview?.ok || !hasWork) return;
		const nextDocument = preview.document;
		setBusy(true);
		try {
			const ok = await onWrite(() => nextDocument);
			if (ok) {
				toast.success(t("studioTools.cleanup.applied"));
				setRules([]);
			}
		} finally {
			setBusy(false);
		}
	};

	if (transcriptAssets.length === 0) {
		return (
			<>
				<p className={styles.intro}>{t("studioTools.cleanup.intro")}</p>
				<p className={styles.muted}>{t("studioTools.cleanup.noTranscript")}</p>
			</>
		);
	}

	return (
		<>
			<div className={styles.editPlanSection}>
				<span className={styles.label}>{t("studioTools.tabs.editPlan")}</span>
				<EditPlanPanel document={document} onWrite={onWrite} t={t} />
			</div>
			<div className={styles.sectionDivider} />
			<p className={styles.intro}>{t("studioTools.cleanup.intro")}</p>
			{transcriptAssets.length > 1 ? (
				<label className={styles.field}>
					<span className={styles.label}>{t("studioTools.cleanup.asset")}</span>
					<select
						className={styles.select}
						value={assetId}
						onChange={(event) => setSelectedAssetId(event.target.value)}
					>
						{transcriptAssets.map((entry) => (
							<option key={entry.id} value={entry.id}>
								{entry.label}
							</option>
						))}
					</select>
				</label>
			) : null}
			<div className={styles.checkGrid}>
				<div className={styles.checkRow}>
					<Toggle
						checked={stripFillers}
						ariaLabel={t("studioTools.cleanup.stripFillers")}
						onChange={setStripFillers}
					/>
					<span>{t("studioTools.cleanup.stripFillers")}</span>
				</div>
				<div className={styles.checkRow}>
					<Toggle
						checked={fixSplitWords}
						ariaLabel={t("studioTools.cleanup.fixSplitWords")}
						onChange={setFixSplitWords}
					/>
					<span>{t("studioTools.cleanup.fixSplitWords")}</span>
				</div>
				<div className={styles.checkRow}>
					<Toggle
						checked={dedupeRepeats}
						ariaLabel={t("studioTools.cleanup.dedupeRepeats")}
						onChange={setDedupeRepeats}
					/>
					<span>{t("studioTools.cleanup.dedupeRepeats")}</span>
				</div>
				<div className={styles.checkRow}>
					<Toggle
						checked={fixCasing}
						ariaLabel={t("studioTools.cleanup.fixCasing")}
						onChange={setFixCasing}
					/>
					<span>{t("studioTools.cleanup.fixCasing")}</span>
				</div>
			</div>
			<div className={styles.rules}>
				<span className={styles.label}>{t("studioTools.cleanup.rulesTitle")}</span>
				{rules.map((rule) => (
					<div key={rule.id} className={styles.ruleRow}>
						<input
							className={styles.input}
							type="text"
							value={rule.find}
							placeholder={t("studioTools.cleanup.ruleFind")}
							aria-label={t("studioTools.cleanup.ruleFind")}
							onChange={(event) => updateRule(rule.id, { find: event.target.value })}
						/>
						<input
							className={styles.input}
							type="text"
							value={rule.replace}
							placeholder={t("studioTools.cleanup.ruleReplace")}
							aria-label={t("studioTools.cleanup.ruleReplace")}
							onChange={(event) => updateRule(rule.id, { replace: event.target.value })}
						/>
						<span className={styles.ruleFlag}>
							<Toggle
								checked={rule.regex === true}
								ariaLabel={t("studioTools.cleanup.ruleRegex")}
								onChange={(next) => updateRule(rule.id, { regex: next })}
							/>
							{t("studioTools.cleanup.ruleRegex")}
						</span>
						<span className={styles.ruleFlag}>
							<Toggle
								checked={rule.caseSensitive === true}
								ariaLabel={t("studioTools.cleanup.ruleCase")}
								onChange={(next) => updateRule(rule.id, { caseSensitive: next })}
							/>
							{t("studioTools.cleanup.ruleCase")}
						</span>
						<button
							type="button"
							className={styles.iconBtn}
							title={t("studioTools.cleanup.removeRule")}
							aria-label={t("studioTools.cleanup.removeRule")}
							onClick={() => removeRule(rule.id)}
						>
							<X size={14} />
						</button>
					</div>
				))}
				<div>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={addRule}
					>
						<Plus size={14} />
						{t("studioTools.cleanup.addRule")}
					</button>
				</div>
			</div>
			{previewError ? (
				<p className={styles.error} role="alert">
					{previewError}
				</p>
			) : null}
			{diagnostics ? (
				<div className={styles.rules}>
					<span className={styles.label}>{t("studioTools.cleanup.diagnosticsTitle")}</span>
					{diagnostics.totalIssues === 0 ? (
						<p className={styles.muted}>{t("studioTools.cleanup.diagNone")}</p>
					) : (
						<ul className={styles.changes}>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagFillers", {
									count: diagnostics.residualFillers.length,
								})}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagSplitWords", { count: diagnostics.splitWords })}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagRepeats", {
									count: diagnostics.repeatedWords.length,
								})}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagTerms", {
									count: diagnostics.inconsistentTerms.length,
								})}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagLayout", {
									count: diagnostics.layoutWarnings.length,
								})}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagOverlap", {
									count: diagnostics.overlappingCues.length,
								})}
							</li>
							<li className={styles.changeLine}>
								{t("studioTools.cleanup.diagGlossary", {
									count: diagnostics.glossaryMatches.length,
								})}
							</li>
							{diagnostics.inconsistentTerms.slice(0, 5).map((entry) => (
								<li key={entry.term} className={styles.changeLine}>
									{t("studioTools.cleanup.diagTermItem", {
										term: entry.term,
										variants: entry.variants.join(" / "),
									})}
								</li>
							))}
							{diagnostics.layoutWarnings.slice(0, 5).map((entry, index) => (
								<li key={`${entry.startSec}-${index}`} className={styles.changeLine}>
									{entry.reason === "long"
										? t("studioTools.cleanup.diagLineLong")
										: t("studioTools.cleanup.diagLineFast")}{" "}
									· {entry.text.slice(0, 40)}
								</li>
							))}
							{diagnostics.suggestedTerms.length > 0 ? (
								<li className={styles.changeLine}>
									{t("studioTools.cleanup.diagSuggested", {
										terms: diagnostics.suggestedTerms.map((entry) => entry.term).join(", "),
									})}
								</li>
							) : null}
						</ul>
					)}
				</div>
			) : null}
			{changes.length > 0 ? (
				<>
					<span className={styles.label}>{t("studioTools.cleanup.changesTitle")}</span>
					<ul className={styles.changes}>
						{changes.slice(0, 40).map((change) => (
							<li key={change.wordId} className={styles.changeLine}>
								<span>{change.from}</span>
								<span className={styles.arrow}>→</span>
								<span>{change.to}</span>
							</li>
						))}
					</ul>
				</>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>
					{hasWork
						? t("studioTools.cleanup.summary", { fillers: fillerCount, edits: changeCount })
						: t("studioTools.cleanup.noChanges")}
				</span>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || !hasWork || previewError !== null}
					onClick={() => void apply()}
				>
					{busy ? t("studioTools.cleanup.saving") : t("studioTools.cleanup.apply")}
				</button>
			</div>
		</>
	);
}
