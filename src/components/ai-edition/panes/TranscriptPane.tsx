// Split out of RightPanes.tsx (third batch refactor).

import {
	Captions as CaptionsIcon,
	FileText,
	FileUp,
	Loader2,
	Mic,
	Trash2,
	Undo2,
	Video,
} from "lucide-react";
import {
	Fragment,
	memo,
	type ClipboardEvent as ReactClipboardEvent,
	type KeyboardEvent as ReactKeyboardEvent,
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import { resolveCaptionLane } from "@/lib/ai-edition/captions/settings";
import type { InsertSide } from "@/lib/ai-edition/document/transcript";
import {
	type AxcutAsset,
	type AxcutAudioTrack,
	type AxcutClip,
	type AxcutDocument,
	type AxcutTranscript,
	type AxcutTrimRange,
	type AxcutWord,
} from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import {
	buildAggregatedSections,
	type ClipSection,
	type ClipWord,
	findCueWordId,
	isInsertedWord,
	isSilenceWord,
	placementRawExtent,
	placementRawSec,
	type TranscriptLane,
	type TrimRun,
	voiceoverPlacements,
} from "@/lib/ai-edition/timeline/aggregated-transcript";
import { isStillAsset } from "@/lib/ai-edition/timeline/clip-parts";
import { breatheCut } from "@/lib/ai-edition/timeline/cut-breath";
import { formatMs } from "@/lib/ai-edition/timeline/format";
import { removedRawSpans } from "@/lib/ai-edition/timeline/programme-time";
import {
	type AssetTranscriptionView,
	type TranscriptGateReason,
} from "@/lib/ai-edition/transcription/status";
import { CaptionsPane } from "../CaptionsPane";
import { insertionsEnabled } from "../insertionsEnabled";
import styles from "../NewEditorShell.module.css";
import { ChaptersPanel } from "../studio/ChaptersPanel";
import { CleanupPanel } from "../studio/CleanupPanel";
import { NarrationPanel } from "../studio/NarrationPanel";
import { SubtitlesPanel } from "../studio/SubtitlesPanel";
import { useTranscriptionLabel } from "../TranscriptionStatus";
import { transcriptionBusyLabel } from "../transcriptionBusyLabel";
import { Pane, Toggle } from "./shared";

function TranscriptLaneSwitch({
	lane,
	onChange,
}: {
	lane: TranscriptLane;
	onChange: (lane: TranscriptLane) => void;
}) {
	const ts = useScopedT("settings");
	return (
		<>
			<div className={styles.laneSwitch} role="group" aria-label={ts("transcript.laneLabel")}>
				<button
					type="button"
					className={`${styles.laneSwitchBtn} ${lane === "recording" ? styles.isActive : ""}`}
					aria-pressed={lane === "recording"}
					onClick={() => onChange("recording")}
				>
					<Video size={13} />
					{ts("transcript.laneRecording")}
				</button>
				<button
					type="button"
					className={`${styles.laneSwitchBtn} ${lane === "voiceover" ? styles.isActive : ""}`}
					aria-pressed={lane === "voiceover"}
					onClick={() => onChange("voiceover")}
				>
					<Mic size={13} />
					{ts("transcript.laneVoiceover")}
				</button>
			</div>
			{/* Said out loud, because the choice reaches further than this tab: it decides the
		    text burnt into the exported file. A user must never be surprised by which
		    lane their captions came from. */}
			<p className={styles.laneSwitchNote}>{ts("transcript.laneFeedsCaptions")}</p>
		</>
	);
}

export function TranscriptPane({
	clips,
	audioTracks,
	transcripts,
	assets,
	trimRanges,
	busyAssetIds,
	transcriptions,
	busyView,
	onSeek,
	onTrimTimelineSpan,
	onRemoveTrimRanges,
	onSetWordText,
	onInsertWord,
	onRemoveWords,
	onWriteDocument,
	onTranscribe,
	canTranscribe,
	isTranscribing,
	blocked,
	initialView = "captions",
}: {
	clips: AxcutClip[];
	/** Every audio track on the timeline. Only the voiceover ones can be read from;
	 *  music is not transcribed at all, so it never becomes a lane to choose. */
	audioTracks: AxcutAudioTrack[];
	transcripts: AxcutTranscript[];
	assets: AxcutAsset[];
	trimRanges: AxcutTrimRange[];
	/** Assets whose transcript is being (re)generated right now — their block is
	 *  read-only while the run is in flight, since it is about to be replaced.
	 *  PER ASSET on purpose: a timeline-wide flag made every other clip's word
	 *  stream silently swallow Backspace and hover-bin clicks for the whole
	 *  background pass, with nothing on screen to say why. */
	busyAssetIds: readonly string[];
	transcriptions?: Record<string, AssetTranscriptionView>;
	/** First busy view over the TIMELINE's assets (same scope as `blocked` and
	 *  `isTranscribing`) — the pane-level label reads this, never the whole
	 *  `transcriptions` record, so an off-timeline job cannot relabel controls
	 *  the gate keeps enabled. */
	busyView?: AssetTranscriptionView;
	onSeek: (sec: number) => void;
	onTrimTimelineSpan: (startSec: number, endSec: number, reason: string) => void;
	onRemoveTrimRanges: (trimIds: string[]) => void;
	/** Rewrite ONE word's text. Takes the bare `AxcutWord.id`, never the clip-scoped
	 *  `ClipWord.id`: the transcript belongs to the asset, so a correction lands on the
	 *  media and shows on every clip that plays it — which is the point. */
	onSetWordText: (assetId: string, wordId: string, text: string) => void;
	/** Add a word nobody said, beside the word the caret was resting on. Bare id, as above. */
	onInsertWord: (assetId: string, anchorWordId: string, side: InsertSide, text: string) => void;
	/** Delete inserted words. Only ever called with `source: "synth"` ids — a transcribed
	 *  word is cut with a trim, never deleted. */
	onRemoveWords: (assetId: string, wordIds: string[]) => void;
	/** Serialized document write used by the integrated caption list for word edits
	 *  and cleanup cuts. Optional so standalone panes keep working. */
	onWriteDocument?: (mutate: (doc: AxcutDocument) => AxcutDocument) => Promise<boolean>;
	onTranscribe: () => void;
	canTranscribe: boolean;
	isTranscribing: boolean;
	/** Why no transcript can be had right now, resolved over the timeline's assets
	 *  (`resolveTranscriptGate`). Silent media disable the button; anything else
	 *  leaves it clickable. */
	blocked?: { reason: TranscriptGateReason; message?: string };
	/** Which face the inspector opens on when there is a transcript: the caption
	 *  list (default in the editor) or the word-level transcript editor. With no
	 *  transcript yet, the transcription gate always shows first regardless. */
	initialView?: "captions" | "transcript";
}) {
	const ts = useScopedT("settings");
	const te = useScopedT("editor");
	// Subscribed here, not passed down: the playhead is rewritten every animation
	// frame during playback, and reading it in NewEditorShell re-rendered the whole
	// editor (timeline included) once per frame — see NativePlaybackSync there. Only
	// the cue word derived below actually moves, and `TranscriptClipBlock` is memoised
	// on `cueWordId`, so a frame that doesn't cross a word boundary re-renders nothing
	// but this component's own (cheap) lookup.
	const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
	const saveDocument = useProjectStore((s) => s.saveDocument);

	// Stored in the document, through the caption settings (issue #560). It was local
	// state until the captions had to follow it — and the captions are burnt into the
	// exported file by a path that never runs React, so a lane living here would caption
	// the preview from one lane and the export from the other.
	//
	// `resolveCaptionLane` carries the fallback, in the pure layer for the same reason:
	// deleting the last voiceover pill while reading it must not leave the pane, the
	// preview and the exporter disagreeing about which lane that project has.
	const { settings: captionSettings, set: setCaptionSettings } = useCaptions();
	const document = useProjectStore((s) => s.document);
	// From the RECORDING clips and the whole trim set, never from `placements`: the
	// programme is one thing, and the voiceover lane is asking whether the film still
	// contains a moment — not whether some trim happens to name an audio fragment.
	const removed = useMemo(() => removedRawSpans(clips, trimRanges), [clips, trimRanges]);
	// The take's placements are fed the cuts AND its own insertions, so a word after a pause
	const voiceover = useMemo(
		() => voiceoverPlacements(audioTracks, removed),
		[audioTracks, removed],
	);
	const activeLane = resolveCaptionLane(document, captionSettings);
	const setLane = useCallback(
		(captionLane: TranscriptLane) => {
			void setCaptionSettings({ captionLane });
		},
		[setCaptionSettings],
	);
	const placements = activeLane === "voiceover" ? voiceover : clips;

	const sections = useMemo(
		() => buildAggregatedSections(placements, transcripts, assets, removed),
		[placements, transcripts, assets, removed],
	);

	// `currentTimeSec` is the RAW/document timeline (same referential as the ruler, see
	// NewEditorShell), which is exactly what `findCueWordId` now takes. It used to be
	// resolved through `locateVirtualPosition` into a clip id + source second, and a clip
	// id is something only the recording lane has — so the voiceover lane never
	// highlighted. Raw seconds are the coordinate both lanes share.
	const cueWordId = useMemo(
		() => findCueWordId(sections, currentTimeSec),
		[sections, currentTimeSec],
	);

	const laneSwitch =
		voiceover.length > 0 ? <TranscriptLaneSwitch lane={activeLane} onChange={setLane} /> : null;
	const writeDocument = useCallback(
		async (mutate: (doc: AxcutDocument) => AxcutDocument) => {
			if (onWriteDocument) return await onWriteDocument(mutate);
			const doc = useProjectStore.getState().document ?? document;
			if (!doc) return false;
			return await saveDocument(mutate(doc), { history: true });
		},
		[onWriteDocument, document, saveDocument],
	);
	// Asked of the LANE, not the document: a project with a recording transcript and a
	// freshly imported voiceover has transcripts, and the voiceover lane still has
	// nothing to show — the empty state is what says so.
	const hasAnyTranscript = sections.some((section) => section.transcript !== null);
	// Only silence is a dead end: every other reason (a retryable failure, no
	// engine, nothing attempted) leaves the button worth pressing.
	const silentMedia = blocked?.reason === "no-audio";
	const transcriptionLabel = useTranscriptionLabel();
	const [mainTab, setMainTab] = useState<"captions" | "cleanup" | "chapters" | "narration">(
		"captions",
	);
	const [captionTab, setCaptionTab] = useState<"list" | "words" | "style" | "import">(
		initialView === "transcript" ? "words" : "list",
	);
	const paneBusyLabel = transcriptionBusyLabel(
		busyView ??
			(isTranscribing ? { assetId: "", status: "running", phase: "loading-model" } : undefined),
		transcriptionLabel,
	);

	// The insert gesture is dev-only until TTS (see openInsertion), so the copy follows
	// the same gate: release builds must not advertise a dead gesture.
	const helpText = ts("transcript.help");
	const editingHint = ts(
		insertionsEnabled() ? "transcript.editingHintDev" : "transcript.editingHint",
	);

	// One inspector for captions and transcript: a single card, a single close
	// (owned by FloatingInspector), and every caption concern behind four views:
	// list, word-level transcript editing, style and cleanup. The pre-transcript
	// empty state keeps the single transcription gate until there is something to
	// configure.
	const transcriptReady = placements.length > 0 && hasAnyTranscript;

	const openImport = () => {
		setMainTab("captions");
		setCaptionTab("import");
	};

	const mainTabs: Array<{ id: typeof mainTab; label: string }> = [
		{ id: "captions", label: ts("facets.captions") },
		{ id: "cleanup", label: ts("transcript.cleanupView") },
		{ id: "chapters", label: te("studioTools.tabs.chapters") },
		{ id: "narration", label: te("studioTools.tabs.narration") },
	];

	const captionTabs: Array<{ id: typeof captionTab; label: string }> = [
		{ id: "list", label: ts("transcript.listView") },
		{ id: "words", label: ts("transcript.wordsView") },
		{ id: "style", label: ts("captions.style") },
	];

	const renderCaptionsGate = () => (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
				padding: 32,
				gap: 12,
				color: "var(--muted)",
				textAlign: "center",
			}}
		>
			{/* --muted, not --dim: dark --dim is the panel's own colour, so the icon vanished. */}
			<FileText size={28} style={{ color: "var(--muted)" }} />
			<p style={{ font: "500 13px var(--font-body)", color: "var(--fg-2)" }}>
				{placements.length === 0
					? ts("transcript.noClips")
					: isTranscribing
						? (paneBusyLabel ?? ts("transcript.transcribing"))
						: silentMedia
							? ts("transcript.noAudio")
							: ts("transcript.noTranscript")}
			</p>
			<p style={{ font: "400 12px var(--font-body)", color: "var(--muted)", maxWidth: 260 }}>
				{blocked?.reason === "failed" && blocked.message
					? blocked.message
					: ts("transcript.whisperHint")}
			</p>
			<button
				type="button"
				className={`${styles.btn} ${styles.btnPrimary}`}
				onClick={onTranscribe}
				// Nothing to retry on a media with no audio track: the run would
				// fail on the same missing track every time.
				disabled={!canTranscribe || isTranscribing || silentMedia}
			>
				{paneBusyLabel ?? ts("transcript.transcribeNow")}
			</button>
			{document ? (
				<button
					type="button"
					className={`${styles.btn} ${styles.btnSecondary}`}
					onClick={openImport}
				>
					{te("studioTools.importSubtitlesShort")}
				</button>
			) : null}
		</div>
	);

	return (
		<Pane
			title={ts("facets.captions")}
			icon={<CaptionsIcon size={16} />}
			helpText={helpText}
			actions={
				document ? (
					<Tooltip content={te("studioTools.importSubtitlesShort")}>
						<button
							type="button"
							className={styles.paneHeadBtn}
							aria-label={te("studioTools.importSubtitlesShort")}
							onClick={openImport}
						>
							<FileUp size={14} />
						</button>
					</Tooltip>
				) : undefined
			}
		>
			{laneSwitch}
			<div className={styles.captionShowRow}>
				<span className={styles.captionShowLabel}>{ts("captions.show")}</span>
				<Toggle
					checked={captionSettings.enabled}
					ariaLabel={ts("captions.show")}
					disabled={!document || !hasAnyTranscript}
					onChange={(next) => void setCaptionSettings({ enabled: next })}
				/>
			</div>
			<div className={styles.captionTabs} role="tablist" aria-label={ts("facets.captions")}>
				{mainTabs.map((tab) => (
					<button
						key={tab.id}
						type="button"
						role="tab"
						aria-selected={mainTab === tab.id}
						className={`${styles.captionTab} ${mainTab === tab.id ? styles.captionTabActive : ""}`}
						onClick={() => setMainTab(tab.id)}
					>
						{tab.label}
					</button>
				))}
			</div>
			{mainTab === "captions" ? (
				<>
					<div
						className={`${styles.captionTabs} ${styles.captionSubtabs}`}
						role="tablist"
						aria-label={ts("facets.captions")}
					>
						{captionTabs.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={captionTab === tab.id}
								className={`${styles.captionTab} ${captionTab === tab.id ? styles.captionTabActive : ""}`}
								onClick={() => setCaptionTab(tab.id)}
							>
								{tab.label}
							</button>
						))}
					</div>
					{captionTab === "import" ? (
						document ? (
							<SubtitlesPanel
								document={document}
								onWrite={writeDocument}
								t={te}
								onImported={() => setCaptionTab("list")}
							/>
						) : (
							<p className={styles.laneSwitchNote}>{te("studioTools.noDocument")}</p>
						)
					) : !transcriptReady ? (
						renderCaptionsGate()
					) : captionTab === "list" ? (
						<CaptionsPane embedded view="list" onSeek={onSeek} onWriteDocument={onWriteDocument} />
					) : captionTab === "style" ? (
						<CaptionsPane embedded view="style" onSeek={onSeek} onWriteDocument={onWriteDocument} />
					) : (
						<>
							{/* The gestures are invisible until tried: nothing on a plain word stream says
							 * that double-click corrects and Backspace cuts. One muted line names them; the
							 * ? popover above carries the long version (amber inserts, hover-bin restore). */}
							<p
								style={{
									margin: 0,
									padding: "2px 0 6px",
									font: "400 12px/1.5 var(--font-body)",
									color: "var(--muted)",
								}}
							>
								{editingHint}
							</p>
							{sections.map((section, idx) => (
								<TranscriptClipBlock
									key={section.clip.id}
									index={idx}
									section={section}
									busy={busyAssetIds.includes(section.clip.assetId)}
									busyLabel={
										transcriptionBusyLabel(
											transcriptions?.[section.clip.assetId],
											transcriptionLabel,
										) ?? undefined
									}
									cueWordId={cueWordId}
									onSeek={onSeek}
									onTrimTimelineSpan={onTrimTimelineSpan}
									onRemoveTrimRanges={onRemoveTrimRanges}
									onSetWordText={onSetWordText}
									onInsertWord={onInsertWord}
									onRemoveWords={onRemoveWords}
								/>
							))}
						</>
					)}
				</>
			) : document ? (
				mainTab === "cleanup" ? (
					<CleanupPanel document={document} onWrite={writeDocument} t={te} />
				) : mainTab === "chapters" ? (
					<ChaptersPanel document={document} onWrite={writeDocument} onSeek={onSeek} t={te} />
				) : (
					<NarrationPanel document={document} t={te} />
				)
			) : (
				<p className={styles.laneSwitchNote}>{te("studioTools.noDocument")}</p>
			)}
		</Pane>
	);
}

