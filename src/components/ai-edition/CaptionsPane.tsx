// The Captions facet of the floating inspector.
//
// Captions have nothing to do with annotations any more: there is no "generate"
// step that stamps text onto the timeline, because the caption layer IS the
// transcript, read through this panel's settings. So every control here changes
// how the transcript is *shown* — never what it says.
//
// The one exception is the translation row, and even that is additive: a
// translation is stored beside the transcript, keyed by segment id, and picking
// "Original" goes straight back to the SSOT text.

import {
	Captions as CaptionsIcon,
	Languages,
	ListTree,
	Loader2,
	Pencil,
	RotateCcw,
	Scissors,
	Search,
	Trash2,
	X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import type {
	CaptionAnchorH,
	CaptionAnchorV,
	CaptionPlate,
	CaptionStyleId,
} from "@/lib/ai-edition/captions";
import {
	CAPTION_FONT_SIZE_MAX,
	CAPTION_FONT_SIZE_MIN,
	CAPTION_INSET_X_MAX,
	CAPTION_INSET_Y_MAX,
	CAPTION_PLATE_OPACITY_MAX,
	CAPTION_PLATE_OPACITY_MIN,
	CAPTION_STYLES,
	captionCueAt,
	captionPlateOf,
	captionPlatePatch,
	captionStyleOf,
	DEFAULT_CAPTION_SETTINGS,
	deriveCaptionCues,
	untranslatedUnits,
} from "@/lib/ai-edition/captions";
import { replaceCaptionCueText } from "@/lib/ai-edition/captions/cueText";
import {
	buildCaptionTranscriptIndex,
	type CaptionTranscriptWord,
} from "@/lib/ai-edition/captions/transcriptItems";
import {
	CAPTION_WORDS_PER_LINE_MAX,
	CAPTION_WORDS_PER_LINE_MIN,
} from "@/lib/ai-edition/captions/wordsPerLine";
import { addTrimToDocument, cutWordIdsInDocument } from "@/lib/ai-edition/document/cuts";
import { setDocumentWordText } from "@/lib/ai-edition/document/transcript";
import type { EditPlanCandidate } from "@/lib/ai-edition/edit-plan";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import {
	useAssetTranscriptions,
	useTimelineTranscriptGate,
} from "@/lib/ai-edition/store/transcriptionStore";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
import { dropTrimPillsByIds } from "@/lib/ai-edition/timeline/trim-mapping";
import { firstTimelineBusyView } from "@/lib/ai-edition/transcription/status";
import { TEXT_FONT_FAMILIES } from "@/lib/textFonts";
import { nativeBridgeClient } from "@/native";
import paneStyles from "./CaptionsPane.module.css";
import styles from "./NewEditorShell.module.css";
import { ChoiceRow, SliderCell, Toggle } from "./RightPanes";
import { TextColorField } from "./TextColorField";
import { useTranscriptionLabel } from "./TranscriptionStatus";
import { transcriptionBusyLabel } from "./transcriptionBusyLabel";

/** Offered as translation targets. Codes double as the storage key. */
const TRANSLATION_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
	{ code: "en", label: "English" },
	{ code: "fr", label: "Français" },
	{ code: "es", label: "Español" },
	{ code: "de", label: "Deutsch" },
	{ code: "it", label: "Italiano" },
	{ code: "pt", label: "Português" },
	{ code: "nl", label: "Nederlands" },
	{ code: "pl", label: "Polski" },
	{ code: "tr", label: "Türkçe" },
	{ code: "ru", label: "Русский" },
	{ code: "ar", label: "العربية" },
	{ code: "hi", label: "हिन्दी" },
	{ code: "ja", label: "日本語" },
	{ code: "ko", label: "한국어" },
	{ code: "zh", label: "中文" },
];

const CAPTION_ANCHORS = (["top", "bottom"] as const).flatMap((v) =>
	(["left", "center", "right"] as const).map((h) => [v, h] as const),
);

const CAPTION_ANCHOR_KEYS: Record<string, string> = {
	"top-left": "layout.anchors.topLeft",
	"top-center": "layout.anchors.top",
	"top-right": "layout.anchors.topRight",
	"bottom-left": "layout.anchors.bottomLeft",
	"bottom-center": "layout.anchors.bottom",
	"bottom-right": "layout.anchors.bottomRight",
};

/** The frame with a caption line where this anchor puts it (same viewBox as the camera icons). */
function captionAnchorIcon(v: CaptionAnchorV, h: CaptionAnchorH) {
	const fx = h === "left" ? 0 : h === "center" ? 0.5 : 1;
	return (
		<svg
			viewBox="0 0 32 22"
			width={32}
			height={22}
			fill="none"
			stroke="currentColor"
			strokeWidth="1.75"
			aria-hidden="true"
		>
			<rect x="1.5" y="1.5" width="29" height="19" rx="3" />
			<rect
				x={5 + fx * 10}
				y={v === "top" ? 5 : 14}
				width="12"
				height="3"
				rx="1.5"
				fill="currentColor"
				stroke="none"
			/>
		</svg>
	);
}

