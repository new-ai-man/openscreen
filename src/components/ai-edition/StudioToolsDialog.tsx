// Studio tools dialog (Oil Studio parity): desktop entry points for the four
// capabilities that first shipped as AI tools only —
//   1. Edit plan  — detect filler/repeat/pause candidates, pick cut/keep, apply.
//   2. Clean captions — cut fillers + text clean-up (split words, repeats,
//      find/replace rules, casing) in place.
//   3. Import subtitles — read an .srt / .vtt file as an asset's transcript.
//   4. Chapters — generate/edit chapter markers on the export clock.
//
// Every write goes through the shell's `onWrite` (serialized + undoable), and the
// pure transforms live in src/lib/ai-edition so they stay testable without React.

import {
	AudioLines,
	Captions,
	Clock,
	FileUp,
	ListTree,
	Plus,
	Scissors,
	Trash2,
	X,
} from "lucide-react";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import type { CaptionTextRule } from "@/lib/ai-edition/captions/cleanup";
import { cleanupDocumentCaptions } from "@/lib/ai-edition/captions/cleanupDocument";
import { diagnoseDocumentCaptions } from "@/lib/ai-edition/captions/diagnostics";
import {
	parseSubtitleFile,
	transcriptFromSubtitleCues,
} from "@/lib/ai-edition/captions/subtitleImport";
import {
	CHAPTER_TITLE_MAX_CHARS,
	type ChapterDraft,
	chaptersForDocument,
	programmeDurationSec,
	proposeChapters,
	validateChapterDrafts,
} from "@/lib/ai-edition/chapters";
import { transcriptForAsset } from "@/lib/ai-edition/document/cuts";
import { createId } from "@/lib/ai-edition/document/ids";
import {
	projectPlaybackSecToRawTimeline,
	readSpeedRegions,
} from "@/lib/ai-edition/document/timeline";
import { withTranscript } from "@/lib/ai-edition/document/transcript";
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
import { getEditorSettings } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { applySettingsPatch } from "@/lib/ai-edition/store/settingsPatch";
import { isGeneratedAssetId } from "@/lib/ai-edition/timeline/clip-parts";
import { formatSec } from "@/lib/ai-edition/timeline/format";
import { ModalShell } from "./Modals";
import shellStyles from "./NewEditorShell.module.css";
import { Toggle } from "./RightPanes";
import styles from "./StudioToolsDialog.module.css";

export const STUDIO_TOOLS_TABS = [
	"editPlan",
	"cleanup",
	"subtitles",
	"chapters",
	"narration",
] as const;
export type StudioToolsTab = (typeof STUDIO_TOOLS_TABS)[number];

type Translate = ReturnType<typeof useScopedT>;

export interface StudioToolsDialogProps {
	open: boolean;
	initialTab?: StudioToolsTab;
	onClose: () => void;
	document: AxcutDocument | null;
	/** Persist a document change through the shell's serialized write queue. */
	onWrite: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	/** Jump the playhead to RAW timeline seconds (chapters live on the export clock). */
	onSeek?: (rawSec: number) => void;
}

const TAB_ICONS: Record<StudioToolsTab, React.ReactNode> = {
	narration: <AudioLines size={14} />,
	editPlan: <Scissors size={13} />,
	cleanup: <Captions size={13} />,
	subtitles: <FileUp size={13} />,
	chapters: <ListTree size={13} />,
};