// One contentEditable block per clip — header (vignette + filename +
// range) and a flowing word stream. The stream contains every transcript
// word inside the clip's source range, color-coded by whether the word
// is inside any trimRange. Backspace/Delete adds a new trimRange via
// onTrimTimelineSpan; hover-bin on a skip run removes it via onRemoveTrimRanges.
//
// `memo` matters here: this renders one DOM node per transcript word, and its
// parent now re-renders on every playhead tick (~60×/s during playback). The only
// prop that actually moves with the playhead is `cueWordId`, which changes at word
// boundaries — a few times per second, not sixty. Without the memo, every frame
// would re-render the entire word stream, and React commits all pending updates in
// one pass, so that cost would land on the playhead's own commit too.
const TranscriptClipBlock = memo(function TranscriptClipBlock({
	index,
	section,
	busy,
	busyLabel,
	cueWordId,
	onSeek,
	onTrimTimelineSpan,
	onRemoveTrimRanges,
	onSetWordText,
	onInsertWord,
	onRemoveWords,
}: {
	index: number;
	section: ClipSection;
	busy: boolean;
	busyLabel?: string;
	cueWordId: string | null;
	onSeek: (sec: number) => void;
	onTrimTimelineSpan: (startSec: number, endSec: number, reason: string) => void;
	onRemoveTrimRanges: (trimIds: string[]) => void;
	onSetWordText: (assetId: string, wordId: string, text: string) => void;
	onInsertWord: (assetId: string, anchorWordId: string, side: InsertSide, text: string) => void;
	onRemoveWords: (assetId: string, wordIds: string[]) => void;
}) {
	const ts = useScopedT("settings");
	const { clip, asset, words } = section;
	// Memoised: `TranscriptWord` renders once per word, so a fresh object literal here
	// would break referential equality for the whole stream on every parent render.
	// A cut is authored in RAW seconds, CLAMPED to this placement's own extent.
	// `wordsInRange` admits a word by OVERLAP and consecutive fragments have touching
	// source windows, so a word straddling an edge would otherwise produce a span reaching
	// past this placement — and `ventilateTimelineSpanToTrims` walks every clip a span
	// touches, so the overspill would cut the head of a neighbouring clip that has nothing
	// to do with the word the user deleted.
	const toRawSpan = useCallback(
		(startSec: number, endSec: number): [number, number] => {
			const extent = placementRawExtent(clip);
			const lo = extent?.startSec ?? clip.timelineStartSec;
			const hi = extent?.endSec ?? Number.POSITIVE_INFINITY;
			const clamp = (sec: number) => Math.min(Math.max(placementRawSec(clip, sec), lo), hi);
			return [clamp(startSec), clamp(endSec)];
		},
		[clip],
	);
	const filename = asset?.label ?? clip.assetId;
	const sourceRangeLabel =
		clip.sourceEndSec !== undefined
			? `${formatMs(clip.sourceStartSec * 1000)}—${formatMs(clip.sourceEndSec * 1000)}`
			: `${formatMs(clip.sourceStartSec * 1000)}—`;

	const editorRef = useRef<HTMLDivElement | null>(null);
	const pendingCaretWordIdRef = useRef<string | null>(null);

	// auto-scroll the cue word into view as the playback head
	// moves. The right pane has ONE scroll container (paneBody, which
	// already has overflow-y: auto) — the per-clip editor itself is not
	// scrollable, so the cue scroll always lands on the paneBody.
	// Mirrors axcut's `scrollCueWordIntoView` in CurrentTranscriptView
	// (margins keep the highlighted word clear of the editor's edges).
	const SCROLL_MARGIN_PX = 56;
	useLayoutEffect(() => {
		const editor = editorRef.current;
		if (!editor || !cueWordId) return;
		const wordElement = editor.querySelector<HTMLElement>(`[data-word-id="${cueWordId}"]`);
		if (!wordElement) return;
		// walk up to the first scrollable ancestor (paneBody)
		// and scroll so the word element lands inside its viewport.
		let ancestor: HTMLElement | null = wordElement.parentElement;
		while (ancestor && ancestor !== document.body) {
			const style = globalThis.getComputedStyle(ancestor);
			const overflowY = style.overflowY;
			if (overflowY === "auto" || overflowY === "scroll") {
				const ancestorRect = ancestor.getBoundingClientRect();
				const wordRect = wordElement.getBoundingClientRect();
				if (
					wordRect.top >= ancestorRect.top + SCROLL_MARGIN_PX &&
					wordRect.bottom <= ancestorRect.bottom - SCROLL_MARGIN_PX
				) {
					return;
				}
				if (wordRect.top < ancestorRect.top + SCROLL_MARGIN_PX) {
					ancestor.scrollTop -= ancestorRect.top + SCROLL_MARGIN_PX - wordRect.top;
				} else if (wordRect.bottom > ancestorRect.bottom - SCROLL_MARGIN_PX) {
					ancestor.scrollTop += wordRect.bottom - (ancestorRect.bottom - SCROLL_MARGIN_PX);
				}
				return;
			}
			ancestor = ancestor.parentElement;
		}
	}, [cueWordId]);

	// keep the caret anchored to the next kept word after a
	// trimRange is added (so the user can keep deleting without the caret
	// jumping to the start of the block).
	useLayoutEffect(() => {
		const wordId = pendingCaretWordIdRef.current;
		if (!wordId) return;
		pendingCaretWordIdRef.current = null;
		restoreCaretBeforeWord(editorRef.current, wordId);
	});

	const skipWordRange = useCallback(
		(rangeWords: ClipWord[]) => {
			if (busy || rangeWords.length === 0) return;
			// Only skip words that are currently kept (don't double-skip).
			const keptRange = rangeWords.filter((w) => w.kept);
			if (keptRange.length === 0) return;
			// An inserted word has no audio to cut, so Backspace deletes it outright. Only a
			// range made entirely of inserts takes this path: mixed with spoken words the trim
			// covers them anyway — they sit inside its span and read as cut, which is what the
			// keystroke asked for.
			if (keptRange.every((w) => isInsertedWord(w.word))) {
				onRemoveWords(
					clip.assetId,
					keptRange.map((w) => w.word.id),
				);
				return;
			}
			pendingCaretWordIdRef.current = keptRange[0].id;
			const startSec = Math.min(...keptRange.map((w) => w.word.startSec));
			const endSec = Math.max(...keptRange.map((w) => w.word.endSec));
			// Breath next to the speech that stays, so a cut silence does not glue two words.
			const breathed = breatheCut(
				{ startSec, endSec },
				words
					.filter((cw) => !isSilenceWord(cw.word) && !isInsertedWord(cw.word))
					.map((cw) => ({ startSec: cw.word.startSec, endSec: cw.word.endSec, kept: cw.kept })),
			);
			onTrimTimelineSpan(
				...toRawSpan(breathed.startSec, breathed.endSec),
				`Skip ${formatMs(startSec * 1000)}-${formatMs(endSec * 1000)} from ${clip.assetId}.`,
			);
		},
		[busy, clip.assetId, words, toRawSpan, onTrimTimelineSpan, onRemoveWords],
	);

	const removeTrimRun = useCallback(
		(run: TrimRun) => {
			// An empty set is a gap between clips: removed from the film, but by nothing
			// there is a pill for. Otherwise every row goes at once — a cut ventilated across
			// a clip boundary is several rows and ONE pill, and dropping half of it would
			// leave the word still cut with nothing left on screen to say so.
			if (busy || run.trimIds.length === 0) return;
			onRemoveTrimRanges(run.trimIds);
		},
		[busy, onRemoveTrimRanges],
	);

	const cutNativeSelection = useCallback(
		(direction: "backward" | "forward") => {
			const editor = editorRef.current;
			const selection = globalThis.getSelection();
			if (!selection || !editor) return false;
			if (!editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) {
				return false;
			}
			if (selection.isCollapsed) {
				const wordId = findCollapsedDeletionWordId(
					editor,
					selection.anchorNode,
					selection.anchorOffset,
					direction,
					words,
				);
				if (!wordId) return false;
				const cw = words.find((w) => w.id === wordId);
				if (!cw) return false;
				skipWordRange([cw]);
				return true;
			}
			// for a non-collapsed selection, the anchor/focus
			// already identify the endpoints — no need to apply the
			// "Backspace at start of word" / "Delete at end of word"
			// boundary heuristic (that fallback is for collapsed carets
			// only — it would return the previous/next word here and
			// shrink the trim range to a few words at the selection
			// boundary). Use findWordId directly to get the word
			// containing each endpoint.
			const anchorId = findWordId(selection.anchorNode);
			const focusId = findWordId(selection.focusNode);
			if (!anchorId || !focusId) return false;
			const fromIdx = words.findIndex((w) => w.id === anchorId);
			const toIdx = words.findIndex((w) => w.id === focusId);
			if (fromIdx < 0 || toIdx < 0) return false;
			const [lo, hi] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
			skipWordRange(words.slice(lo, hi + 1));
			return true;
		},
		[skipWordRange, words],
	);

	const handleKeyDown = useCallback(
		(event: ReactKeyboardEvent<HTMLDivElement>) => {
			if (event.key !== "Backspace" && event.key !== "Delete") return;
			event.preventDefault();
			cutNativeSelection(event.key === "Backspace" ? "backward" : "forward");
		},
		[cutNativeSelection],
	);

	// The word an insert will sit beside, and what has been typed into it so far. Held on
	// the block rather than the word, because the field belongs BETWEEN two words: the id is
	// only how it finds its place in the stream.
	const [insertion, setInsertion] = useState<{
		clipWordId: string;
		side: InsertSide;
		draft: string;
	} | null>(null);
	const insertionAbandonedRef = useRef(false);

	const openInsertion = useCallback(
		(seed: string) => {
			// The gesture, hidden. The shell refuses again where it would reach the document.
			if (!insertionsEnabled()) return;
			if (busy || !seed.trim()) return;
			const editor = editorRef.current;
			const selection = globalThis.getSelection();
			if (!editor || !selection) return;
			if (!editor.contains(selection.anchorNode)) return;
			const caret = findInsertionAnchor(editor, selection.anchorNode, selection.anchorOffset);
			if (!caret) return;
			const anchor = resolveInsertionAnchor(words, caret.clipWordId, caret.side);
			if (!anchor) return;
			setInsertion({ ...anchor, draft: seed });
		},
		[busy, words],
	);

	const commitInsertion = useCallback(() => {
		const pending = insertion;
		setInsertion(null);
		if (!pending) return;
		const text = pending.draft.trim();
		if (!text) return;
		const anchor = words.find((w) => w.id === pending.clipWordId);
		if (!anchor) return;
		onInsertWord(clip.assetId, anchor.word.id, pending.side, text);
	}, [insertion, words, onInsertWord, clip.assetId]);

	// Attached to the DOM, not through React's `onBeforeInput`.
	//
	// React 18 does not build that synthetic event from the native `beforeinput`: it
	// derives it from the legacy `textInput`, whose event object is a `TextEvent` and
	// carries no `inputType` at all. So the guard that was supposed to keep typed text out
	// of the projection threw `Cannot read properties of undefined (reading 'startsWith')`
	// on every character, never reached its own `preventDefault`, and let the character
	// land in the contentEditable — the exact desynchronisation between the DOM and `words`
	// it was written to prevent. Verified in the browser before this was moved.
	//
	// The native event is a real `InputEvent`, its `inputType` is the thing both branches
	// switch on, and preventing it actually stops the browser.
	useEffect(() => {
		const editor = editorRef.current;
		if (!editor) return;
		const onBeforeInput = (event: InputEvent) => {
			// The word editor and the insertion field are `<input>`s INSIDE this element, so
			// their own typing bubbles here natively — React's `stopPropagation` only ever
			// stopped the synthetic tree. Their text is theirs.
			if (event.target instanceof HTMLInputElement) return;
			// Default-deny: the block is contentEditable only to carry a caret, so no native
			// edit may land in it. Not only the two families handled below: Ctrl/Cmd+B, I and U
			// reach here as `formatBold`, `formatItalic` and `formatUnderline`, and let through
			// they styled the DOM behind `words`' back (#1038). Undo loses nothing: Ctrl/Cmd+Z
			// goes to the document undo (keydown, or the Edit menu on macOS), never to the
			// browser's text history, which has nothing of this block's edits in it anyway.
			event.preventDefault();
			if (event.inputType.startsWith("delete")) {
				cutNativeSelection(event.inputType === "deleteContentForward" ? "forward" : "backward");
				return;
			}
			// Free text never lands in the block itself: every run of text here maps back to a
			// `transcript.words` entry by id, and typed characters have no id. What they open
			// instead is a field beside the word the caret was on, whose commit creates a real
			// word to hold them. So the gesture is the document one — put the caret somewhere
			// and type — without the DOM ever getting ahead of `words`.
			if (event.inputType.startsWith("insert")) openInsertion(event.data ?? "");
		};
		editor.addEventListener("beforeinput", onBeforeInput);
		return () => editor.removeEventListener("beforeinput", onBeforeInput);
	}, [cutNativeSelection, openInsertion]);

	const handlePaste = useCallback(
		(event: ReactClipboardEvent<HTMLDivElement>) => {
			// Handled here rather than through `insertFromPaste`: preventing the paste stops
			// that beforeinput from ever firing, and this is the only place the clipboard text
			// is still readable.
			event.preventDefault();
			openInsertion(event.clipboardData.getData("text/plain"));
		},
		[openInsertion],
	);

	const handlePointerUp = useCallback(
		(event: ReactPointerEvent<HTMLDivElement>) => {
			if (event.button !== 0) return;
			// a click on the trim-pill button (bin) bubbles up here
			// before the button's onClick fires. Skip those — the bin's own
			// handler is responsible for restoring the skip range.
			if (event.target instanceof Element && event.target.closest("button")) return;
			const editor = editorRef.current;
			if (!editor) return;
			const selection = globalThis.getSelection();
			if (selection && !selection.isCollapsed) return; // user is selecting text — let them

			// clicks land on the deepest element under the cursor,
			// which is usually the text node inside a word span. Text nodes
			// don't have `closest`, and a non-filler word's text is rendered
			// as a bare text node (no inner span). Walk up to an Element
			// first, then look for the enclosing word span.
			const targetEl =
				event.target instanceof Element
					? event.target
					: event.target instanceof Text
						? (event.target.parentElement ?? null)
						: null;
			if (!targetEl) return;
			const wordEl = targetEl.closest<HTMLElement>("[data-word-id]");
			if (!wordEl?.dataset.wordId) return;
			const cw = words.find((w) => w.id === wordEl.dataset.wordId);
			if (!cw) return;
			// `onSeek` takes RAW TIMELINE seconds (its other callers pass `timelineStartSec`;
			// `handleSeek` forwards `isSource: false`), but a word's times are the ASSET's
			// source seconds. Shift by this clip's offset — a raw clip is identity between
			// source and raw time apart from where it sits on the ruler. Passing the source
			// value straight through sent every click in a clip that doesn't start at ruler 0
			// backwards into whichever clip covers that raw moment; it only looked right on a
			// single clip at the head of the timeline, where the two coordinates coincide.
			onSeek(clip.timelineStartSec + (cw.word.startSec - clip.sourceStartSec));
		},
		[onSeek, words, clip.timelineStartSec, clip.sourceStartSec],
	);

	return (
		<span
			style={{
				display: "block",
				marginBottom: 16,
			}}
		>
			<span
				style={{
					display: "flex",
					alignItems: "center",
					gap: 10,
					padding: "0 4px 4px",
					borderBottom: "1px solid var(--border-soft)",
					marginBottom: 6,
				}}
			>
				<span
					style={{
						width: 22,
						height: 22,
						display: "inline-flex",
						alignItems: "center",
						justifyContent: "center",
						background: "var(--accent-soft)",
						color: "var(--accent)",
						borderRadius: "var(--r-sm)",
						font: "700 12px/1 var(--font-body)",
						fontVariantNumeric: "tabular-nums",
						flexShrink: 0,
					}}
				>
					{index + 1}
				</span>
				<span style={{ minWidth: 0, flex: 1 }}>
					<span
						style={{
							display: "block",
							font: "600 13px/1.2 var(--font-body)",
							color: "var(--fg)",
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
						}}
					>
						{filename}
					</span>
					<span
						style={{
							display: "block",
							font: "400 12px/1.3 var(--font-body)",
							fontVariantNumeric: "tabular-nums",
							color: "var(--muted)",
							marginTop: 2,
						}}
					>
						{ts("transcript.clipLabel", { index: index + 1 })} · {sourceRangeLabel}
					</span>
				</span>
				{/* A block whose transcript is being regenerated is read-only — say it,
				    rather than letting the word stream look live and drop the edits. */}
				{busy ? (
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: 5,
							flexShrink: 0,
							font: "500 12px/1 var(--font-body)",
							color: "var(--accent)",
						}}
					>
						<Loader2 size={12} className="animate-spin" />
						{busyLabel ?? ts("transcript.transcribing")}
					</span>
				) : null}
			</span>
			{words.length === 0 ? (
				// A still is never transcribed, so the regenerate advice does not apply to it.
				asset && isStillAsset(asset) && !busy ? null : (
					<p
						style={{
							margin: 0,
							padding: "4px 4px",
							font: "400 12px/1.5 var(--font-body)",
							color: "var(--muted)",
							fontStyle: "italic",
						}}
					>
						{busy
							? (busyLabel ?? ts("transcript.transcribing"))
							: ts("transcript.noClipTranscript")}
					</p>
				)
			) : (
				<div
					ref={editorRef}
					role="textbox"
					tabIndex={0}
					contentEditable={!busy}
					// Ctrl/Cmd+Z here undoes the document: the browser's text history never sees
					// a transcript edit (see `undo.ts`).
					data-document-undo="true"
					aria-busy={busy}
					aria-readonly={busy}
					suppressContentEditableWarning
					spellCheck={false}
					aria-label={ts("transcript.editorAria", { filename })}
					aria-multiline="true"
					onKeyDown={handleKeyDown}
					onPaste={handlePaste}
					onPointerUp={handlePointerUp}
					style={{
						// Inline so a split clip reads as one sentence rather than one line per
						// piece. The block that fronts a run still owns the header above it.
						display: "inline",
						padding: "4px 4px",
						font: "400 13px/1.65 var(--font-body)",
						color: "var(--fg)",
						textWrap: "pretty",
						// Read-only while its transcript is being regenerated: the cursor
						// and the wash are what stop it from reading as an editor that
						// ignores you (see the `busy` note on TranscriptPane).
						cursor: busy ? "progress" : "text",
						opacity: busy ? 0.6 : 1,
						outline: "none",
						// no overflow on the per-clip editor — the
						// parent paneBody (already overflow-y: auto) is the
						// single scroll container for the whole transcript.
						// Scrolling within the editor would create a nested
						// scrollbar that breaks the cue auto-scroll UX.
					}}
				>
					{words.map((cw) => {
						const field =
							insertion?.clipWordId === cw.id ? (
								<InsertionField
									value={insertion.draft}
									label={ts("transcript.insertAria")}
									onChange={(draft) => setInsertion({ ...insertion, draft })}
									onCommit={commitInsertion}
									onCancel={() => {
										insertionAbandonedRef.current = true;
										setInsertion(null);
									}}
									abandonedRef={insertionAbandonedRef}
								/>
							) : null;
						return (
							<Fragment key={cw.id}>
								{insertion?.side === "before" ? field : null}
								<TranscriptWord
									cw={cw}
									isCue={cw.id === cueWordId}
									editable={!busy}
									assetId={clip.assetId}
									toRawSpan={toRawSpan}
									onRestore={removeTrimRun}
									onTrimTimelineSpan={onTrimTimelineSpan}
									onSetWordText={onSetWordText}
									onRemoveWords={onRemoveWords}
								/>
								{insertion?.side === "after" ? field : null}
							</Fragment>
						);
					})}
				</div>
			)}
		</span>
	);
});