export function CaptionsPane({
	onClose,
	onSeek,
	onWriteDocument,
	embedded = false,
	view,
}: {
	onClose?: () => void;
	onSeek?: (timeSec: number) => void;
	/** Serialized document write owned by the editor shell; standalone mounts fall
	 *  back to the store's `saveDocument`. */
	onWriteDocument?: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	/** Rendered inside the shared transcript inspector: the shell owns the header,
	 *  the close button and the view tabs. */
	embedded?: boolean;
	/** Which of the two caption views to show when embedded; standalone ignores it
	 *  and keeps its own internal tab state. */
	view?: "list" | "style";
} = {}) {
	const t = useScopedT("settings");
	const te = useScopedT("editor");
	const tc = useScopedT("common");
	const {
		settings,
		translations,
		hasDocument,
		hasTranscript,
		set,
		setLive,
		commit,
		saveTranslation,
		deleteTranslation,
	} = useCaptions();
	const document = useProjectStore((s) => s.document);
	const saveDocument = useProjectStore((s) => s.saveDocument);
	// Captions are a view of the transcript, and the transcript arrives on its
	// own (transcriptionStore's background pass). The pane reads that state
	// straight from the store rather than being handed a busy flag: it is the
	// same answer everywhere, and this pane only ever reports on the pass —
	// starting one is the transcript tab's job.
	//
	// Resolved over the timeline's assets, not the primary one: `hasTranscript`
	// below is already timeline-scoped (useCaptions), and mixing the two scopes
	// is what let a silent primary asset dead-end this button for a project whose
	// actual footage had speech.
	const gate = useTimelineTranscriptGate();
	const transcriptions = useAssetTranscriptions();
	const transcriptionLabel = useTranscriptionLabel();
	const isTranscribing = gate.state === "pending";
	// Timeline-scoped on purpose: the gate below answers for the timeline's
	// assets, so the label must too — an off-timeline job must not relabel an
	// enabled button.
	const busyLabel = transcriptionBusyLabel(
		firstTimelineBusyView(document, transcriptions) ??
			(isTranscribing ? { assetId: "", status: "running", phase: "loading-model" } : undefined),
		transcriptionLabel,
	);
	const silentMedia = gate.state === "blocked" && gate.reason === "no-audio";
	const engineError = gate.state === "blocked" && gate.reason === "failed" ? gate.message : null;

	const [target, setTarget] = useState<string>(TRANSLATION_LANGUAGES[1].code);
	const [translating, setTranslating] = useState(false);
	const [translateError, setTranslateError] = useState<string | null>(null);
	const [tab, setTab] = useState<"list" | "style">("list");
	const [query, setQuery] = useState("");
	const [expandedCueId, setExpandedCueId] = useState<string | null>(null);
	const [editingWordKey, setEditingWordKey] = useState<string | null>(null);
	const [editingText, setEditingText] = useState("");
	const [editingCueId, setEditingCueId] = useState<string | null>(null);
	const [editingCueText, setEditingCueText] = useState("");
	const [busyKey, setBusyKey] = useState<string | null>(null);
	// The suggestion that produced the most recent trim, kept so the list can offer
	// an in-place undo for it. It is only shown while that trim still exists, so a
	// document undo (Ctrl+Z) hides it too.
	const [lastCleanupCut, setLastCleanupCut] = useState<{
		trimId: string;
		candidate: EditPlanCandidate;
	} | null>(null);
	const currentTimeSec = useProjectStore((s) => s.currentTimeSec);

	// The list is the transcript's captions as they play, so it must show the lines even
	// while the caption layer itself is toggled off — otherwise hiding subtitles would
	// also empty the manager. Derive with `enabled` forced on and leave the preview /
	// export path (which still honours `settings.enabled`) untouched.
	const listCues = useMemo(
		() => deriveCaptionCues(document, { ...settings, enabled: true }, translations),
		[document, settings, translations],
	);
	const activeCueId = useMemo(
		() => captionCueAt(listCues, Math.round(currentTimeSec * 1000))?.id ?? null,
		[listCues, currentTimeSec],
	);
	const normalizedQuery = query.trim().toLowerCase();
	const visibleCues = normalizedQuery
		? listCues.filter((cue) => cue.text.toLowerCase().includes(normalizedQuery))
		: listCues;
	const seekToCue = (startMs: number) => {
		const timeSec = startMs / 1000;
		if (onSeek) onSeek(timeSec);
		else useProjectStore.getState().setCurrentTime(timeSec);
	};

	const transcriptIndex = useMemo(
		() => buildCaptionTranscriptIndex(document, settings, listCues),
		[document, settings, listCues],
	);

	const applyWrite = async (key: string, mutate: (doc: AxcutDocument) => AxcutDocument) => {
		if (busyKey) return false;
		setBusyKey(key);
		try {
			if (onWriteDocument) return await onWriteDocument(mutate);
			const doc = useProjectStore.getState().document ?? document;
			if (!doc) return false;
			return await saveDocument(mutate(doc), { history: true });
		} catch (error) {
			toast.error(te("errors.studioToolsFailed"), {
				description: error instanceof Error ? error.message : String(error),
			});
			return false;
		} finally {
			setBusyKey(null);
		}
	};

	const cutSuggestion = async (candidate: EditPlanCandidate) => {
		const capturedTrimIds: string[] = [];
		const ok = await applyWrite(candidate.id, (doc) => {
			const result = addTrimToDocument(doc, {
				assetId: candidate.assetId,
				clipId: candidate.clipId,
				startSec: candidate.sourceStartSec,
				endSec: candidate.sourceEndSec,
				reason: `edit plan: ${candidate.kind} "${candidate.text.slice(0, 40)}"`,
				origin: "user",
			});
			if (!result.ok) throw new Error(result.error);
			capturedTrimIds.push(result.trim.id);
			return result.document;
		});
		const trimId = capturedTrimIds[0];
		if (ok && trimId) setLastCleanupCut({ trimId, candidate });
	};

	const undoCleanupCut = async (trimId: string) => {
		const ok = await applyWrite(`undo-${trimId}`, (doc) => ({
			...doc,
			timeline: {
				...doc.timeline,
				trimRanges: dropTrimPillsByIds(doc.timeline.trimRanges, doc.timeline.clips, [trimId]),
			},
		}));
		if (ok) setLastCleanupCut((current) => (current?.trimId === trimId ? null : current));
	};

	const cutWord = (word: { assetId: string; wordId: string; key: string }) => {
		void applyWrite(word.key, (doc) => {
			const result = cutWordIdsInDocument(doc, word.assetId, [word.wordId], "removed words");
			if (!result.ok) throw new Error(result.error);
			return result.document;
		});
	};

	const restoreWord = (word: { key: string; trimIds: string[] }) => {
		void applyWrite(word.key, (doc) => ({
			...doc,
			timeline: {
				...doc.timeline,
				trimRanges: dropTrimPillsByIds(doc.timeline.trimRanges, doc.timeline.clips, word.trimIds),
			},
		}));
	};

	const beginEditWord = (word: { key: string; text: string }) => {
		setEditingWordKey(word.key);
		setEditingText(word.text);
	};

	const commitEditWord = (word: { key: string; assetId: string; wordId: string; text: string }) => {
		if (editingWordKey !== word.key) return;
		const next = editingText.trim();
		setEditingWordKey(null);
		if (!next || next === word.text) return;
		void applyWrite(word.key, (doc) => setDocumentWordText(doc, word.assetId, word.wordId, next));
	};

	const beginEditCue = (cue: { id: string; text: string }) => {
		setEditingCueId(cue.id);
		setEditingCueText(cue.text);
	};

	const commitEditCue = (cue: { id: string; text: string }) => {
		if (editingCueId !== cue.id) return;
		const next = editingCueText.trim();
		setEditingCueId(null);
		if (!next || next === cue.text.trim()) return;
		void applyWrite(`cue:${cue.id}`, (doc) =>
			replaceCaptionCueText(doc, settings, listCues, cue.id, next),
		);
	};

	const suggestionLabel = (candidate: EditPlanCandidate) => {
		if (candidate.kind === "filler") return te("studioTools.editPlan.kindFiller");
		if (candidate.kind === "repeat") return te("studioTools.editPlan.kindRepeat");
		return te("studioTools.editPlan.kindPause");
	};

	// Documents made by the old "generate captions" flow carry caption text as
	// real annotations. They'd now render *on top of* the derived layer, so the
	// pane offers to clear them — explicitly, since they are the user's data.
	const legacyCaptionAnnotations = useMemo(
		() => (document?.annotations ?? []).filter((a) => a.annotationSource === "auto-caption"),
		[document],
	);

	const disabled = !hasDocument;
	const plate = captionPlateOf(settings);
	const languageOptions = useMemo(() => Object.values(translations), [translations]);

	const handleTranslate = async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		const label = TRANSLATION_LANGUAGES.find((l) => l.code === target)?.label ?? target;
		setTranslating(true);
		setTranslateError(null);
		try {
			// Only the assets actually on the timeline, and only the units that aren't
			// translated yet — a re-run after adding footage costs just the new
			// material instead of the whole video. Units, not segments: a Whisper
			// transcript is one segment per word, and translating single words gives
			// nonsense in any language that reorders or agrees differently.
			const assetIds = new Set(doc.timeline.clips.map((c) => c.assetId));
			let translatedAny = false;
			for (const transcript of doc.transcripts) {
				if (!assetIds.has(transcript.assetId)) continue;
				const pending = untranslatedUnits(transcript, translations, target);
				if (pending.length === 0) {
					translatedAny = true;
					continue;
				}
				const result = await nativeBridgeClient.aiEdition.translateCaptions({
					segments: pending.map((s) => ({ id: s.id, text: s.text })),
					targetLanguage: label,
					sourceLanguage: transcript.language,
				});
				if (Object.keys(result.segments).length > 0) {
					await saveTranslation({
						language: target,
						label,
						assetId: transcript.assetId,
						segments: result.segments,
						model: result.model,
					});
					translatedAny = true;
				}
				if (!result.success) {
					setTranslateError(result.error ?? t("captions.translateFailed"));
					return;
				}
			}
			if (translatedAny) await set({ language: target, enabled: true });
			else setTranslateError(t("captions.noTranscript"));
		} catch (error) {
			setTranslateError(error instanceof Error ? error.message : String(error));
		} finally {
			setTranslating(false);
		}
	};

	const clearLegacyCaptionAnnotations = async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		await saveDocument(
			{
				...doc,
				annotations: doc.annotations.filter((a) => a.annotationSource !== "auto-caption"),
			},
			{ history: true },
		);
	};

	// The status sentence shared by both tabs. A cue count only means something while
	// the layer is on? No — the list below always shows the derived lines; this is just
	// the one-line summary above it.
	const statusText =
		busyLabel ??
		(settings.enabled
			? t("captions.derivedFromTranscript", { count: listCues.length })
			: t("captions.hiddenHint"));
	const emptyState = !hasTranscript ? (
		<div
			style={{
				margin: "0 var(--sp-4) 12px",
				padding: "14px",
				border: "1px dashed var(--border-hi)",
				borderRadius: 10,
				background: "var(--surface-2)",
				display: "flex",
				flexDirection: "column",
				gap: 10,
			}}
		>
			<p style={{ margin: 0, font: "400 12px/1.5 var(--font-body)", color: "var(--muted)" }}>
				{silentMedia ? te("mediaStage.noAudioTrackHint") : t("captions.noTranscript")}
			</p>
			{engineError ? (
				<p
					style={{
						margin: 0,
						font: "400 11.5px/1.5 var(--font-body)",
						color: "var(--danger)",
					}}
				>
					{engineError}
				</p>
			) : null}
			{/* No transcribe button here. This pane is reached from the transcript tab,
			    whose empty state carries the one gate — and two buttons for one background
			    pass is what made people believe captions were transcribed separately from
			    the transcript (issue #560). What is worth saying here is whether a run is
			    already going. */}
			{isTranscribing ? (
				<p
					style={{
						margin: 0,
						display: "inline-flex",
						alignItems: "center",
						gap: 6,
						font: "400 12px/1.5 var(--font-body)",
						color: "var(--muted)",
					}}
				>
					<Loader2 size={14} className="animate-spin" />
					{busyLabel ?? t("transcript.transcribing")}
				</p>
			) : null}
		</div>
	) : null;
	const legacyBanner =
		legacyCaptionAnnotations.length > 0 ? (
			<div
				style={{
					margin: "0 var(--sp-4) 12px",
					padding: "12px 14px",
					border: "1px solid var(--border)",
					borderRadius: 10,
					background: "var(--surface-2)",
					display: "flex",
					flexDirection: "column",
					gap: 8,
				}}
			>
				<p style={{ margin: 0, font: "400 11.5px/1.5 var(--font-body)", color: "var(--fg-2)" }}>
					{t("captions.legacyAnnotations", { count: legacyCaptionAnnotations.length })}
				</p>
				<button
					type="button"
					className={`${styles.btn} ${styles.btnSecondary}`}
					onClick={() => void clearLegacyCaptionAnnotations()}
				>
					<Trash2 size={13} />
					{t("captions.removeLegacyAnnotations")}
				</button>
			</div>
		) : null;

	const renderSuggestion = (candidate: EditPlanCandidate, slot: string) => (
		<button
			key={`${slot}-${candidate.id}`}
			type="button"
			className={paneStyles.suggestion}
			disabled={busyKey !== null}
			onClick={() => void cutSuggestion(candidate)}
			title={candidate.reason}
		>
			<Scissors size={12} aria-hidden="true" />
			<span className={paneStyles.suggestionKind}>{suggestionLabel(candidate)}</span>
			<span className={paneStyles.suggestionText}>{candidate.text}</span>
			<span className={paneStyles.suggestionAction}>{te("studioTools.editPlan.cut")}</span>
		</button>
	);

	const appliedCleanupTrim = lastCleanupCut
		? document?.timeline.trimRanges.find((trim) => trim.id === lastCleanupCut.trimId)
		: undefined;

	const renderWord = (word: CaptionTranscriptWord) => {
		const isEditing = editingWordKey === word.key;
		const isBusy = busyKey === word.key;
		const restoreLabel = t("transcript.restoreWord", { word: word.text });
		const cutLabel = `${te("studioTools.editPlan.cut")} "${word.text}"`;
		return (
			<span
				key={word.key}
				className={`${paneStyles.wordChip} ${word.trimmed ? paneStyles.wordTrimmed : ""}`}
			>
				{isEditing ? (
					<input
						className={paneStyles.wordInput}
						value={editingText}
						autoFocus
						aria-label={t("transcript.editWord", { word: word.text })}
						onChange={(e) => setEditingText(e.target.value)}
						onBlur={() => commitEditWord(word)}
						onKeyDown={(e) => {
							if (e.key === "Enter") {
								e.preventDefault();
								commitEditWord(word);
							} else if (e.key === "Escape") {
								e.preventDefault();
								setEditingWordKey(null);
							}
						}}
					/>
				) : (
					<>
						<button
							type="button"
							className={paneStyles.wordButton}
							disabled={isBusy}
							title={t("transcript.editingHint")}
							onClick={() => seekToCue(word.rawStartMs)}
							onDoubleClick={() => beginEditWord(word)}
						>
							{word.text}
						</button>
						{word.trimmed ? (
							<button
								type="button"
								className={paneStyles.wordIcon}
								aria-label={restoreLabel}
								title={restoreLabel}
								disabled={isBusy}
								onClick={() => restoreWord(word)}
							>
								<RotateCcw size={11} aria-hidden="true" />
							</button>
						) : word.cuttable ? (
							<button
								type="button"
								className={`${paneStyles.wordIcon} ${paneStyles.wordCut}`}
								aria-label={cutLabel}
								title={cutLabel}
								disabled={isBusy}
								onClick={() => cutWord(word)}
							>
								<Scissors size={11} aria-hidden="true" />
							</button>
						) : null}
					</>
				)}
			</span>
		);
	};

	const activeTab = embedded ? (view ?? "list") : tab;
	return (
		<div
			className={embedded ? paneStyles.embedded : `${styles.pane} ${styles.isActive}`}
			style={{ minHeight: 0, display: "flex", flexDirection: "column" }}
		>
			{!embedded ? (
				<header
					className={styles.paneHead}
					style={{
						position: "relative",
						flexShrink: 0,
					}}
				>
					<span style={{ display: "inline-flex", alignItems: "center", color: "var(--muted)" }}>
						<CaptionsIcon size={14} />
					</span>
					<h2>{t("facets.captions")}</h2>
					{/* Its own provider, like `Toggle`: the pane renders without the app's root one in the
				    tests. */}
					{onClose ? (
						<TooltipProvider>
							<Tooltip content={tc("actions.close")}>
								<button
									type="button"
									className={styles.iconBtn}
									style={{ marginLeft: "auto" }}
									aria-label={tc("actions.close")}
									onClick={onClose}
								>
									<X size={14} />
								</button>
							</Tooltip>
						</TooltipProvider>
					) : null}
				</header>
			) : null}
			<div
				className={styles.paneBody}
				style={
					embedded
						? {
								padding: "0 0 16px",
								minHeight: 0,
								flex: "0 0 auto",
								overflow: "visible",
							}
						: {
								padding: "8px 0 16px",
								minHeight: 0,
								flex: "1 1 auto",
								overflowY: "auto",
								overflowX: "hidden",
								scrollbarWidth: "thin",
								scrollbarColor: "var(--border) transparent",
							}
				}
			>
				{!embedded ? (
					<div className={styles.paneRow}>
						<span className={styles.label}>{t("captions.show")}</span>
						<Toggle
							checked={settings.enabled}
							ariaLabel={t("captions.show")}
							disabled={disabled || !hasTranscript}
							onChange={(next) => void set({ enabled: next })}
						/>
					</div>
				) : null}

				{!embedded ? (
					<div className={paneStyles.tabs} role="tablist" aria-label={t("facets.captions")}>
						<button
							type="button"
							role="tab"
							aria-selected={tab === "list"}
							className={`${paneStyles.tab} ${tab === "list" ? paneStyles.tabActive : ""}`}
							onClick={() => setTab("list")}
						>
							{t("facets.captions")}
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={tab === "style"}
							className={`${paneStyles.tab} ${tab === "style" ? paneStyles.tabActive : ""}`}
							onClick={() => setTab("style")}
						>
							{t("captions.style")}
						</button>
					</div>
				) : null}

				{activeTab === "list" ? (
					<div role="tabpanel" aria-label={t("facets.captions")} className={paneStyles.panel}>
						{emptyState}
						{hasTranscript ? (
							<>
								<div className={paneStyles.toolbar}>
									<label className={paneStyles.searchBox}>
										<Search size={13} className={paneStyles.searchIcon} aria-hidden="true" />
										<input
											type="search"
											className={paneStyles.searchInput}
											value={query}
											onChange={(e) => setQuery(e.target.value)}
											placeholder={t("captions.search")}
											aria-label={t("captions.search")}
										/>
									</label>
								</div>
								<p className={paneStyles.summary}>{statusText}</p>
								{transcriptIndex.suggestionCount > 0 ? (
									<p className={paneStyles.cleanupHint}>
										{t("captions.cleanupSummary", { count: transcriptIndex.suggestionCount })}
									</p>
								) : null}
								{lastCleanupCut && appliedCleanupTrim ? (
									<div className={paneStyles.appliedCut} role="status">
										<span className={paneStyles.appliedCutLabel}>
											<Scissors size={11} aria-hidden="true" />
											<span className={paneStyles.suggestionKind}>
												{suggestionLabel(lastCleanupCut.candidate)}
											</span>
											<span className={paneStyles.suggestionText}>
												{lastCleanupCut.candidate.text}
											</span>
										</span>
										<button
											type="button"
											className={paneStyles.undoCut}
											disabled={busyKey !== null}
											onClick={() => void undoCleanupCut(lastCleanupCut.trimId)}
										>
											<RotateCcw size={11} aria-hidden="true" />
											{tc("actions.undo")}
										</button>
									</div>
								) : null}
								{visibleCues.length > 0 ? (
									<ul className={paneStyles.list} aria-label={t("facets.captions")}>
										{visibleCues.map((cue) => {
											const isActive = cue.id === activeCueId;
											const extras = transcriptIndex.byCue.get(cue.id);
											const words = extras?.words ?? [];
											const expanded = expandedCueId === cue.id;
											const wordsLabel = expanded
												? t("captions.hideWords")
												: t("captions.editWords");
											return (
												<li key={cue.id} className={paneStyles.cueItem}>
													{extras && extras.pausesBefore.length > 0 ? (
														<div className={paneStyles.suggestions}>
															{extras.pausesBefore.map((candidate) =>
																renderSuggestion(candidate, `before-${cue.id}`),
															)}
														</div>
													) : null}
													{editingCueId === cue.id ? (
														<div className={paneStyles.cueEditor}>
															<span className={paneStyles.time}>
																{formatSeconds(cue.startMs / 1000)}
															</span>
															<textarea
																className={paneStyles.cueInput}
																value={editingCueText}
																rows={2}
																autoFocus
																aria-label={t("transcript.editCue")}
																onChange={(e) => setEditingCueText(e.target.value)}
																onBlur={() => commitEditCue(cue)}
																onKeyDown={(e) => {
																	if (e.key === "Enter" && !e.shiftKey) {
																		e.preventDefault();
																		commitEditCue(cue);
																	} else if (e.key === "Escape") {
																		e.preventDefault();
																		e.stopPropagation();
																		setEditingCueId(null);
																	}
																}}
															/>
														</div>
													) : (
														<div className={paneStyles.rowWrap}>
															<button
																type="button"
																className={`${paneStyles.row} ${isActive ? paneStyles.rowActive : ""}`}
																aria-current={isActive ? "true" : undefined}
																onClick={() => seekToCue(cue.startMs)}
															>
																<span className={paneStyles.time}>
																	{formatSeconds(cue.startMs / 1000)}
																</span>
																<span className={paneStyles.text}>{cue.text}</span>
															</button>
															{words.length > 0 ? (
																<>
																	<button
																		type="button"
																		className={paneStyles.wordToggle}
																		aria-label={t("transcript.editCue")}
																		title={t("transcript.editCue")}
																		onClick={() => beginEditCue(cue)}
																	>
																		<Pencil size={12} aria-hidden="true" />
																	</button>
																	<button
																		type="button"
																		className={`${paneStyles.wordToggle} ${expanded ? paneStyles.wordToggleActive : ""}`}
																		aria-expanded={expanded}
																		aria-label={wordsLabel}
																		title={wordsLabel}
																		onClick={() => setExpandedCueId(expanded ? null : cue.id)}
																	>
																		<ListTree size={13} aria-hidden="true" />
																	</button>
																</>
															) : null}
														</div>
													)}
													{expanded && words.length > 0 ? (
														<div className={paneStyles.wordBay}>{words.map(renderWord)}</div>
													) : null}
													{extras && extras.suggestions.length > 0 ? (
														<div className={paneStyles.suggestions}>
															{extras.suggestions.map((candidate) =>
																renderSuggestion(candidate, `cue-${cue.id}`),
															)}
														</div>
													) : null}
													{extras && extras.pausesAfter.length > 0 ? (
														<div className={paneStyles.suggestions}>
															{extras.pausesAfter.map((candidate) =>
																renderSuggestion(candidate, `after-${cue.id}`),
															)}
														</div>
													) : null}
												</li>
											);
										})}
									</ul>
								) : (
									<p className={paneStyles.emptyList}>{t("captions.noMatches")}</p>
								)}
							</>
						) : null}
					</div>
				) : (
					<div role="tabpanel" aria-label={t("captions.style")}>
						{emptyState}
						{hasTranscript ? <p className={paneStyles.summary}>{statusText}</p> : null}
						{legacyBanner}

						{/* ── Style ──────────────────────────────────────────────── */}
						{/* Named looks first: each sets font, size, colour and plate together, and is a
				    readable pair by construction. Tuning anything below leaves none selected. */}
						<div className={styles.sectionLabel}>{t("captions.style")}</div>
						<div style={{ margin: "0 var(--sp-4) 12px" }}>
							<ChoiceRow<CaptionStyleId | "custom">
								label={t("captions.style")}
								disabled={disabled}
								columns={2}
								options={CAPTION_STYLE_IDS.map((id) => ({
									value: id,
									label: t(`captions.styles.${id}`),
								}))}
								value={captionStyleOf(settings) ?? "custom"}
								onChange={(id) => {
									if (id !== "custom") void set(CAPTION_STYLES[id]);
								}}
							/>
						</div>

						{/* ── Language ───────────────────────────────────────────── */}
						<div className={styles.sectionLabel}>{t("captions.language")}</div>
						{/* Only once there is a translation to switch to: alone, "Original" would be a
				    button that changes nothing. */}
						{languageOptions.length > 0 ? (
							<div className={`${styles.field} ${styles.fieldStack}`}>
								<span className={styles.fieldLabel}>{t("captions.displayLanguage")}</span>
								<ChoiceRow<string>
									label={t("captions.displayLanguage")}
									columns={2}
									options={[
										{ value: "", label: t("captions.original") },
										...languageOptions.map((entry) => ({
											value: entry.language,
											label: entry.label,
										})),
									]}
									value={settings.language ?? ""}
									disabled={disabled}
									onChange={(language) => void set({ language: language || null })}
								/>
							</div>
						) : null}

						<div
							style={{
								margin: "0 var(--sp-4) 12px",
								display: "flex",
								alignItems: "center",
								gap: 8,
							}}
						>
							<select
								value={target}
								disabled={disabled || translating}
								onChange={(e) => setTarget(e.target.value)}
								style={{ ...selectStyle, flex: 1, minWidth: 0 }}
							>
								{TRANSLATION_LANGUAGES.map((language) => (
									<option key={language.code} value={language.code}>
										{language.label}
									</option>
								))}
							</select>
							<button
								type="button"
								className={`${styles.btn} ${styles.btnSecondary}`}
								style={{ flexShrink: 0 }}
								disabled={disabled || translating || !hasTranscript}
								onClick={() => void handleTranslate()}
								title={t("captions.translateHint")}
							>
								{translating ? (
									<Loader2 size={13} className="animate-spin" />
								) : (
									<Languages size={13} />
								)}
								{translating ? t("captions.translating") : t("captions.translate")}
							</button>
						</div>
						{settings.language ? (
							<button
								type="button"
								className={`${styles.btn} ${styles.btnSecondary}`}
								style={{ margin: "0 var(--sp-4) 12px" }}
								disabled={disabled}
								onClick={() => void deleteTranslation(settings.language as string)}
							>
								<Trash2 size={13} />
								{t("captions.deleteTranslation")}
							</button>
						) : null}
						{translateError ? (
							<p
								style={{
									margin: "0 var(--sp-4) 12px",
									font: "400 11.5px/1.5 var(--font-body)",
									color: "var(--danger)",
								}}
							>
								{translateError}
							</p>
						) : null}
						<p
							style={{
								margin: "0 var(--sp-4) 14px",
								font: "400 11px/1.5 var(--font-body)",
								color: "var(--muted)",
							}}
						>
							{t("captions.translationIsNonDestructive")}
						</p>

						{/* ── Customise ─────────────────────────────────────────── */}
						{/* The detailed look controls, folded behind the named styles above: still one
				    click away, never the first thing to read. */}
						<details>
							<summary className={styles.sectionLabel} style={{ cursor: "pointer" }}>
								{t("captions.customize")}
							</summary>
							<div className={styles.sectionLabel}>{t("captions.text")}</div>
							<div className={`${styles.field} ${styles.fieldStack}`}>
								<span className={styles.fieldLabel}>{t("captions.font")}</span>
								{/* Only the families the compositor ships: it never reads the machine's
						    installed fonts, so any other name would draw a fallback. Each button is a
						    specimen, in the face it picks. */}
								<ChoiceRow<string>
									label={t("captions.font")}
									columns={2}
									options={TEXT_FONT_FAMILIES.map((font) => ({
										value: font,
										label: font,
										icon: <span style={{ fontFamily: font }}>{font}</span>,
										// The specimen already spells the name.
										title: null,
									}))}
									value={settings.fontFamily}
									disabled={disabled}
									onChange={(fontFamily) => void set({ fontFamily })}
								/>
							</div>
							<div className={styles.paneRow}>
								<span className={styles.label}>{t("captions.bold")}</span>
								<Toggle
									checked={settings.fontWeight === "bold"}
									disabled={disabled}
									onChange={(next) => void set({ fontWeight: next ? "bold" : "normal" })}
								/>
							</div>
							<div className={styles.sliderGrid}>
								<SliderCell
									label={t("captions.fontSize")}
									value={settings.fontSize}
									min={CAPTION_FONT_SIZE_MIN}
									max={CAPTION_FONT_SIZE_MAX}
									defaultValue={DEFAULT_CAPTION_SETTINGS.fontSize}
									suffix="px"
									disabled={disabled}
									onChange={(v) => setLive({ fontSize: v })}
									onCommit={() => void commit()}
								/>
							</div>
							<div className={styles.paneRow}>
								<span className={styles.label}>{t("captions.textColor")}</span>
								<TextColorField
									label={t("captions.textColor")}
									value={settings.color}
									plate={settings.backgroundEnabled ? settings.backgroundColor : "transparent"}
									disabled={disabled}
									onChange={(color) => setLive({ color })}
									onCommit={() => void commit()}
								/>
							</div>

							{/* ── Background ─────────────────────────────────────────── */}
							{/* Named plates, like the annotation pane's: the plate choice alone turns it on
				    or off, and choosing one moves text that would vanish on it. An older free
				    colour stays shown while the project carries it. */}
							<div className={styles.sectionLabel}>{t("captions.background")}</div>
							<div style={{ margin: "0 var(--sp-4) 10px" }}>
								<ChoiceRow<CaptionPlate | "custom">
									label={t("captions.background")}
									disabled={disabled}
									options={[
										{ value: "none", label: t("textPlate.none") },
										{ value: "dark", label: t("textPlate.dark") },
										{ value: "light", label: t("textPlate.light") },
										...(plate === "custom"
											? [{ value: "custom" as const, label: t("textPlate.custom") }]
											: []),
									]}
									value={plate}
									onChange={(next) => {
										if (next !== "custom") void set(captionPlatePatch(settings, next));
									}}
								/>
							</div>
							{settings.backgroundEnabled ? (
								<div className={styles.sliderGrid}>
									<SliderCell
										label={t("captions.backgroundOpacity")}
										value={Math.round(settings.backgroundOpacity * 100)}
										min={CAPTION_PLATE_OPACITY_MIN * 100}
										max={CAPTION_PLATE_OPACITY_MAX * 100}
										defaultValue={Math.round(DEFAULT_CAPTION_SETTINGS.backgroundOpacity * 100)}
										suffix="%"
										disabled={disabled}
										onChange={(v) => setLive({ backgroundOpacity: v / 100 })}
										onCommit={() => void commit()}
									/>
								</div>
							) : null}
						</details>

						{/* ── Placement ──────────────────────────────────────────── */}
						{/* One control per axis, each naming the edge it measures from. The old pane
				    had four that overlapped: a band width nothing drew, an offset measured
				    against that invisible band, and a text alignment fighting the offset for
				    the same visual outcome. */}
						<div className={styles.sectionLabel}>{t("captions.position")}</div>
						{/* Same 3-column picker as the camera position, minus the middle row: a
				    caption is anchored to the top or bottom edge, never the centre. */}
						<div style={{ padding: "0 var(--sp-4) 12px" }}>
							<ChoiceRow<string>
								label={t("captions.position")}
								columns={3}
								options={CAPTION_ANCHORS.map(([v, h]) => ({
									value: `${v}-${h}`,
									label: t(CAPTION_ANCHOR_KEYS[`${v}-${h}`]),
									icon: captionAnchorIcon(v, h),
								}))}
								value={`${settings.anchorV}-${settings.anchorH}`}
								disabled={disabled}
								onChange={(key) => {
									const [anchorV, anchorH] = key.split("-") as [CaptionAnchorV, CaptionAnchorH];
									void set({ anchorV, anchorH });
								}}
							/>
						</div>
						<div className={styles.sliderGrid}>
							<SliderCell
								label={
									settings.anchorV === "bottom"
										? t("captions.distanceFromBottom")
										: t("captions.distanceFromTop")
								}
								value={settings.insetY}
								min={0}
								max={CAPTION_INSET_Y_MAX}
								defaultValue={DEFAULT_CAPTION_SETTINGS.insetY}
								step={0.5}
								decimals={1}
								suffix="%"
								disabled={disabled}
								onChange={(v) => setLive({ insetY: v })}
								onCommit={() => void commit()}
							/>
						</div>

						{/* Centre has no edge to measure from, so the control is ABSENT rather than
				    disabled — a dead slider reads as a bug. */}
						{settings.anchorH === "center" ? null : (
							<div className={styles.sliderGrid}>
								<SliderCell
									label={
										settings.anchorH === "left"
											? t("captions.distanceFromLeft")
											: t("captions.distanceFromRight")
									}
									value={settings.insetX}
									min={0}
									max={CAPTION_INSET_X_MAX}
									defaultValue={DEFAULT_CAPTION_SETTINGS.insetX}
									step={0.5}
									decimals={1}
									suffix="%"
									disabled={disabled}
									onChange={(v) => setLive({ insetX: v })}
									onCommit={() => void commit()}
								/>
							</div>
						)}

						{/* ── Line length ────────────────────────────────────────── */}
						{/* Two counts on one scale, so two sliders; each stops at the other, so the
				    minimum never passes the maximum. */}
						<div className={styles.sectionLabel}>{t("captions.lineLength")}</div>
						<div className={styles.sliderGrid}>
							<SliderCell
								label={t("captions.minWords")}
								value={settings.minWordsPerLine}
								min={CAPTION_WORDS_PER_LINE_MIN}
								max={CAPTION_WORDS_PER_LINE_MAX}
								defaultValue={DEFAULT_CAPTION_SETTINGS.minWordsPerLine}
								showValue
								disabled={disabled}
								onChange={(v) =>
									setLive({ minWordsPerLine: Math.min(v, settings.maxWordsPerLine) })
								}
								onCommit={() => void commit()}
							/>
							<SliderCell
								label={t("captions.maxWords")}
								value={settings.maxWordsPerLine}
								min={CAPTION_WORDS_PER_LINE_MIN}
								max={CAPTION_WORDS_PER_LINE_MAX}
								defaultValue={DEFAULT_CAPTION_SETTINGS.maxWordsPerLine}
								showValue
								disabled={disabled}
								onChange={(v) =>
									setLive({ maxWordsPerLine: Math.max(v, settings.minWordsPerLine) })
								}
								onCommit={() => void commit()}
							/>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}

const CAPTION_STYLE_IDS = Object.keys(CAPTION_STYLES) as CaptionStyleId[];

const selectStyle: React.CSSProperties = {
	height: 32,
	padding: "0 10px",
	borderRadius: 8,
	border: "1px solid var(--border)",
	background: "var(--surface-2)",
	color: "var(--fg)",
	font: "500 12.5px var(--font-body)",
	minWidth: 120,
	cursor: "pointer",
};