export function StudioToolsDialog({
	open,
	initialTab = "editPlan",
	onClose,
	document,
	onWrite,
	onSeek,
}: StudioToolsDialogProps) {
	const t = useScopedT("editor");
	const tc = useScopedT("common");
	const [tab, setTab] = useState<StudioToolsTab>(initialTab);
	useEffect(() => {
		if (open) setTab(initialTab);
	}, [open, initialTab]);

	return (
		<ModalShell
			open={open}
			onClose={onClose}
			title={t("studioTools.title")}
			subtitle={t("studioTools.subtitle")}
			wide
			footer={
				<div className={styles.foot}>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={onClose}
					>
						{tc("actions.close")}
					</button>
				</div>
			}
		>
			<div className={styles.root}>
				<div className={styles.tabs} role="tablist" aria-label={t("studioTools.tabsLabel")}>
					{STUDIO_TOOLS_TABS.map((id) => (
						<button
							key={id}
							type="button"
							role="tab"
							id={`studio-tools-tab-${id}`}
							aria-selected={tab === id}
							aria-controls={`studio-tools-panel-${id}`}
							className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
							onClick={() => setTab(id)}
						>
							{TAB_ICONS[id]}
							{t(`studioTools.tabs.${id}`)}
						</button>
					))}
				</div>
				<div
					role="tabpanel"
					id={`studio-tools-panel-${tab}`}
					aria-labelledby={`studio-tools-tab-${tab}`}
					className={styles.panel}
				>
					{document ? (
						tab === "editPlan" ? (
							<EditPlanTab document={document} onWrite={onWrite} t={t} />
						) : tab === "cleanup" ? (
							<CleanupTab document={document} onWrite={onWrite} t={t} />
						) : tab === "subtitles" ? (
							<SubtitlesTab document={document} onWrite={onWrite} t={t} />
						) : tab === "chapters" ? (
							<ChaptersTab
								document={document}
								onWrite={onWrite}
								onSeek={onSeek}
								onClose={onClose}
								t={t}
							/>
						) : (
							<NarrationTab document={document} t={t} />
						)
					) : (
						<p className={styles.muted}>{t("studioTools.noDocument")}</p>
					)}
				</div>
			</div>
		</ModalShell>
	);
}

interface TabProps {
	document: AxcutDocument;
	onWrite: StudioToolsDialogProps["onWrite"];
	t: Translate;
}

/* ─── 1. Edit plan ─────────────────────────────────────────────────────── */

function kindLabel(t: Translate, kind: EditPlanCandidate["kind"]): string {
	if (kind === "filler") return t("studioTools.editPlan.kindFiller");
	if (kind === "repeat") return t("studioTools.editPlan.kindRepeat");
	return t("studioTools.editPlan.kindPause");
}