// One word inside the editable block. Kept words render plain; removed
// words (inside a skip range) render red+strikethrough with a hover bin.
// `isCue` highlights the word the playback head is currently inside with
// an accent underline (matches axcut's `word.transcript-word.cue` rule).
//
// `memo` for the same reason as `TranscriptClipBlock`, one level down — and it
// is the level that actually decides the cost. The block's memo assumes
// `cueWordId` moves "a few times per second, not sixty", which holds for
// playback at 1x and NOT for a scrub: dragging the playhead crosses many words
// per frame, so `cueWordId` changes on essentially every frame and the block
// re-renders. Without a memo here that meant re-rendering one component per
// transcript word, every frame. Measured over a 40-frame scrub in jsdom:
// 19.6 ms/frame at 100 words, 132.6 ms at 4501 (a real 30-minute recording) —
// the cost was simply proportional to transcript length. With the memo only
// the two words whose `isCue` actually flipped re-render.
//
// This holds because every other prop is referentially stable across a
// playhead tick: `cw` comes from the memoised `sections`, `assetId` from a
// `useMemo`, and both callbacks from `useCallback`s that do not depend on time.
const TranscriptWord = memo(function TranscriptWord({
	cw,
	isCue,
	editable,
	assetId,
	toRawSpan,
	onRestore,
	onTrimTimelineSpan,
	onSetWordText,
	onRemoveWords,
}: {
	cw: ClipWord;
	isCue: boolean;
	/** False while this clip's transcript is being regenerated — the words on screen are
	 *  about to be replaced, so an edit typed into them would be thrown away. */
	editable: boolean;
	assetId: string;
	/** Clamped source→raw for this word's placement — see `toRawSpan` above. */
	toRawSpan: (startSec: number, endSec: number) => [number, number];
	onRestore: (run: TrimRun) => void;
	onTrimTimelineSpan: (startSec: number, endSec: number, reason: string) => void;
	onSetWordText: (assetId: string, wordId: string, text: string) => void;
	onRemoveWords: (assetId: string, wordIds: string[]) => void;
}) {
	const ts = useScopedT("settings");
	const [hover, setHover] = useState(false);
	// The text being typed, or null when the word is not under edit.
	const [draft, setDraft] = useState<string | null>(null);
	// Escape unmounts the field, and an abandoned field's blur must not commit what the
	// user just walked away from.
	const abandonedRef = useRef(false);
	const removed = !cw.kept;
	// `originalText` is only ever written by a user edit (see `document/transcript.ts`), so
	// it is what tells a corrected word from a transcribed one.
	const original = cw.word.originalText;
	const corrected = original !== undefined;
	const blanked = corrected && cw.word.text.trim().length === 0;

	const startEditing = useCallback(() => {
		if (!editable) return;
		// Correcting a transcribed word is a shipped feature; retyping an INSERTED one asks
		// for generated media of a new length, which is the same thing the insert gesture is
		// gated on. Not offered rather than silently refused — the shell refuses too.
		if (!insertionsEnabled() && isInsertedWord(cw.word)) return;
		setDraft(cw.word.text);
	}, [editable, cw.word]);

	const commitDraft = useCallback(() => {
		const next = (draft ?? "").trim();
		setDraft(null);
		if (next === cw.word.text) return;
		onSetWordText(assetId, cw.word.id, next);
	}, [draft, cw.word.text, cw.word.id, onSetWordText, assetId]);

	const inserted = isInsertedWord(cw.word);

	const removeInserted = useCallback(() => {
		onRemoveWords(assetId, [cw.word.id]);
	}, [onRemoveWords, assetId, cw.word.id]);

	const revert = useCallback(() => {
		if (original === undefined) return;
		// Writing the original back through the same path is what clears the provenance
		// pair — there is no separate "unedit" operation that could fall out of step.
		onSetWordText(assetId, cw.word.id, original);
	}, [original, cw.word.id, onSetWordText, assetId]);

	if (isSilenceWord(cw.word)) {
		const durationSec = cw.word.endSec - cw.word.startSec;
		const duration = durationSec.toFixed(1);
		const label = ts("transcript.silence", { duration });
		if (removed) {
			return (
				<button
					type="button"
					contentEditable={false}
					data-word-id={cw.id}
					data-silence="true"
					title={ts("transcript.restoreSilence", { duration })}
					aria-label={ts("transcript.restoreSilence", { duration })}
					onClick={(e) => {
						e.stopPropagation();
						onRestore({
							trimIds: cw.trimIds,
							assetId: "",
							startWordIndex: 0,
							endWordIndex: 0,
							durationSec: 0,
						});
					}}
					style={{
						display: "inline-flex",
						alignItems: "center",
						margin: "0 3px 2px 0",
						padding: "1px 6px",
						borderRadius: 999,
						border: "1px solid var(--danger)",
						background: "var(--danger-soft)",
						color: "var(--danger)",
						font: "600 11px/1.5 var(--font-mono)",
						textDecoration: "line-through",
						cursor: "pointer",
					}}
				>
					{label}
				</button>
			);
		}
		return (
			<button
				type="button"
				contentEditable={false}
				data-word-id={cw.id}
				data-silence="true"
				title={ts("transcript.trimSilence", { duration })}
				aria-label={ts("transcript.trimSilence", { duration })}
				onClick={(e) => {
					e.stopPropagation();
					onTrimTimelineSpan(
						...toRawSpan(cw.word.startSec, cw.word.endSec),
						`Skip silence ${formatMs(cw.word.startSec * 1000)}-${formatMs(cw.word.endSec * 1000)}.`,
					);
				}}
				style={{
					display: "inline-flex",
					alignItems: "center",
					margin: "0 3px 2px 0",
					padding: "1px 6px",
					borderRadius: 999,
					border: "1px dashed var(--border-hi)",
					background: "transparent",
					color: "var(--muted)",
					font: "500 11px/1.5 var(--font-mono)",
					cursor: "pointer",
				}}
			>
				{label}
			</button>
		);
	}

	// The inline editor. `contentEditable={false}` keeps the browser from treating it as
	// part of the enclosing editable block, and every event it raises is stopped here rather
	// than in the block handlers: Backspace inside the field has to type, not cut, and a
	// click in it must not seek.
	if (draft !== null) {
		return (
			<input
				contentEditable={false}
				data-word-id={cw.id}
				data-word-editor="true"
				value={draft}
				// The field exists only because the user just double-clicked the word it
				// replaces, so focus follows the gesture rather than stealing it.
				autoFocus
				aria-label={ts("transcript.editWord", { word: cw.word.text })}
				onChange={(event) => setDraft(event.target.value)}
				onFocus={(event) => event.currentTarget.select()}
				onBlur={() => {
					if (abandonedRef.current) {
						abandonedRef.current = false;
						return;
					}
					commitDraft();
				}}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key === "Enter") {
						event.preventDefault();
						commitDraft();
					} else if (event.key === "Escape") {
						event.preventDefault();
						abandonedRef.current = true;
						setDraft(null);
					}
				}}
				onPaste={(event) => event.stopPropagation()}
				onPointerUp={(event) => event.stopPropagation()}
				style={{
					display: "inline",
					// `ch` is the digit width, not the real glyph width, so this only
					// approximates the word it replaces — the slack keeps it from clipping.
					width: `${Math.max(draft.length, 3) + 2}ch`,
					margin: 0,
					padding: "0 2px",
					border: 0,
					borderBottom: "2px solid var(--accent)",
					borderRadius: 0,
					background: "var(--accent-soft)",
					color: "var(--fg)",
					font: "inherit",
					outline: "none",
				}}
			/>
		);
	}

	// A word nobody said. Amber rather than the accent: this one is not a fix to what was
	// heard, it is text with no sound underneath — the caveat is the point. Double-click
	// rewrites it like any other word; the cross deletes it, because there is no audio for a
	// trim to remove.
	if (inserted) {
		return (
			<span
				data-word-id={cw.id}
				data-start-sec={cw.word.startSec}
				data-end-sec={cw.word.endSec}
				data-inserted="true"
				data-skip-id={cw.trimIds[0] ?? undefined}
				style={{
					display: "inline",
					position: hover ? "relative" : undefined,
					opacity: removed ? 0.6 : 1,
				}}
				onMouseEnter={() => setHover(true)}
				onMouseLeave={() => setHover(false)}
				onDoubleClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					startEditing();
				}}
			>
				<span
					contentEditable={false}
					title={ts("transcript.insertedWord")}
					style={{
						display: "inline-flex",
						alignItems: "center",
						margin: "0 3px 2px 0",
						padding: "1px 7px",
						borderRadius: 999,
						border: "1px solid var(--warn)",
						background: "var(--warn-soft)",
						color: "var(--warn)",
						font: "600 12px/1.5 var(--font-body)",
						textDecoration: removed ? "line-through" : "none",
					}}
				>
					{cw.word.text}
				</span>
				{hover ? (
					<WordChipButton
						label={ts("transcript.removeInserted", { word: cw.word.text })}
						tone="var(--warn)"
						onPress={removeInserted}
					>
						<Trash2 size={12} strokeWidth={1.9} aria-hidden="true" />
					</WordChipButton>
				) : null}{" "}
			</span>
		);
	}

	// A word the user emptied. It still owns a span of the media, so it keeps a place in
	// the stream: rendered as its own (empty) text it would be a bare space — invisible,
	// impossible to click, and therefore impossible to undo.
	if (blanked) {
		return (
			<span
				data-word-id={cw.id}
				data-start-sec={cw.word.startSec}
				data-end-sec={cw.word.endSec}
				data-blanked="true"
				style={{ display: "inline", position: hover ? "relative" : undefined }}
				onMouseEnter={() => setHover(true)}
				onMouseLeave={() => setHover(false)}
				onDoubleClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					startEditing();
				}}
			>
				<span
					contentEditable={false}
					title={ts("transcript.correctedWord", { original })}
					style={{
						display: "inline-flex",
						alignItems: "center",
						margin: "0 3px 2px 0",
						padding: "1px 6px",
						borderRadius: 999,
						border: "1px dashed var(--border-hi)",
						background: "var(--surface-2)",
						color: "var(--muted)",
						font: "500 11px/1.5 var(--font-mono)",
						fontStyle: "italic",
					}}
				>
					{ts("transcript.blankedWord")}
				</span>
				{hover ? (
					<RevertWordButton label={ts("transcript.revertWord", { original })} onRevert={revert} />
				) : null}{" "}
			</span>
		);
	}

	return (
		<span
			data-word-id={cw.id}
			data-start-sec={cw.word.startSec}
			data-end-sec={cw.word.endSec}
			data-skip-id={cw.trimIds[0] ?? undefined}
			data-corrected={corrected ? "true" : undefined}
			data-cue={isCue ? "true" : undefined}
			title={corrected ? ts("transcript.correctedWord", { original }) : undefined}
			style={{
				display: "inline",
				// Anchors the hover chip (`WordChipButton`). Only while hovered: a long transcript
				// would otherwise be thousands of positioned spans.
				position: hover ? "relative" : undefined,
				// A cut word stays the loudest thing about itself: when a word is both cut and
				// corrected, the strike-through wins and the correction mark steps aside.
				color: removed ? "var(--danger)" : corrected ? "var(--accent)" : "var(--fg)",
				fontWeight: removed ? 600 : 400,
				textDecoration: removed ? "line-through" : corrected ? "underline" : "none",
				textDecorationStyle: !removed && corrected ? "dotted" : undefined,
				textDecorationThickness: !removed && corrected ? 2 : undefined,
				textUnderlineOffset: !removed && corrected ? 3 : undefined,
				textDecorationColor: removed ? "var(--danger)" : corrected ? "var(--accent)" : undefined,
				opacity: removed ? 0.9 : 1,
				borderBottom: isCue ? "2px solid var(--accent)" : "none",
				paddingBottom: isCue ? 1 : 0,
			}}
			onMouseEnter={() => setHover(true)}
			onMouseLeave={() => setHover(false)}
			onDoubleClick={(e) => {
				// Without this the browser selects the word inside the enclosing
				// contentEditable; the field about to replace it does its own selecting.
				e.preventDefault();
				e.stopPropagation();
				startEditing();
			}}
		>
			{/* no filler chip. axcut renders every word the same way;
			    the LLM is the only place that names a word a filler (via the
			    filler_or_hesitation reason when generating suggestions). */}
			{cw.word.text}{" "}
			{removed && hover && cw.trimIds.length > 0 ? (
				<WordChipButton
					label={ts("transcript.restoreWord", { word: cw.word.text })}
					tone="var(--danger)"
					onPress={() =>
						// build a minimal TrimRun stub — only the ids are
						// read by onRestore.
						onRestore({
							trimIds: cw.trimIds,
							assetId: "",
							startWordIndex: 0,
							endWordIndex: 0,
							durationSec: 0,
						})
					}
				>
					<Trash2 size={12} strokeWidth={1.9} aria-hidden="true" />
				</WordChipButton>
			) : null}
			{/* A cut word's bin already restores it — showing the revert beside it would put
			    two undos for two different things one pixel apart. */}
			{!removed && corrected && hover ? (
				<RevertWordButton label={ts("transcript.revertWord", { original })} onRevert={revert} />
			) : null}
		</span>
	);
});

/** Hover affordance on a corrected word: put the transcriber's own text back. Mirrors the
 *  bin on a cut word — same size, same place, the accent rather than the danger colour,
 *  since reverting a correction restores something instead of removing it. */
function RevertWordButton({ label, onRevert }: { label: string; onRevert: () => void }) {
	return (
		<WordChipButton label={label} tone="var(--accent)" onPress={onRevert}>
			<Undo2 size={12} strokeWidth={1.9} aria-hidden="true" />
		</WordChipButton>
	);
}

/** The one hover control shape the word stream uses, in whichever colour says what it does.
 *  `contentEditable={false}` keeps it out of the enclosing editable block, and the click is
 *  stopped so it never reaches the seek handler underneath.
 *
 *  Laid over the stream, just past the word, rather than in it (#1012). In the flow it
 *  reflowed the paragraph on every hover, and after a word ending its line it wrapped to
 *  the start of the next one: reaching it meant leaving the word, which took it away. So
 *  the host word must be `position: relative` while it shows one. The gap before the chip
 *  is the button's own padding, not a margin: a margin is a strip that belongs to neither,
 *  and crossing it un-hovers the word. */
function WordChipButton({
	label,
	tone,
	onPress,
	children,
}: {
	label: string;
	tone: string;
	onPress: () => void;
	children: ReactNode;
}) {
	return (
		<Tooltip content={label}>
			<button
				type="button"
				contentEditable={false}
				aria-label={label}
				onClick={(e) => {
					e.stopPropagation();
					onPress();
				}}
				style={{
					position: "absolute",
					left: "100%",
					top: "50%",
					transform: "translateY(-50%)",
					display: "flex",
					padding: "0 0 0 4px",
					border: 0,
					background: "transparent",
					cursor: "pointer",
				}}
			>
				<span
					style={{
						display: "inline-flex",
						alignItems: "center",
						justifyContent: "center",
						width: 18,
						height: 18,
						borderRadius: 4,
						background: tone,
						color: "white",
					}}
				>
					{children}
				</span>
			</button>
		</Tooltip>
	);
}