function EditPlanTab({ document, onWrite, t }: TabProps) {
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

	if (candidates.length === 0) {
		return (
			<>
				<p className={styles.intro}>{t("studioTools.editPlan.intro")}</p>
				<p className={styles.muted}>{t("studioTools.editPlan.empty")}</p>
			</>
		);
	}

	return (
		<>
			<p className={styles.intro}>{t("studioTools.editPlan.intro")}</p>
			<label className={styles.field}>
				<span className={styles.label}>{t("studioTools.editPlan.style")}</span>
				<select
					className={styles.select}
					value={style}
					aria-label={t("studioTools.editPlan.style")}
					onChange={(event) => setStyle(event.target.value as EditPlanStyle)}
				>
					{EDIT_PLAN_STYLES.map((option) => (
						<option key={option} value={option}>
							{t(`studioTools.editPlan.style_${option}`)}
						</option>
					))}
				</select>
			</label>
			<ul className={styles.list}>
				{candidates.map((candidate) => {
					const choice = decisionFor(candidate);
					return (
						<li key={candidate.id} className={styles.item}>
							<div className={styles.rowBetween}>
								<span className={styles.meta}>
									<span className={`${styles.badge} ${choice === "cut" ? styles.badgeCut : ""}`}>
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
	);
}

/* ─── 2. Clean captions ────────────────────────────────────────────────── */

interface EditableRule extends CaptionTextRule {
	id: string;
}

function CleanupTab({ document, onWrite, t }: TabProps) {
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

/* ─── 3. Import subtitles ──────────────────────────────────────────────── */

function SubtitlesTab({ document, onWrite, t }: TabProps) {
	const targets = useMemo(
		() => document.assets.filter((asset) => !isGeneratedAssetId(asset.id)),
		[document.assets],
	);
	const [selectedAssetId, setSelectedAssetId] = useState<string>("");
	const assetId =
		targets.find((asset) => asset.id === selectedAssetId)?.id ??
		targets.find((asset) => asset.id === document.project.primaryAssetId)?.id ??
		targets[0]?.id ??
		"";

	const [fileName, setFileName] = useState("");
	const [parsed, setParsed] = useState<ReturnType<typeof parseSubtitleFile> | null>(null);
	const [parseError, setParseError] = useState<string | null>(null);
	const [success, setSuccess] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const existing = assetId ? transcriptForAsset(document, assetId) : null;

	// A new target or file makes the previous outcome stale.
	const resetOutcome = () => {
		setParseError(null);
		setSuccess(null);
	};

	const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
		const input = event.currentTarget;
		const file = input.files?.[0];
		input.value = "";
		if (!file) return;
		setFileName(file.name);
		setParsed(null);
		setParseError(null);
		setSuccess(null);
		try {
			const text = await file.text();
			setParsed(parseSubtitleFile(text));
		} catch (error) {
			setParseError(
				t("studioTools.subtitles.parseError", {
					error: error instanceof Error ? error.message : String(error),
				}),
			);
		}
	};

	const importFile = async () => {
		if (busy || !parsed || parsed.cues.length === 0 || !assetId) return;
		const transcript = transcriptFromSubtitleCues(
			assetId,
			parsed.cues,
			existing?.language ?? "und",
		);
		const next = withTranscript(document, transcript);
		const count = parsed.cues.length;
		setBusy(true);
		try {
			const ok = await onWrite(() => next);
			if (ok) {
				setSuccess(t("studioTools.subtitles.imported", { cues: count }));
				setParsed(null);
				setFileName("");
				toast.success(t("studioTools.subtitles.imported", { cues: count }));
			}
		} finally {
			setBusy(false);
		}
	};

	if (targets.length === 0) {
		return (
			<>
				<p className={styles.intro}>{t("studioTools.subtitles.intro")}</p>
				<p className={styles.muted}>{t("studioTools.subtitles.noAssets")}</p>
			</>
		);
	}

	return (
		<>
			<p className={styles.intro}>{t("studioTools.subtitles.intro")}</p>
			<label className={styles.field}>
				<span className={styles.label}>{t("studioTools.subtitles.asset")}</span>
				<select
					className={styles.select}
					value={assetId}
					onChange={(event) => {
						setSelectedAssetId(event.target.value);
						resetOutcome();
					}}
				>
					{targets.map((asset) => (
						<option key={asset.id} value={asset.id}>
							{asset.label}
						</option>
					))}
				</select>
			</label>
			{existing ? (
				<p className={styles.muted}>
					{t("studioTools.subtitles.replaceWarning", {
						segments: existing.segments.length,
						words: existing.words.length,
					})}
				</p>
			) : null}
			<div className={styles.actionGroup}>
				<label className={`${shellStyles.btn} ${shellStyles.btnSecondary} ${styles.fileLabel}`}>
					<FileUp size={14} />
					{t("studioTools.subtitles.chooseFile")}
					<input
						type="file"
						className={styles.fileInput}
						accept=".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip"
						aria-label={t("studioTools.subtitles.chooseFile")}
						onChange={(event) => void onFileChange(event)}
					/>
				</label>
				<span className={styles.fileMeta}>
					{fileName || t("studioTools.subtitles.fileHint")}
					{parsed ? (
						<span>
							{t("studioTools.subtitles.parsed", {
								format: parsed.format.toUpperCase(),
								cues: parsed.cues.length,
								first: formatSec(parsed.cues[0]?.startSec ?? 0),
								last: formatSec(parsed.cues[parsed.cues.length - 1]?.endSec ?? 0),
							})}
						</span>
					) : null}
				</span>
			</div>
			{parseError ? (
				<p className={styles.error} role="alert">
					{parseError}
				</p>
			) : null}
			{parsed && parsed.warnings.length > 0 ? (
				<>
					<span className={styles.label}>{t("studioTools.subtitles.warnings")}</span>
					<ul className={styles.warnList}>
						{parsed.warnings.map((warning, index) => (
							<li key={`${index}-${warning}`}>{warning}</li>
						))}
					</ul>
				</>
			) : null}
			{parsed && parsed.cues.length > 0 ? (
				<>
					<span className={styles.label}>{t("studioTools.subtitles.previewTitle")}</span>
					<ul className={styles.changes}>
						{parsed.cues.slice(0, 20).map((cue, index) => (
							<li key={`${index}-${cue.startSec}`} className={styles.cueRow}>
								<span className={styles.cueTime}>
									{formatSec(cue.startSec)} – {formatSec(cue.endSec)}
								</span>
								<span className={styles.changeLine}>{cue.text.replace(/\s+/gu, " ")}</span>
							</li>
						))}
					</ul>
				</>
			) : null}
			{success ? (
				<p className={styles.success} role="status">
					{success}
				</p>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>{t("studioTools.subtitles.fileHint")}</span>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || !parsed || parsed.cues.length === 0}
					onClick={() => void importFile()}
				>
					{busy ? t("studioTools.subtitles.importing") : t("studioTools.subtitles.import")}
				</button>
			</div>
		</>
	);
}

/* ─── 4. Chapters ──────────────────────────────────────────────────────── */

function ChaptersTab({
	document,
	onWrite,
	onSeek,
	onClose,
	t,
}: TabProps & { onSeek?: (rawSec: number) => void; onClose: () => void }) {
	const duration = programmeDurationSec(document);
	const stored = useMemo(() => chaptersForDocument(document), [document]);
	const [draft, setDraft] = useState<ChapterDraft[]>(() =>
		stored.map(({ title, startSec }) => ({ title, startSec })),
	);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const busyRef = useRef(false);
	const settings = getEditorSettings(document);
	const progressPosition = settings.chapterProgressPosition;
	const setProgressPosition = async (next: "off" | "top" | "bottom") => {
		if (busyRef.current || next === progressPosition) return;
		busyRef.current = true;
		setBusy(true);
		try {
			const nextDoc = applySettingsPatch(document, { chapterProgressPosition: next });
			await onWrite(() => nextDoc);
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	useEffect(() => {
		setDraft(stored.map(({ title, startSec }) => ({ title, startSec })));
		setError(null);
		setNotice(null);
	}, [stored]);

	const addChapter = () => {
		setDraft((previous) => {
			const last = previous.at(-1);
			const nextStart = last ? Math.round(Math.min(duration, last.startSec + 30) * 10) / 10 : 0;
			return [...previous, { title: "", startSec: nextStart }];
		});
		setNotice(null);
		setError(null);
	};

	const updateChapter = (index: number, patch: Partial<ChapterDraft>) => {
		setDraft((previous) =>
			previous.map((chapter, i) => (i === index ? { ...chapter, ...patch } : chapter)),
		);
	};

	const removeChapter = (index: number) => {
		setDraft((previous) => previous.filter((_, i) => i !== index));
	};

	const generate = () => {
		const proposals = proposeChapters(document);
		if (proposals.length === 0) {
			setNotice(t("studioTools.chapters.tooShort", { duration: formatSec(duration) }));
			return;
		}
		setDraft(proposals.map(({ title, startSec }) => ({ title, startSec })));
		setNotice(null);
		setError(null);
	};

	const save = async () => {
		if (busyRef.current) return;
		if (draft.length === 0) {
			setError(t("studioTools.chapters.emptySave"));
			return;
		}
		const validation = validateChapterDrafts(draft, duration);
		if (!validation.ok) {
			setError(validation.error);
			return;
		}
		const { chapters: _previous, ...rest } = document;
		const next: AxcutDocument = { ...rest, chapters: validation.chapters };
		busyRef.current = true;
		setBusy(true);
		setError(null);
		try {
			const ok = await onWrite(() => next);
			if (ok) toast.success(t("studioTools.chapters.saved"));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const clear = async () => {
		if (busyRef.current) return;
		if (stored.length === 0 && draft.length === 0) return;
		const { chapters: _previous, ...rest } = document;
		busyRef.current = true;
		setBusy(true);
		setError(null);
		try {
			const ok = await onWrite(() => rest);
			if (ok) {
				setDraft([]);
				toast.success(t("studioTools.chapters.cleared"));
			}
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const seekTo = (startSec: number) => {
		if (!onSeek) return;
		const rawSec = projectPlaybackSecToRawTimeline(
			document.timeline.clips,
			document.timeline.trimRanges,
			startSec,
			readSpeedRegions(document),
		);
		onSeek(rawSec);
		onClose();
	};

	return (
		<>
			<p className={styles.intro}>{t("studioTools.chapters.intro")}</p>
			<p className={styles.muted}>
				{t("studioTools.chapters.duration", { duration: formatSec(duration) })}
			</p>
			{draft.length === 0 ? (
				<p className={styles.muted}>{t("studioTools.chapters.empty")}</p>
			) : null}
			{draft.length > 0 ? (
				<ol className={styles.chapterList}>
					{draft.map((chapter, index) => (
						<li key={index} className={styles.chapterRow}>
							<span className={styles.chapterIndex}>{index + 1}</span>
							<input
								className={styles.input}
								type="text"
								maxLength={CHAPTER_TITLE_MAX_CHARS}
								value={chapter.title}
								placeholder={t("studioTools.chapters.titlePlaceholder")}
								aria-label={`${t("studioTools.chapters.titlePlaceholder")} ${index + 1}`}
								onChange={(event) => updateChapter(index, { title: event.target.value })}
							/>
							<input
								className={`${styles.input} ${styles.numInput}`}
								type="number"
								min={0}
								step={0.1}
								value={Number.isFinite(chapter.startSec) ? chapter.startSec : 0}
								aria-label={`${t("studioTools.chapters.start")} ${index + 1}`}
								onChange={(event) => {
									const next = event.target.valueAsNumber;
									updateChapter(index, { startSec: Number.isFinite(next) ? next : 0 });
								}}
							/>
							<button
								type="button"
								className={styles.iconBtn}
								title={t("studioTools.chapters.seek")}
								aria-label={`${t("studioTools.chapters.seek")} ${index + 1}`}
								disabled={!onSeek}
								onClick={() => seekTo(chapter.startSec)}
							>
								<Clock size={14} />
							</button>
							<button
								type="button"
								className={styles.iconBtn}
								title={t("studioTools.chapters.remove")}
								aria-label={`${t("studioTools.chapters.remove")} ${index + 1}`}
								onClick={() => removeChapter(index)}
							>
								<Trash2 size={14} />
							</button>
						</li>
					))}
				</ol>
			) : null}
			{error ? (
				<p className={styles.error} role="alert">
					{error}
				</p>
			) : null}
			{notice ? (
				<p className={styles.muted} role="status">
					{notice}
				</p>
			) : null}
			<div className={styles.chapterProgressRow}>
				<label className={styles.muted} htmlFor="chapter-progress-position">
					{t("studioTools.chapters.progressBar")}
				</label>
				<select
					id="chapter-progress-position"
					className={styles.input}
					value={progressPosition}
					disabled={busy}
					onChange={(event) =>
						void setProgressPosition(event.target.value as "off" | "top" | "bottom")
					}
				>
					<option value="off">{t("studioTools.chapters.progressOff")}</option>
					<option value="top">{t("studioTools.chapters.progressTop")}</option>
					<option value="bottom">{t("studioTools.chapters.progressBottom")}</option>
				</select>
			</div>
			<div className={styles.actions}>
				<div className={styles.actionGroup}>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={generate}
					>
						{t("studioTools.chapters.auto")}
					</button>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						onClick={addChapter}
					>
						<Plus size={14} />
						{t("studioTools.chapters.add")}
					</button>
					<button
						type="button"
						className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
						disabled={busy || (stored.length === 0 && draft.length === 0)}
						onClick={() => void clear()}
					>
						{t("studioTools.chapters.clear")}
					</button>
				</div>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || draft.length === 0}
					onClick={() => void save()}
				>
					{busy ? t("studioTools.chapters.saving") : t("studioTools.chapters.save")}
				</button>
			</div>
		</>
	);
}

/* ─── 5. Narration (TTS) ───────────────────────────────────────────────── */

function transcriptScriptFor(document: AxcutDocument): string {
	const transcript =
		document.transcripts.find((entry) => entry.assetId === document.project.primaryAssetId) ??
		document.transcript ??
		document.transcripts[0];
	if (!transcript) return "";
	return transcript.segments
		.map((segment) => segment.text.trim())
		.filter(Boolean)
		.join("\n");
}

function NarrationTab({ document, t }: { document: AxcutDocument; t: Translate }) {
	const transcriptScript = useMemo(() => transcriptScriptFor(document), [document]);
	const [text, setText] = useState(transcriptScript);
	const [voice, setVoice] = useState("");
	const [rate, setRate] = useState(190);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notice, setNotice] = useState<string | null>(null);

	const generate = async () => {
		if (busy) return;
		if (!text.trim()) {
			setError(t("studioTools.narration.empty"));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice(null);
		try {
			const result = await window.electronAPI?.generateNarration?.({
				text,
				voice: voice.trim() || undefined,
				rate: Number.isFinite(rate) && rate > 0 ? rate : undefined,
			});
			if (!result?.success || !result.path) {
				setError(result?.error || t("studioTools.narration.failed"));
				return;
			}
			const store = useProjectStore.getState();
			const asset = await store.addAudioAsset(result.path, t("studioTools.narration.trackLabel"));
			if (!asset) {
				setError(t("studioTools.narration.failed"));
				return;
			}
			const trackId = await store.addAudioTrack(asset.id, 0, {
				kind: "voiceover",
				spanSec: asset.durationSec,
			});
			if (!trackId) {
				setError(t("studioTools.narration.failed"));
				return;
			}
			setNotice(t("studioTools.narration.added"));
			toast.success(t("studioTools.narration.added"));
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<p className={styles.intro}>{t("studioTools.narration.intro")}</p>
			<label className={styles.field}>
				<span className={styles.label}>{t("studioTools.narration.scriptLabel")}</span>
				<textarea
					className={styles.input}
					rows={8}
					value={text}
					aria-label={t("studioTools.narration.scriptLabel")}
					onChange={(event) => setText(event.target.value)}
				/>
			</label>
			<div className={styles.actionGroup}>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnSecondary}`}
					disabled={!transcriptScript || busy}
					onClick={() => setText(transcriptScript)}
				>
					<FileUp size={14} />
					{t("studioTools.narration.fillScript")}
				</button>
			</div>
			<div className={styles.actionGroup}>
				<label className={styles.field}>
					<span className={styles.label}>{t("studioTools.narration.voice")}</span>
					<input
						className={styles.input}
						type="text"
						value={voice}
						placeholder={t("studioTools.narration.voicePlaceholder")}
						aria-label={t("studioTools.narration.voice")}
						onChange={(event) => setVoice(event.target.value)}
					/>
				</label>
				<label className={styles.field}>
					<span className={styles.label}>{t("studioTools.narration.rate")}</span>
					<input
						className={styles.input}
						type="number"
						min={80}
						max={400}
						step={10}
						value={rate}
						aria-label={t("studioTools.narration.rate")}
						onChange={(event) => {
							const next = event.target.valueAsNumber;
							setRate(Number.isFinite(next) ? next : 190);
						}}
					/>
				</label>
			</div>
			{error ? (
				<p className={styles.error} role="alert">
					{error}
				</p>
			) : null}
			{notice ? (
				<p className={styles.muted} role="status">
					{notice}
				</p>
			) : null}
			<div className={styles.actions}>
				<span className={styles.muted}>{t("studioTools.narration.hint")}</span>
				<button
					type="button"
					className={`${shellStyles.btn} ${shellStyles.btnPrimary}`}
					disabled={busy || !text.trim()}
					onClick={() => void generate()}
				>
					{busy ? t("studioTools.narration.generating") : t("studioTools.narration.generate")}
				</button>
			</div>
		</>
	);
}