/**
 * The field a typed character opens between two words. It is not a word yet — nothing is
 * written until it commits — so it carries no `data-word-id` and no place in `words`.
 *
 * Every event it raises is stopped at the field, for the same reason the word editor stops
 * its own: the block around it reads Backspace as a cut and a click as a seek.
 */
function InsertionField({
	value,
	label,
	onChange,
	onCommit,
	onCancel,
	abandonedRef,
}: {
	value: string;
	label: string;
	onChange: (value: string) => void;
	onCommit: () => void;
	onCancel: () => void;
	abandonedRef: { current: boolean };
}) {
	return (
		<input
			contentEditable={false}
			data-word-inserter="true"
			value={value}
			// Same reason as the word editor: the field exists because the user just typed.
			autoFocus
			aria-label={label}
			onChange={(event) => onChange(event.target.value)}
			onBlur={() => {
				if (abandonedRef.current) {
					abandonedRef.current = false;
					return;
				}
				onCommit();
			}}
			onKeyDown={(event) => {
				event.stopPropagation();
				if (event.key === "Enter") {
					event.preventDefault();
					onCommit();
				} else if (event.key === "Escape") {
					event.preventDefault();
					onCancel();
				}
			}}
			onBeforeInput={(event) => event.stopPropagation()}
			onPaste={(event) => event.stopPropagation()}
			onPointerUp={(event) => event.stopPropagation()}
			style={{
				display: "inline",
				width: `${Math.max(value.length, 3) + 2}ch`,
				margin: "0 3px 2px 0",
				padding: "0 5px",
				border: "1px solid var(--warn)",
				borderRadius: 999,
				background: "var(--warn-soft)",
				color: "var(--fg)",
				font: "inherit",
				outline: "none",
			}}
		/>
	);
}

// ─── Caret / selection helpers ────────────────────────────────────
// Ponytail port of axcut's findCollapsedDeletionWordId. The non-collapsed
// path uses findWordId directly (a range selection's endpoints already
// identify the boundary words — no boundary heuristic needed).
//
// Every id here is a `ClipWord.id` (clip-scoped) read straight off `data-word-id`, and
// every lookup is confined to ONE block's `editor` element — so these stay correct
// whatever the ids look like. They must never parse an id: the `clipId:wordId` shape is
// `clipWordId`'s business alone.

function findWordId(node: Node | null): string | null {
	const element = node instanceof Element ? node : node?.parentElement;
	return element?.closest<HTMLElement>("[data-word-id]")?.dataset.wordId ?? null;
}

function findCollapsedDeletionWordId(
	editor: HTMLElement,
	node: Node | null,
	offset: number,
	direction: "backward" | "forward",
	words: ClipWord[],
): string | null {
	// read the kept/skip state from the words array, not the
	// DOM's data-skip-id. The DOM may be lagging a render behind (its
	// skip id is only set on the next React commit), so a DOM check would
	// re-trim an already-trimmed word. The words array is the React state
	// captured at the call site — always current.
	const skippedIds = new Set(words.filter((w) => !w.kept).map((w) => w.id));

	const direct = closestWordElement(node);
	if (direct) {
		const textLength = node?.textContent?.length ?? 0;
		if (node?.nodeType === Node.TEXT_NODE) {
			if (direction === "backward" && offset <= 0) {
				// clicking at the start of a word normally deletes
				// the previous word, but when the previous word is already
				// trimmed, that would be a no-op. Fall back to the current
				// word so Backspace always does something.
				const prev = adjacentWordId(editor, direct, "backward");
				if (prev && !skippedIds.has(prev)) {
					return prev;
				}
				return direct.dataset.wordId ?? null;
			}
			if (direction === "forward" && offset >= textLength) {
				const next = adjacentWordId(editor, direct, "forward");
				if (next && !skippedIds.has(next)) {
					return next;
				}
				return direct.dataset.wordId ?? null;
			}
		}
		return direct.dataset.wordId ?? null;
	}
	if (!node) return null;
	const wordNodes = Array.from(editor.querySelectorAll<HTMLElement>("[data-word-id]"));
	if (wordNodes.length === 0) return null;
	const boundaryNode = node instanceof Element ? node : node.parentElement;
	if (!boundaryNode) return null;
	const childNodes = Array.from(boundaryNode.childNodes);

	// The caret sits BETWEEN words — which is where `restoreCaretBeforeWord` parks it after
	// every cut (`setStartBefore` collapses to (editor, index-of-word)), so this is the
	// state the user is in while holding Backspace. Walk outward in the direction of travel
	// and take the first word that is STILL KEPT.
	//
	// Skipping the already-trimmed ones is the whole point: a struck-through word has
	// nothing left to remove, so resolving to it made `skipWordRange` drop it as not-kept
	// and the keystroke did nothing at all. The user had to click somewhere else to carry
	// on cutting — right after a cut, since the caret is parked before the word that was
	// just removed. A previous guard here tried to special-case that by returning the
	// already-trimmed word it had just rejected, which is the no-op it meant to avoid (and
	// was byte-for-byte what the walk below already returned, so it never changed anything).
	const isKept = (wordId: string | null): wordId is string => !!wordId && !skippedIds.has(wordId);
	const candidates =
		direction === "backward" ? childNodes.slice(0, offset).reverse() : childNodes.slice(offset);
	for (const candidate of candidates) {
		const wordId = findWordId(candidate) ?? findDescendantWordId(candidate);
		if (isKept(wordId)) return wordId;
	}
	// Fallback for a caret in some wrapper node whose children aren't the word spans: locate
	// it by document order instead. Same rule — nearest kept word in the direction of travel.
	const range = globalThis.document.createRange();
	range.setStart(editor, 0);
	range.setEnd(node, clampRangeOffset(node, offset));
	const before: HTMLElement[] = [];
	const after: HTMLElement[] = [];
	for (const wordNode of wordNodes) {
		(range.comparePoint(wordNode, 0) <= 0 ? before : after).push(wordNode);
	}
	const pool = direction === "backward" ? [...before].reverse() : after;
	return pool.find((wordNode) => isKept(wordNode.dataset.wordId ?? null))?.dataset.wordId ?? null;
}

/**
 * Where a typed character goes: beside the word the caret was resting on, never inside it.
 *
 * A caret in the middle of a word anchors AFTER that word rather than splitting it in two —
 * a split would need two words where the transcript has one, and neither half would own the
 * audio any more. At the very start of the block there is nothing to sit after, so the
 * anchor is the first word and the new one lands before it.
 */
function findInsertionAnchor(
	editor: HTMLElement,
	node: Node | null,
	offset: number,
): { clipWordId: string; side: InsertSide } | null {
	const wordNodes = Array.from(editor.querySelectorAll<HTMLElement>("[data-word-id]"));
	if (wordNodes.length === 0 || !node) return null;

	const direct = closestWordElement(node);
	if (direct?.dataset.wordId) {
		const atStart = node.nodeType === Node.TEXT_NODE && offset <= 0;
		return { clipWordId: direct.dataset.wordId, side: atStart ? "before" : "after" };
	}

	// The caret is between the block's own children, and `offset` is a child index — the
	// same shape `findCollapsedDeletionWordId` reads when it resolves a cut. Walk back for
	// the word to sit after; if there is none, the caret is at the head of the stream and
	// the new word goes before the first word ahead of it.
	const childNodes = Array.from(node.childNodes);
	for (const candidate of childNodes.slice(0, clampRangeOffset(node, offset)).reverse()) {
		const wordId = findWordId(candidate) ?? findDescendantWordId(candidate);
		if (wordId) return { clipWordId: wordId, side: "after" };
	}
	for (const candidate of childNodes.slice(clampRangeOffset(node, offset))) {
		const wordId = findWordId(candidate) ?? findDescendantWordId(candidate);
		if (wordId) return { clipWordId: wordId, side: "before" };
	}
	const first = wordNodes[0];
	return first?.dataset.wordId ? { clipWordId: first.dataset.wordId, side: "before" } : null;
}

/**
 * Pull the DOM's answer back onto a word the TRANSCRIPT has.
 *
 * `[silence]` pills carry a `data-word-id` like everything else in the stream, but they are
 * pseudo-words `withSilenceGaps` invents per clip — there is nothing in `transcript.words`
 * for a new word to be inserted next to. So the anchor walks off a silence to the nearest
 * real word in the direction the caret was already facing, and only crosses to the other
 * side when that direction runs out of stream.
 */
function resolveInsertionAnchor(
	words: ClipWord[],
	clipWordId: string,
	side: InsertSide,
): { clipWordId: string; side: InsertSide } | null {
	const from = words.findIndex((w) => w.id === clipWordId);
	if (from < 0) return null;
	const real = (index: number) =>
		index >= 0 && index < words.length && !isSilenceWord(words[index].word);
	if (side === "after") {
		for (let i = from; i >= 0; i--) if (real(i)) return { clipWordId: words[i].id, side: "after" };
		for (let i = 0; i < words.length; i++) {
			if (real(i)) return { clipWordId: words[i].id, side: "before" };
		}
		return null;
	}
	for (let i = from; i < words.length; i++) {
		if (real(i)) return { clipWordId: words[i].id, side: "before" };
	}
	for (let i = words.length - 1; i >= 0; i--) {
		if (real(i)) return { clipWordId: words[i].id, side: "after" };
	}
	return null;
}

function findDescendantWordId(node: Node): string | null {
	if (node instanceof HTMLElement && node.dataset.wordId) {
		return node.dataset.wordId;
	}
	return node instanceof Element
		? (node.querySelector<HTMLElement>("[data-word-id]")?.dataset.wordId ?? null)
		: null;
}

function closestWordElement(node: Node | null): HTMLElement | null {
	const element = node instanceof Element ? node : node?.parentElement;
	return element?.closest<HTMLElement>("[data-word-id]") ?? null;
}

function adjacentWordId(
	editor: HTMLElement,
	wordElement: HTMLElement,
	direction: "backward" | "forward",
): string | null {
	const wordNodes = Array.from(editor.querySelectorAll<HTMLElement>("[data-word-id]"));
	const index = wordNodes.indexOf(wordElement);
	if (index < 0) return null;
	return wordNodes[index + (direction === "backward" ? -1 : 1)]?.dataset.wordId ?? null;
}

function clampRangeOffset(node: Node, offset: number): number {
	if (node.nodeType === Node.TEXT_NODE) {
		return Math.max(0, Math.min(offset, node.textContent?.length ?? 0));
	}
	return Math.max(0, Math.min(offset, node.childNodes.length));
}

function restoreCaretBeforeWord(editor: HTMLElement | null, wordId: string): void {
	const wordElement = editor?.querySelector<HTMLElement>(`[data-word-id="${wordId}"]`);
	if (!editor || !wordElement) return;
	editor.focus();
	const range = globalThis.document.createRange();
	range.setStartBefore(wordElement);
	range.collapse(true);
	const selection = globalThis.getSelection();
	selection?.removeAllRanges();
	selection?.addRange(range);
}

// Re-export AxcutWord type so the helpers above can be typed without
// pulling the schema into the helpers block.
export type { AxcutWord };
