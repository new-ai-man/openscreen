import { GripVertical } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Tooltip } from "@/components/ui/tooltip";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { useEditorDialogActions } from "@/contexts/EditorDialogsContext";
import { useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import { useCameraLookSync } from "@/hooks/useCameraLookSync";
import {
	AUDIO_ROW_EXPANSION_PX,
	computeAudioRowCount,
} from "@/lib/ai-edition/document/audioTracks";
import { createId } from "@/lib/ai-edition/document/ids";
import {
	documentAfterProbedDuration,
	PLACEHOLDER_DURATION_SEC,
} from "@/lib/ai-edition/document/timeline";
import {
	type InsertSide,
	insertDocumentWord,
	removeDocumentWords,
	setDocumentWordText,
} from "@/lib/ai-edition/document/transcript";
import { isModalOpen } from "@/lib/ai-edition/modalGuard";
import { findPresetMedia, isPresetSoundPath } from "@/lib/ai-edition/presetMedia";
import type {
	AxcutAudioTrack,
	AxcutClip,
	AxcutDocument,
	AxcutShaderEffectRange,
} from "@/lib/ai-edition/schema";
import { withPastedShaderEffect } from "@/lib/ai-edition/shaderEffects";
import { useMcpDocumentHost } from "@/lib/ai-edition/store/mcpDocumentHost";
import { saveWithDeadline, useProjectStore } from "@/lib/ai-edition/store/projectStore";
import {
	useAssetTranscriptions,
	useAutoTranscription,
	useTimelineTranscriptGate,
	useTranscriptionStore,
} from "@/lib/ai-edition/store/transcriptionStore";
import { useUndoRedoShortcuts } from "@/lib/ai-edition/store/undo";
import { future as redoStack, past as undoStack } from "@/lib/ai-edition/store/undoStack";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import { useChatPromptBus } from "@/lib/ai-edition/store/useChatPromptBus";
import { useSequentialTimelineOps } from "@/lib/ai-edition/store/useSequentialTimelineOps";
import { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { isGeneratedAssetId } from "@/lib/ai-edition/timeline/clip-parts";
import { mergeCloseCuts } from "@/lib/ai-edition/timeline/cut-breath";
import { readTrackScale } from "@/lib/ai-edition/timeline/displayPrefs";
import { newRegionDurationSec } from "@/lib/ai-edition/timeline/newRegionDuration";
import { REGION_ROW_STEP_PX } from "@/lib/ai-edition/timeline/regionTracks";
import {
	dropTrimPillsByIds,
	trimAppliesToClip,
	ventilateTimelineSpanToTrims,
} from "@/lib/ai-edition/timeline/trim-mapping";
import {
	locateVirtualPosition,
	totalVirtualDuration,
} from "@/lib/ai-edition/timeline/virtual-preview";
import { firstTimelineBusyView } from "@/lib/ai-edition/transcription/status";
import { programmeEndMsOf, screenDiagnostics } from "@/lib/ai-edition/voiceover/context";
import { buildVoiceoverSupplementPrompt } from "@/lib/ai-edition/voiceover/supplementPrompt";
import { matchesShortcut } from "@/lib/shortcuts";
import { nativeBridgeClient } from "@/native";
import type { AiEditionProjectSummary, AiEditionRecordingsDisposal } from "@/native/contracts";
import { resolveVisibleClips } from "@/native/sceneDescription";
import { useNativePlaybackSync } from "@/native/useNativePlaybackSync";
import { ExportDialog } from "./ExportDialog";
import { importProjectFile } from "./importProjectFile";
import { insertionsEnabled } from "./insertionsEnabled";
import { ChatStripPanel } from "./LeftPanel";
import { ManageRecordingsModal } from "./ManageRecordingsModal";
import {
	EditClipModal,
	NewProjectModal,
	OpenProjectModal,
	RecordAgainConfirmModal,
	type StartingPoint,
	UnsavedChangesModal,
	type UnsavedChoice,
} from "./Modals";
import { Preview } from "./Preview";
import {
	deferPendingRecordingMetadata,
	importPendingRecording,
	isSeedingPendingRecording,
	maybeSaveFreshRecordingAutoZooms,
} from "./recordingImport";
import { AddAudioLayerDialog } from "./v4/AddAudioLayerDialog";
import v4 from "./v4/EditorShellV4.module.css";
import { EditorTopBar } from "./v4/EditorTopBar";
import { type Facet, FloatingInspector } from "./v4/FloatingInspector";
import { insertionIndexForTime } from "./v4/mediaPlacement";
import { PreviewHeader } from "./v4/PreviewHeader";
import { V4Timeline } from "./v4/V4Timeline";
import { AppendRecordingButton } from "./voiceover/AppendRecordingButton";
import { ScreenClipRail } from "./voiceover/ScreenClipRail";

interface SeekTarget {
	timeSec: number;
	isSource?: boolean;
	requestId: number;
	preservePlayback?: boolean;
}

/**
 * Renders nothing. Exists purely so the per-frame `currentTimeSec` subscription
 * that feeds the native transport lives in a LEAF instead of in the shell.
 *
 * `currentTimeSec` is rewritten on every animation frame during playback
 * (VirtualPreview's rAF tick → onTimeChange → setCurrentTime). Reading it
 * directly in NewEditorShell re-rendered the entire editor — timeline, clips,
 * waveforms, inspector, preview — 60×/s, which is what made the playhead and
 * the transcript cue point stutter: the whole tree had to commit before the
 * playhead's own DOM node moved. Everything that genuinely needs the live
 * playhead now subscribes to it where it is actually rendered (PlayheadOverlay,
 * TransportBar, Preview, TranscriptPane, NativeCompositorOverlay, and this
 * component); the shell itself reads it imperatively via getState() in the
 * handlers that need it. The store write cadence is unchanged — `currentTimeSec`
 * is still the source of truth, still updated every frame.
 */
// Stable empty list: a fresh `[]` each render would churn the preview's audio
// element set on every playhead tick.
const NO_AUDIO_TRACKS: AxcutAudioTrack[] = [];

function NativePlaybackSync({
	visibleClips,
	clips,
	playUneditedTimeline,
}: {
	visibleClips: AxcutClip[];
	clips: AxcutClip[];
	playUneditedTimeline: boolean;
}) {
	const playing = useProjectStore((s) => s.playing);
	const currentTimeSec = useProjectStore((s) => s.currentTimeSec);
	// The native stream follows the edited timeline except while a voiceover records.
	// `currentTimeSec` always stays on the raw ruler, including during playback.
	useNativePlaybackSync(
		playing,
		currentTimeSec,
		playUneditedTimeline ? clips : visibleClips,
		clips,
	);
	return null;
}

export const DEFAULT_TIMELINE_HEIGHT_PX = 392;
export const MIN_TIMELINE_HEIGHT_PX = 160;
export const MAX_TIMELINE_HEIGHT_PX = 560;

export const DEFAULT_CHAT_WIDTH_PX = 336;
export const MIN_CHAT_WIDTH_PX = 280;
export const MAX_CHAT_WIDTH_PX = 560;
export const MIN_INSPECTOR_WIDTH_PX = 300;
export const MAX_INSPECTOR_WIDTH_PX = 560;
const CHAT_WIDTH_STORAGE_KEY = "os-editor-chat-width";
const CHAT_FULL_HEIGHT_STORAGE_KEY = "os-editor-chat-full-height";
const INSPECTOR_WIDTH_STORAGE_KEY = "os-editor-inspector-width";
const PANEL_ORDER_STORAGE_KEY = "os-editor-panel-order";
// Read from the previous two-side docking build so an already-saved layout carries over.
const LEGACY_INSPECTOR_SIDE_STORAGE_KEY = "os-editor-inspector-side";
type DockSide = "left" | "right";
type DockPanel = "inspector" | "preview" | "chat";
const DEFAULT_PANEL_ORDER: DockPanel[] = ["inspector", "preview", "chat"];
const PANEL_ORDER_FALLBACK: DockPanel[] = ["chat", "preview", "inspector"];

function readStoredPanelOrder(): DockPanel[] {
	try {
		const raw = localStorage.getItem(PANEL_ORDER_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as unknown;
			if (
				Array.isArray(parsed) &&
				parsed.length === DEFAULT_PANEL_ORDER.length &&
				new Set(parsed).size === DEFAULT_PANEL_ORDER.length &&
				DEFAULT_PANEL_ORDER.every((id) => parsed.includes(id))
			) {
				return parsed as DockPanel[];
			}
		}
	} catch {
		/* ignore malformed stored layout */
	}
	if (localStorage.getItem(LEGACY_INSPECTOR_SIDE_STORAGE_KEY) === "right") {
		return [...PANEL_ORDER_FALLBACK];
	}
	return [...DEFAULT_PANEL_ORDER];
}
/** Stage width kept clear for the video preview (plus its 16px right inset) while the inspector
 *  is resized — the panel is an overlay, so without a cap it would squeeze the preview to nothing. */
const MIN_PREVIEW_STAGE_ROOM_PX = 320;
const INSPECTOR_COLUMN_RAIL_PX = 48;
const TIMELINE_HEIGHT_V3_MIGRATED_KEY = "os-editor-timeline-height-v3";

/**
 * What one `loadedmetadata` event does, from the front of the write queue.
 *
 * Exported because it is only reachable from outside the component: the event
 * arrives through Preview, PreviewCanvas, VirtualPreview and a real `<video>`
 * decoding real media, which no test environment here provides. The decision
 * itself lives in `documentAfterProbedDuration`, and is tested next to it.
 *
 * Every store read is at call time, not from a closure. By the time this runs the
 * document may have moved on, and `originatingProjectId` is what says whether it
 * moved to a different project.
 */
export async function runLoadedMetadataWrite(
	durationSec: number,
	assetId: string,
	originatingProjectId: string | undefined,
	deps: {
		/** Defaults to the real auto-zoom pass; injected in tests. */
		autoZoom?: (document: AxcutDocument) => Promise<unknown>;
		saveTimeoutMs?: number;
	} = {},
): Promise<void> {
	// ponytail: WebM recordings from MediaRecorder report NaN/Infinity until the
	// main-process EBML fix lands. Seed against a placeholder so the timeline never
	// gets stuck empty; `documentAfterProbedDuration` is what refuses to write it over
	// a length something already measured. Auto-zoom is not fooled by it either --
	// `hasProbedDurationForPendingAsset` asks the CLIPS, not the asset, and a clip
	// still sitting at the placeholder reads as waiting.
	const finite = Number.isFinite(durationSec) && durationSec > 0;
	const knownSec = finite ? durationSec : PLACEHOLDER_DURATION_SEC;
	const state = useProjectStore.getState();
	if (isSeedingPendingRecording(state.document, assetId)) {
		// Do not write against the pre-seed document. A finite measurement is parked
		// for the import to fold into its seed (and replayed if it lands mid-save);
		// provisional metadata is already covered by the native duration/placeholder.
		if (finite) deferPendingRecordingMetadata(durationSec, assetId, originatingProjectId);
		return;
	}
	// The placeholder exists so the FIRST clip is not empty, nothing more. Once a
	// timeline is there, a length nothing measured has nothing to fold in -- and
	// re-applying it to a clip already sitting at it means a `history: false` write on
	// every metadata event for the same unmeasured take.
	const next =
		finite || state.document?.timeline.clips.length === 0
			? documentAfterProbedDuration(state.document, assetId, knownSec, originatingProjectId)
			: null;
	if (next) {
		// `history: false`: this is the probed duration being folded into the document
		// on load, not something the user did — an undo landing on it would empty their
		// timeline. Auto-zoom below is a later, undoable suggestion.
		//
		// Awaited so the queue can serialise it, but bounded: `saveDocument` awaits the
		// bridge with no deadline of its own and never rejects, so a main process that
		// stops answering would hold this queue slot — and every edit behind it — for
		// the life of the renderer. The abandoned write is safe to let go of.
		await saveWithDeadline(state.saveDocument(next, { history: false }), deps.saveTimeoutMs);
	}
	// Re-checked rather than assumed: the await above is exactly when a project
	// switch lands, and the check inside the decision spoke only for the document as
	// it was before it. Handing the auto-zoom pass another project's document would
	// not write zooms into it — `canApplyFreshRecordingAutoZooms` refuses a document
	// that does not hold the pending recording — but the passes before that check DO
	// clear the pending flag on what they are given, so the take that was actually
	// imported would silently lose its auto-zoom. A closed project ends the step for
	// the same reason: there is nothing left this event belongs to.
	const settled = useProjectStore.getState().document;
	if (!settled || settled.project.id !== originatingProjectId) return;
	// A document with no assets has no take to suggest zooms for. The auto-zoom pass
	// would refuse it anyway; not calling it keeps "nothing to do" meaning nothing.
	if (settled.assets.length === 0) return;
	await (deps.autoZoom ?? maybeSaveFreshRecordingAutoZooms)(settled);
}

/**
 * While a splitter drag is in flight the pointer leaves the 8px handle at once.
 * Pin the resize cursor and suppress text selection on the document so the drag
 * keeps feeling continuous over the preview, inspector and timeline.
 */
function lockDragCursor(cursor: "col-resize" | "row-resize" | "grabbing"): () => void {
	const previousCursor = document.body.style.cursor;
	const previousUserSelect = document.body.style.userSelect;
	document.body.style.cursor = cursor;
	document.body.style.userSelect = "none";
	return () => {
		document.body.style.cursor = previousCursor;
		document.body.style.userSelect = previousUserSelect;
	};
}

/** Bounding box of the upper dock row. In full-height mode `.body` is `display: contents`
 *  and has no box of its own, so fall back to the union of its non-chat panel children. */
function measureDockArea(body: HTMLElement): DOMRect | null {
	const direct = body.getBoundingClientRect();
	if (direct.width > 0 && direct.height > 0) return direct;
	let left = Number.POSITIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (const child of Array.from(body.children)) {
		if (!(child instanceof HTMLElement) || child.dataset.chatPanel === "true") continue;
		const rect = child.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) continue;
		left = Math.min(left, rect.left);
		top = Math.min(top, rect.top);
		right = Math.max(right, rect.right);
		bottom = Math.max(bottom, rect.bottom);
	}
	if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
	return {
		left,
		top,
		right,
		bottom,
		width: right - left,
		height: bottom - top,
		x: left,
		y: top,
		toJSON: () => ({}),
	} as DOMRect;
}

export function NewEditorShell() {
	const te = useScopedT("editor");
	const ts = useScopedT("settings");
	useMcpDocumentHost();
	useCameraLookSync();
	const document = useProjectStore((s) => s.document);
	const projectId = useProjectStore((s) => s.projectId);
	const dirty = useProjectStore((s) => s.dirty);
	const createProject = useProjectStore((s) => s.createProject);
	const setCurrentTime = useProjectStore((s) => s.setCurrentTime);
	const setSourceDuration = useProjectStore((s) => s.setSourceDuration);
	const loadProject = useProjectStore((s) => s.loadProject);
	const saveDocument = useProjectStore((s) => s.saveDocument);
	// Single source of truth for transport state (was local useState here AND, separately
	// and unused, in VirtualPreview — two copies independently wired to the same <video>
	// events could disagree, see the "stops at clip end" fix history). Anything that needs
	// to know or drive playback reads/writes this store field now, not a component-local copy.
	const playing = useProjectStore((s) => s.playing);
	const setPlaying = useProjectStore((s) => s.setPlaying);

	const [seekTarget, setSeekTarget] = useState<SeekTarget | null>(null);
	const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
	// Electron opens the editor while the just-finished take is still being imported (or the
	// last project loaded). Hold a loading screen until that work settles so the shell never
	// flashes an empty workspace and fills in late. Browser/test mocks without the bridge
	// session IPC skip the gate.
	const [booting, setBooting] = useState(
		() => typeof window.electronAPI?.getCurrentRecordingSession === "function",
	);
	const voiceoverPausedRef = useRef(false);
	const voiceoverSeekEpochRef = useRef(0);
	const voiceoverActiveRef = useRef(false);
	const voiceoverSessionRef = useRef(0);
	const cancelPendingPlaybackRef = useRef<(() => void) | null>(null);
	// v4 shell: a collapsible agent (chat) column and a floating facet inspector over
	// the stage (media library first, then the edit facets).
	const [chatOpen, setChatOpen] = useState(
		() => new URLSearchParams(window.location.search).get("chat") !== "0",
	);
	// Full-height chat turns the AI panel into a true sidebar that spans the workspace and
	// the timeline footer, so the bottom action bar stops at the sidebar's edge.
	const [chatFullHeight, setChatFullHeight] = useState(
		() => localStorage.getItem(CHAT_FULL_HEIGHT_STORAGE_KEY) === "true",
	);
	const toggleChatFullHeight = useCallback(() => {
		setChatFullHeight((prev) => {
			const next = !prev;
			localStorage.setItem(CHAT_FULL_HEIGHT_STORAGE_KEY, String(next));
			return next;
		});
	}, []);
	const pendingChatPrompt = useChatPromptBus((s) => s.pending);
	useEffect(() => {
		if (pendingChatPrompt && !chatOpen) {
			setChatOpen(true);
		}
	}, [pendingChatPrompt, chatOpen]);
	const stageRef = useRef<HTMLElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const [chatWidthPx, setChatWidthPx] = useState(() => {
		const raw = Number(localStorage.getItem(CHAT_WIDTH_STORAGE_KEY));
		if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_CHAT_WIDTH_PX;
		return Math.min(MAX_CHAT_WIDTH_PX, Math.max(MIN_CHAT_WIDTH_PX, raw));
	});
	// Null keeps the CSS default (clamp(300px, 22cqw, 380px)) until the user drags the divider.
	const [inspectorWidthPx, setInspectorWidthPx] = useState<number | null>(() => {
		const raw = Number(localStorage.getItem(INSPECTOR_WIDTH_STORAGE_KEY));
		if (!Number.isFinite(raw) || raw <= 0) return null;
		return Math.min(MAX_INSPECTOR_WIDTH_PX, Math.max(MIN_INSPECTOR_WIDTH_PX, raw));
	});
	// Docking layout for the three upper panels. `panelOrder` is the persisted left-to-right
	// order; while chat is closed it is filtered out of the visible row. Swapping any two panels
	// swaps their slots, and the preview stays the flexible column wherever it lands. When chat is
	// a full-height sidebar it leaves the upper row, so only inspector and preview dock together.
	const [panelOrder, setPanelOrder] = useState<DockPanel[]>(readStoredPanelOrder);
	const visiblePanels = useMemo(
		() => (chatOpen ? panelOrder : panelOrder.filter((panel) => panel !== "chat")),
		[panelOrder, chatOpen],
	);
	const chatIsSidebar = chatOpen && chatFullHeight;
	// "left" / "right" here means which side of the preview the panel sits on: the panel's pane
	// and resize handle face the preview from that side, even when the panel is in the middle.
	const inspectorSide: DockSide =
		visiblePanels.indexOf("inspector") < visiblePanels.indexOf("preview") ? "left" : "right";
	const chatSide: DockSide =
		visiblePanels.indexOf("chat") >= 0 &&
		visiblePanels.indexOf("chat") < visiblePanels.indexOf("preview")
			? "left"
			: "right";
	// A full-height chat is always a sidebar on the outer edge nearest its inline side, so it
	// leaves the inline dock row and the remaining panels keep their relative order.
	const layoutPanels = useMemo(() => {
		if (!chatIsSidebar) return visiblePanels;
		const others = visiblePanels.filter((panel) => panel !== "chat");
		return chatSide === "left"
			? (["chat", ...others] as DockPanel[])
			: ([...others, "chat"] as DockPanel[]);
	}, [chatIsSidebar, visiblePanels, chatSide]);
	const bodyPanels = useMemo(
		() => (chatIsSidebar ? layoutPanels.filter((panel) => panel !== "chat") : layoutPanels),
		[chatIsSidebar, layoutPanels],
	);
	const previewSlot = layoutPanels.indexOf("preview");
	const inspectorSlot = layoutPanels.indexOf("inspector");
	const chatSlot = layoutPanels.indexOf("chat");
	const previewBodySlot = bodyPanels.indexOf("preview");
	const inspectorBodySlot = bodyPanels.indexOf("inspector");
	const applyPanelOrder = useCallback((next: DockPanel[]) => {
		setPanelOrder(next);
		localStorage.setItem(PANEL_ORDER_STORAGE_KEY, JSON.stringify(next));
	}, []);
	// Pointer-driven docking drag. The overlay is purely visual; the pending panel and pointer
	// target slot live in a ref so window-level move/up handlers always see the latest drag.
	const [dockDrag, setDockDrag] = useState<{ panel: DockPanel; target: number | null } | null>(
		null,
	);
	const dockDragRef = useRef<{ panel: DockPanel; target: number | null } | null>(null);
	const [timelineBaseHeightPx, setTimelineBaseHeightPx] = useState(() => {
		const raw = localStorage.getItem("os-editor-timeline-height");
		const val = raw ? Number(raw) : 0;
		// v3 migration: the previous release compacted the timeline to 208px and hid empty
		// lanes, which collapsed the per-type tracks. Put installs it left on that compact
		// height (or on the older 308/344 defaults) back on the full-height default once;
		// deliberate custom sizes outside that band are kept.
		if (!localStorage.getItem(TIMELINE_HEIGHT_V3_MIGRATED_KEY)) {
			localStorage.setItem(TIMELINE_HEIGHT_V3_MIGRATED_KEY, "true");
			if (!raw || !Number.isFinite(val) || val === 208 || val === 308 || val === 344) {
				localStorage.setItem("os-editor-timeline-height", String(DEFAULT_TIMELINE_HEIGHT_PX));
				return DEFAULT_TIMELINE_HEIGHT_PX;
			}
		}
		if (!val) {
			return DEFAULT_TIMELINE_HEIGHT_PX;
		}
		return Math.min(MAX_TIMELINE_HEIGHT_PX, Math.max(MIN_TIMELINE_HEIGHT_PX, val));
	});

	// The timeline height automatically expands by AUDIO_ROW_EXPANSION_PX (+29px)
	// whenever the project transitions between 1 and 2 stacked audio rows (e.g. voiceover + music).
	const audioRowCount = useMemo(
		() => computeAudioRowCount(document?.audioTracks ?? []),
		[document?.audioTracks],
	);
	// Track-height multiplier owned by the timeline's display popover; published back
	// so the auto-fit row expansion below scales with the rendered rows.
	const [trackScale, setTrackScale] = useState(readTrackScale);
	const extraAudioHeightPx = Math.max(0, audioRowCount - 1) * AUDIO_ROW_EXPANSION_PX * trackScale;
	// The rendered merged visual lane (annotations + spotlight/blur + effects) reports
	// its live row count, including a drag preview.
	const [visualRowCount, setVisualRowCount] = useState(1);
	const extraVisualHeightPx = Math.max(0, visualRowCount - 1) * REGION_ROW_STEP_PX * trackScale;
	// The visual lane is always present: 24px lane + 5px margin, plus extra stacked rows.
	// Keeping this baseline reserved preserves the saved/default timeline height.
	const extraVisualBaseHeightPx = 29;
	const extraLaneHeightPx = extraAudioHeightPx + extraVisualBaseHeightPx + extraVisualHeightPx;
	const timelineHeightPx = Math.min(
		MAX_TIMELINE_HEIGHT_PX,
		Math.max(MIN_TIMELINE_HEIGHT_PX, timelineBaseHeightPx + extraLaneHeightPx),
	);
	const [inspectorOpen, setInspectorOpen] = useState(true);
	const [facet, setFacet] = useState<Facet>("media");
	const [openProjectOpen, setOpenProjectOpen] = useState(false);
	const [manageRecordingsOpen, setManageRecordingsOpen] = useState(false);
	const [newProjectOpen, setNewProjectOpen] = useState(false);
	// Crop + trim in/out both live in EditClipModal now (per-clip), reachable
	// from the timeline (double-click / pencil icon) and the inspector's
	// "Edit clip" rail button — a single shell-level instance instead of one
	// mounted per trigger site.
	const [editClipTarget, setEditClipTarget] = useState<AxcutClip | null>(null);
	const [exportOpen, setExportOpen] = useState(false);
	const [unsavedPrompt, setUnsavedPrompt] = useState<{
		action: "close" | "new" | "open" | "record" | "home";
		resolve: (choice: UnsavedChoice) => void;
	} | null>(null);
	const unsavedPromptRef = useRef<typeof unsavedPrompt>(null);
	const { shortcuts, isMac, openConfig: openShortcutsConfig } = useShortcuts();
	// The actions half of the dialog context, not the section: this component only ever *opens*
	// one, and subscribing it to the open state would re-render the whole editor — timeline,
	// preview, transport — twice per dialog interaction. Whether a dialog is open is a question
	// for `isModalOpen`, which answers for every modal rather than for this context's one.
	const { openDialog } = useEditorDialogActions();
	// Transcription is local and every transcript-driven feature (Smart cuts,
	// captions, the transcript pane) needs one, so the editor produces them by
	// itself instead of waiting for the user to find the button. This hook is
	// the ONLY place the background pass is driven from — see transcriptionStore.
	useAutoTranscription();
	const requestTimelineTranscripts = useTranscriptionStore((s) => s.requestTimelineTranscripts);
	// Resolved over the assets the TIMELINE plays, not over the primary asset: in
	// a recording project the primary asset is the screen capture, which is
	// routinely silent, and keying the transcript pane off it made the pane claim
	// "no audio track" for a project whose actual footage was mid-transcription.
	const transcriptGate = useTimelineTranscriptGate();
	// Per asset, for the transcript pane: only the block whose transcript is
	// actually being rewritten goes read-only. The gate answers "may a
	// transcript-dependent ACTION run?", which is a different question.
	const transcriptions = useAssetTranscriptions();
	const busyAssetIds = useMemo(
		() =>
			Object.values(transcriptions)
				.filter((v) => v.status === "running" || v.status === "queued")
				.map((v) => v.assetId),
		[transcriptions],
	);
	// For the pane-level busy label: timeline-scoped like the gate, so an
	// off-timeline job cannot relabel controls the gate keeps enabled.
	const timelineBusyView = useMemo(
		() => firstTimelineBusyView(document, transcriptions),
		[document, transcriptions],
	);
	const tl = useTimeline();
	const captions = useCaptions();
	const [selectedCaptionId, setSelectedCaptionId] = useState<string | null>(null);
	useEffect(() => {
		if (selectedCaptionId && !captions.cues.some((cue) => cue.id === selectedCaptionId)) {
			setSelectedCaptionId(null);
		}
	}, [captions.cues, selectedCaptionId]);
	useEffect(() => {
		if (selectedCaptionId && (tl.selection || tl.clipSelection || tl.selectedAudioTrackId)) {
			setSelectedCaptionId(null);
		}
	}, [selectedCaptionId, tl.selection, tl.clipSelection, tl.selectedAudioTrackId]);
	const handleSelectCaption = useCallback(
		(id: string | null) => {
			setSelectedCaptionId(id);
			if (!id) return;
			tl.clearSelection();
			setFacet("transcript");
			setInspectorOpen(true);
		},
		[tl],
	);
	// An undo only puts the restored document back in the store and marks it dirty,
	// so without this the reverted state never reached disk: close the window and the
	// edit the user just undid came back. `history: false` is load-bearing — a
	// recording save here would push the restored document straight back onto the
	// stack and clear the redo the undo had just created.
	const { runUndo, runRedo } = useUndoRedoShortcuts(() => {
		const doc = useProjectStore.getState().document;
		if (doc) void useProjectStore.getState().saveDocument(doc, { history: false });
	});
	const [copiedClipId, setCopiedClipId] = useState<string | null>(null);
	const [projectSummaries, setProjectSummaries] = useState<AiEditionProjectSummary[]>([]);
	const seekSeqRef = useRef(0);
	const initRef = useRef(false);

	// Dev-only: expose the project store so the browser preview harness can
	// seed a populated document for design QA. Tree-shaken out of prod builds.
	if (import.meta.env.DEV) {
		(window as unknown as { __osProjectStore?: typeof useProjectStore }).__osProjectStore =
			useProjectStore;
	}

	// ponytail: serialise timeline-edit saves so two rapid Backspaces
	// don't race each other's save and overwrite one another in the
	// store. The hook reads the doc inside the chain (after awaiting the
	// previous save) — see its source for the race this fixes.
	// Only `enqueue` now: the two trim handlers were the last callers of `apply`, and both
	// read the document inside the chain so a cut cannot be overwritten by a word edit
	// landing between the read and the save. The `add_trim_range` / `remove_trim_range` ops
	// stay for the agent, which addresses clips rather than moments.
	const { enqueue: enqueueTimelineWrite } = useSequentialTimelineOps({
		fallbackDocument: document,
		saveDocument,
	});

	const promptUnsaved = useCallback(
		(action: "close" | "new" | "open" | "record" | "home"): Promise<UnsavedChoice> => {
			// A native close can supersede an Open/New prompt, including its pending Save.
			// Settle that request before replacing the only dialog/resolver slot.
			unsavedPromptRef.current?.resolve("cancel");
			unsavedPromptRef.current = null;
			if (!useProjectStore.getState().dirty) {
				setUnsavedPrompt(null);
				return Promise.resolve("discard");
			}
			return new Promise<UnsavedChoice>((resolve) => {
				const prompt = { action, resolve };
				unsavedPromptRef.current = prompt;
				setUnsavedPrompt(prompt);
			});
		},
		[],
	);

	const [recordAgainConfirmOpen, setRecordAgainConfirmOpen] = useState(false);

	const handleRecordAgain = useCallback(() => {
		setRecordAgainConfirmOpen(true);
	}, []);

	const handleConfirmRecordAgain = useCallback(async () => {
		setRecordAgainConfirmOpen(false);
		if ((await promptUnsaved("record")) === "cancel") return;
		void window.electronAPI?.startNewRecording?.().catch((err) => {
			console.warn("[editor] failed to start a new recording:", err);
		});
	}, [promptUnsaved]);

	const handleGoHome = useCallback(async () => {
		if ((await promptUnsaved("home")) === "cancel") return;
		try {
			await window.electronAPI?.switchToHome?.();
		} catch (err) {
			console.warn("[editor] failed to switch to home:", err);
		}
	}, [promptUnsaved]);
	const projectRequestPendingRef = useRef(false);
	const requestProjectDialog = useCallback(
		async (action: "new" | "open") => {
			if (projectRequestPendingRef.current || isModalOpen()) return;
			projectRequestPendingRef.current = true;
			try {
				if ((await promptUnsaved(action)) === "cancel") return;
				// The prompt's Save action already waits for persistence and cancels on failure.
				if (action === "new") setNewProjectOpen(true);
				else setOpenProjectOpen(true);
			} finally {
				projectRequestPendingRef.current = false;
			}
		},
		[promptUnsaved],
	);

	const primaryAssetPath =
		document?.assets.find((a) => a.id === document.project.primaryAssetId)?.originalPath ?? null;
	void primaryAssetPath;
	const clips: AxcutClip[] = document?.timeline.clips ?? [];
	const visibleClips = useMemo(() => (document ? resolveVisibleClips(document) : []), [document]);
	const hasProject = Boolean(document);
	const hasAsset = projectId !== null && (document?.assets.length ?? 0) > 0;
	const project = document?.project
		? {
				id: document.project.id,
				title: document.project.title,
				updatedAt: new Date().toISOString(),
			}
		: null;

	// refresh project list when the Open Project modal is open
	useEffect(() => {
		if (!openProjectOpen) return;
		void (async () => {
			try {
				const next = await nativeBridgeClient.aiEdition.listProjects();
				setProjectSummaries(next);
			} catch {
				// ponytail: silent
			}
		})();
	}, [openProjectOpen]);

	// Auto-load project recording session on mount
	useEffect(() => {
		if (initRef.current) return;
		initRef.current = true;
		void (async () => {
			if (!window.electronAPI) {
				setBooting(false);
				return;
			}
			try {
				try {
					if (await importPendingRecording((warning) => toast.warning(warning))) {
						toast.success("Recording added to a new project");
						return;
					}
				} catch (err) {
					toast.error("Could not auto-create project from recording", {
						description: err instanceof Error ? err.message : String(err),
					});
					return;
				}
				// The launch panel can ask for a particular recent project to be opened.
				const requestedProjectId = new URLSearchParams(window.location.search).get("projectId");
				const requestedPrompt = new URLSearchParams(window.location.search).get("prompt");
				// ponytail: no recording waiting — restore the user's most recent
				// project. The browser-shim's listProjects returns the seeded
				// `browser-shim-projects` entries, so e2e tests can land directly in a
				// populated editor; for real Electron users this is the expected "open
				// last project on launch" UX — and, now that the recording hand-off is
				// consumed on import, it is also what reopening the editor after a
				// recording lands on: the project that recording went into, settings and
				// all, instead of a second project on the same file.
				try {
					// A projectId in the URL already names the project (the launch panel card or
					// "Open project" passed it): load it directly instead of round-tripping through
					// the full project list first, which made the editor wait on an extra IPC and
					// a directory scan before anything could render.
					let targetId = requestedProjectId ?? undefined;
					if (!targetId) {
						const projects = await nativeBridgeClient.aiEdition.listProjects();
						targetId = projects[0]?.id;
					}
					if (targetId) {
						console.info("[editor] auto-loading project", targetId);
						await loadProject(targetId);
						if (requestedPrompt) {
							useChatPromptBus.getState().submit(requestedPrompt, targetId);
						}
						const state = useProjectStore.getState();
						console.info(
							"[editor] post-loadProject status=",
							state.status,
							"error=",
							JSON.stringify(state.error),
							"doc=",
							state.document ? "loaded" : "null",
						);
					}
				} catch (e) {
					console.warn("[editor] auto-load failed", e);
				}
			} finally {
				setBooting(false);
			}
		})();
	}, [loadProject]);

	// Warn on close when dirty
	useEffect(() => {
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (useProjectStore.getState().dirty) {
				e.preventDefault();
				e.returnValue = "";
			}
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, []);

	// Electron close interception
	useEffect(() => {
		if (!window.electronAPI) return;

		// 1. Sync dirty state to Electron main process
		window.electronAPI.setHasUnsavedChanges(dirty);
	}, [dirty]);

	useEffect(() => {
		if (!window.electronAPI) return;

		// 2. Handle request-close-confirm from Electron
		const unsubCloseConfirm = window.electronAPI.onRequestCloseConfirm(() => {
			void (async () => {
				const choice = await promptUnsaved("close");
				if (choice === "discard") {
					window.electronAPI.sendCloseConfirmResponse("discard");
				} else if (choice === "save") {
					window.electronAPI.sendCloseConfirmResponse("save");
				} else {
					window.electronAPI.sendCloseConfirmResponse("cancel");
				}
			})();
		});

		// 3. Handle request-save-before-close from Electron
		const unsubSaveBeforeClose = window.electronAPI.onRequestSaveBeforeClose(async () => {
			const doc = useProjectStore.getState().document;
			// The store already toasted the reason; answering false is what keeps the
			// window open on top of it.
			if (doc) return await saveDocument(doc, { history: true });
			return true;
		});

		return () => {
			unsubCloseConfirm?.();
			unsubSaveBeforeClose?.();
		};
	}, [promptUnsaved, saveDocument]);

	const videoSources = useMemo(() => {
		if (!document) return [];
		// Every asset, insertions included — an insertion is a clip on an asset with a real
		// path. A file the save has not written yet simply fails to load, and the player
		// reports it the way it reports any unreadable source: the edit stands, the picture
		// catches up on the next save.
		return document.assets.map((asset) => ({
			id: asset.id,
			filePath: /^(https?|blob|data):/.test(asset.originalPath) ? undefined : asset.originalPath,
			// Real Electron assets are filesystem paths and go through toFileUrl.
			// In the browser preview an asset can already point at an http(s)/
			// blob/data URL served by Vite; toFileUrl would mangle those into a
			// broken file:// URL, so pass web URLs through untouched.
			src: /^(https?|blob|data):/.test(asset.originalPath)
				? asset.originalPath
				: toFileUrl(asset.originalPath),
			label: asset.label,
		}));
	}, [document]);

	const handleLoadedMetadata = useCallback(
		(durationSec: number, assetId: string) => {
			setSourceDuration(
				Number.isFinite(durationSec) && durationSec > 0 ? durationSec : PLACEHOLDER_DURATION_SEC,
			);
			// Read before queueing: this is the project the event belongs to.
			const originatingProjectId = useProjectStore.getState().document?.project.id;
			// On the shared write queue, and reading the document inside it. Folding a
			// probed duration in is a read-modify-write of the whole document, which is
			// what `useSequentialTimelineOps` exists for -- its header says anything that
			// reads the doc and saves it back belongs there. Off the queue, `getState()`
			// returns the PRE-edit document while a user's save is still in flight (the
			// store is only written once the bridge answers), and the full snapshot built
			// from it lands after theirs and takes their edit with it.
			//
			// The auto-zoom pass goes on the same queued task rather than after it, so a
			// fresh take's suggestions are serialised against user edits too.
			void enqueueTimelineWrite(() =>
				runLoadedMetadataWrite(durationSec, assetId, originatingProjectId),
			);
		},
		[setSourceDuration, enqueueTimelineWrite],
	);

	const canSeek = useCallback(() => !voiceoverPausedRef.current, []);
	/** Seek the preview unless a paused take owns its current picture. */
	const handleSeek = useCallback(
		(timeSec: number, preservePlayback?: boolean) => {
			// A paused take must resume against the same picture, not a scrubbed-to position.
			if (!canSeek()) return;
			setCurrentTime(timeSec);
			setSeekTarget({
				timeSec,
				isSource: false,
				requestId: ++seekSeqRef.current,
				// The preview owns queued playback while another source loads. Its new
				// video is initially paused, so the store is not the scrub's intent.
				preservePlayback,
			});
		},
		[setCurrentTime, canSeek],
	);

	const handleTimeChange = useCallback(
		(timeSec: number) => {
			setCurrentTime(timeSec);
		},
		[setCurrentTime],
	);

	// Same race as `useSequentialTimelineOps` — see that file's header. `insertClipAt` is a
	// read-modify-write of the whole document, so two adds in flight at once both read the
	// pre-insert doc and the second `saveDocument` clobbers the first, silently dropping a
	// clip. Two adds is one double-click on **Add to timeline** (the button has no pending
	// state) or two quick drags.
	//
	// It goes on that hook's queue rather than one of its own: a second queue serialises
	// adds against adds and nothing else, so an add still clobbers a trim landing at the
	// same moment. It can't route through `apply()` — inserting a clip is not an
	// AxcutTimelineOperation, it carries its own background duration probe — hence
	// `enqueue`, which is the same chain without that constraint.
	//
	// The append index is read INSIDE the chain for the same reason the doc is: off the
	// closure, `clips.length` stays frozen at the last render, so the second add lands
	// before the first instead of after it.
	const placeAssetOnTimeline = useCallback(
		async (assetId: string, timelineSec?: number) => {
			const doc = useProjectStore.getState().document;
			const asset = doc?.assets.find((a) => a.id === assetId);
			if (!doc || !asset) return;
			// An audio asset has no video, so it must never become a clip (issue
			// #350) — it goes on the audio lane as a track. Adding it "to the
			// timeline" reuses its existing track if it already has one (importing
			// already placed one) so the same file can't stack up duplicate lanes.
			if (asset.kind === "audio") {
				if (doc.audioTracks.some((t) => t.assetId === assetId)) return;
				const options = isPresetSoundPath(asset.originalPath)
					? { kind: "voiceover" as const }
					: undefined;
				await tl.addAudioTrack(assetId, timelineSec, options);
				return;
			}
			const at =
				timelineSec == null
					? doc.timeline.clips.length
					: insertionIndexForTime(doc.timeline.clips, timelineSec);
			await tl.insertClipAt(assetId, at);
		},
		[tl],
	);

	const handleDropAsset = useCallback(
		(assetId: string, timelineSec?: number) =>
			enqueueTimelineWrite(() => placeAssetOnTimeline(assetId, timelineSec)).catch((error) => {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: error instanceof Error ? error.message : String(error),
				});
				throw error;
			}),
		[placeAssetOnTimeline, te, enqueueTimelineWrite],
	);

	const handleDropPreset = useCallback(
		(presetId: string, timelineSec?: number) =>
			enqueueTimelineWrite(async () => {
				const preset = findPresetMedia(presetId);
				if (!preset) return;
				if (!useProjectStore.getState().document) {
					throw new Error(te("mediaStage.openProjectFirst"));
				}
				const importer = window.electronAPI?.importPresetMedia;
				if (!importer) throw new Error("Presets need the desktop app");
				const result = await importer(preset.id);
				if (!result?.success || !result.path) {
					if (result?.canceled) return;
					throw new Error(result?.message || "Preset import failed");
				}
				let asset = useProjectStore
					.getState()
					.document?.assets.find((a) => a.originalPath === result.path);
				if (!asset) {
					const label = ts(`mediaLibrary.${preset.label}`, { index: preset.index ?? "" });
					const store = useProjectStore.getState();
					asset =
						preset.kind === "audio"
							? ((await store.addAudioAsset(result.path, label)) ?? undefined)
							: ((await store.addAsset(result.path, label)) ?? undefined);
					if (!asset) throw new Error(te("mediaStage.couldNotAddAsset"));
				}
				await placeAssetOnTimeline(asset.id, timelineSec);
			}).catch((error) => {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: error instanceof Error ? error.message : String(error),
				});
				throw error;
			}),
		[placeAssetOnTimeline, te, ts, enqueueTimelineWrite],
	);

	const handleAppendRecording = useCallback(
		async (path: string) => {
			const store = useProjectStore.getState();
			const asset = await store.addAsset(path, "追加录制");
			if (!asset) throw new Error("无法导入录制的画面");
			await enqueueTimelineWrite(() => placeAssetOnTimeline(asset.id));
		},
		[placeAssetOnTimeline, enqueueTimelineWrite],
	);

	const startScreenSupplement = useCallback(
		(atOutputMs?: number) => {
			const sec =
				atOutputMs === undefined ? useProjectStore.getState().currentTimeSec : atOutputMs / 1000;
			handleSeek(sec);
			setCurrentTime(sec);
			void window.electronAPI?.startNewRecording?.().catch((err) => {
				toast.error(err instanceof Error ? err.message : String(err));
			});
		},
		[handleSeek, setCurrentTime],
	);

	const handleCopyVoiceoverPrompt = useCallback(async () => {
		const current = useProjectStore.getState().document;
		if (!current) return;
		const diagnostics = screenDiagnostics(current.screenClips ?? [], programmeEndMsOf(current));
		const prompt = buildVoiceoverSupplementPrompt({
			title: current.project.title,
			diagnostics,
		});
		try {
			const bridge = window.electronAPI?.copyToClipboard;
			if (bridge) await bridge(prompt);
			else await navigator.clipboard.writeText(prompt);
			toast.success("已复制 AI 补录提示词");
		} catch (error) {
			toast.error("复制失败", {
				description: error instanceof Error ? error.message : String(error),
			});
		}
	}, []);

	// Ref so the 'ended' listener below always sees the latest clips without tearing
	// down and re-registering the DOM listener on every document change. (The playhead
	// it also needs is read straight off the store at call time — see NativePlaybackSync
	// above for why nothing in this component subscribes to it.)
	const clipsForEndedRef = useRef(clips);
	clipsForEndedRef.current = clips;

	// ponytail: the transport bar (play/pause, prev/next, loop, fullscreen)
	// lives in the timeline header now, not under the preview canvas — it
	// needs the video element, so this state/these handlers moved up here
	// from Preview.tsx to be shared with Bottombar.
	useEffect(() => {
		const el = videoElement;
		if (!el) return;
		const onPlay = () => setPlaying(!el.paused);
		const onPause = () => setPlaying(!el.paused);
		// BUG corrigé : ce listener écoutait le même événement DOM natif 'ended' que le
		// onEnded interne de VirtualPreview.tsx, sans la moindre logique multi-clip — il
		// mettait TOUJOURS `playing` à false, y compris quand VirtualPreview venait
		// juste d'enchaîner sur le clip suivant (les deux listeners réagissent au même
		// événement, indépendamment). Deux endroits qui décident chacun de leur côté si
		// la lecture doit s'arrêter = exactement le genre de duplication qui casse selon
		// le chemin UX emprunté. On applique ici le même critère "y a-t-il un clip
		// suivant ?" que VirtualPreview — seul point de
		// vérité pour "y a-t-il encore de la timeline à jouer".
		const onEnded = () => {
			if (!el.paused) return;
			const playhead = useProjectStore.getState().currentTimeSec;
			const duration = totalVirtualDuration(clipsForEndedRef.current);
			const isAtEnd = duration > 0 && playhead >= duration - 0.1;
			const hasNextClip = clipsForEndedRef.current.some((c) => c.timelineStartSec > playhead + 0.1);
			if (isAtEnd && !hasNextClip) setPlaying(false);
		};
		el.addEventListener("play", onPlay);
		el.addEventListener("pause", onPause);
		el.addEventListener("ended", onEnded);
		setPlaying(!el.paused);
		return () => {
			el.removeEventListener("play", onPlay);
			el.removeEventListener("pause", onPause);
			el.removeEventListener("ended", onEnded);
		};
		// setPlaying is a stable Zustand action reference (never recreated), so listing it
		// here doesn't cause this effect to re-subscribe on every playhead tick.
	}, [videoElement, setPlaying]);

	/** Toggle ordinary playback; paused takes resume through the recording bar. */
	const togglePlay = useCallback(() => {
		// Resume the microphone and picture together from the voiceover bar.
		if (voiceoverPausedRef.current) return;
		if (!videoElement) return;
		if (videoElement.paused) {
			const playhead = useProjectStore.getState().currentTimeSec;
			const duration = totalVirtualDuration(clipsForEndedRef.current);
			const endPos = locateVirtualPosition(clipsForEndedRef.current, duration);
			const currentPos = locateVirtualPosition(clipsForEndedRef.current, playhead);
			const hasNextClip = clipsForEndedRef.current.some((c) => c.timelineStartSec > playhead + 0.1);
			const isAtEnd =
				duration > 0 &&
				playhead >= duration - 0.05 &&
				!hasNextClip &&
				currentPos?.clip.id === endPos?.clip.id;
			if (isAtEnd) {
				handleSeek(0, true);
				const startPos = locateVirtualPosition(clipsForEndedRef.current, 0);
				if (startPos && startPos.clip.assetId === endPos?.clip.assetId) {
					try {
						videoElement.currentTime = startPos.sourceTimeSec;
					} catch {
						// media metadata not ready yet
					}
				}
			}
			// Same catch as VirtualPreview's: `play()` rejects on the autoplay policy
			// or when a new load interrupts it, and the store's `playing` flag is
			// driven by the element's own play/pause listeners above — so a rejection
			// leaves nothing to reconcile, it just must not escape unhandled.
			void videoElement.play().catch(() => {
				// swallow: rejection just means playback never started
			});
		} else {
			videoElement.pause();
		}
	}, [videoElement, handleSeek]);

	// "Transcribe now" from the transcript pane. The run itself belongs to the
	// transcription store (it owns the queue, the toasts and the failure
	// bookkeeping) — all the shell adds is bringing the transcript into view
	// once it lands.
	const handleTranscribe = useCallback(async () => {
		const before = useProjectStore.getState().document?.transcripts.length ?? 0;
		await requestTimelineTranscripts();
		if ((useProjectStore.getState().document?.transcripts.length ?? 0) > before) {
			setFacet("transcript");
			setInspectorOpen(true);
		}
	}, [requestTimelineTranscripts]);

	const handleBrowseProject = useCallback(async () => {
		try {
			const result = await window.electronAPI?.loadProjectFile();
			if (!result?.success || !result.project) return;
			const { projectId, legacy } = await importProjectFile(result.project, result.storedProjectId);
			await loadProject(projectId);
			toast.success(legacy ? "Legacy project migrated and loaded" : "Project opened");
		} catch (err) {
			toast.error("Could not load project", {
				description: err instanceof Error ? err.message : String(err),
			});
		}
	}, [loadProject]);

	// ponytail: transcript-pane → timeline skip ranges. The right pane's
	// contentEditable region converts user Backspace/Delete into a new
	// trimRange (NOT a destructive word removal — the source text stays
	// intact, the word is just hidden by the skip overlay). Mirrors
	// axcut's `queueAddTrimRange` / `queueRemoveTrimRange` callbacks in
	// apps/web/src/App.tsx. The serialised save + inside-the-chain doc
	// read is owned by `useSequentialTimelineOps` above.
	// transcript-pane → a cut, authored as a stretch of the RAW ruler (issue #560).
	//
	// The pane used to hand over the asset and clip the words belonged TO, which is how a
	// cut made on the voiceover lane came to be anchored on an audio fragment: it removed
	// nothing from playback or the export while the word turned red. A cut is a moment of
	// the programme, so the clips that carry it are resolved HERE, from the clips actually
	// under the span — `ventilateTimelineSpanToTrims`, the same primitive a zoom straddling
	// a boundary uses, so one gesture can become several rows and stay one pill.
	//
	// On `enqueueTimelineWrite`, not `applyTimelineOp`'s convenience or `tl.setTrimEntries`:
	// the latter reads `useProjectStore.getState().document` unqueued, so correcting a word
	// and immediately cutting the next one would let the word edit overwrite the cut. That
	// is exactly the failure this chain exists to prevent.
	const handleTrimTimelineSpan = useCallback(
		(startSec: number, endSec: number, reason: string) => {
			void enqueueTimelineWrite(async () => {
				const doc = useProjectStore.getState().document;
				if (!doc) return;
				const ranges = ventilateTimelineSpanToTrims(startSec, endSec, doc.timeline.clips);
				if (ranges.length === 0) {
					// No nearest-clip fallback. A span over a gap, or past the last clip, names
					// no film — cutting the closest thing instead would remove something the
					// user never pointed at.
					toast.error(te("errors.trimNoFilm"));
					return;
				}
				const rows = ranges.map((range) => {
					// No one-frame flash between this cut and one already on the same clip.
					const merged = mergeCloseCuts(
						{ startSec: range.sourceStartSec, endSec: range.sourceEndSec },
						doc.timeline.trimRanges.filter((t) =>
							trimAppliesToClip(t, { id: range.clipId, assetId: range.assetId }),
						),
						doc.assets.find((a) => a.id === range.assetId)?.video?.fps,
					);
					return {
						id: createId("trim"),
						assetId: range.assetId,
						clipId: range.clipId,
						...merged,
						reason,
						origin: "user" as const,
					};
				});
				await saveDocument(
					{
						...doc,
						timeline: { ...doc.timeline, trimRanges: [...doc.timeline.trimRanges, ...rows] },
					},
					{ history: true },
				);
			});
		},
		[enqueueTimelineWrite, saveDocument, te],
	);

	// Every row of the pill at once: a cut ventilated across a clip boundary is several
	// rows and one pill, and `dropTrimPillsByIds` resolves the rest of the group from any
	// member. Dropping half would leave the word still cut with nothing on screen to say so.
	const handleRemoveTrimRanges = useCallback(
		(trimIds: string[]) => {
			if (trimIds.length === 0) return;
			void enqueueTimelineWrite(async () => {
				const doc = useProjectStore.getState().document;
				if (!doc) return;
				const next = dropTrimPillsByIds(doc.timeline.trimRanges, doc.timeline.clips, trimIds);
				if (next.length === doc.timeline.trimRanges.length) return;
				await saveDocument(
					{ ...doc, timeline: { ...doc.timeline, trimRanges: next } },
					{ history: true },
				);
			});
		},
		[enqueueTimelineWrite, saveDocument],
	);

	// transcript-pane → the word's own text. Unlike Backspace (which writes a trimRange and
	// cuts the media), this writes only `transcript.words[].text`: the captions follow, the
	// film is untouched. Queued on the SAME chain as the trims so correcting a word and
	// cutting the next one cannot overwrite each other's save.
	const handleSetWordText = useCallback(
		(assetId: string, wordId: string, text: string) => {
			void enqueueTimelineWrite(async () => {
				// Read inside the chain: the previous save has resolved by now, so the store
				// holds the document this edit has to be applied to.
				const doc = useProjectStore.getState().document;
				if (!doc) return;
				// Correcting a transcribed word is a shipped feature; retyping an INSERTED one
				// resizes generated media and asks the save for a new file of it, which is the
				// same thing the gate above refuses. A release build must not do either.
				if (!insertionsEnabled() && isGeneratedAssetId(assetId)) return;
				try {
					await saveDocument(setDocumentWordText(doc, assetId, wordId, text), { history: true });
				} catch (err) {
					// The word or its transcript vanished under the edit (a regeneration landed
					// mid-typing). Nothing to retry — say so rather than dropping it silently.
					toast.error(te("errors.wordEditFailed"), {
						description: err instanceof Error ? err.message : String(err),
					});
				}
			});
		},
		[enqueueTimelineWrite, saveDocument, te],
	);

	// transcript-pane → a word nobody said. It takes the silence it is dropped into and no
	// audio at all, so unlike a cut it changes nothing about the film; today it reaches the
	// captions and stops there.
	const handleInsertWord = useCallback(
		(assetId: string, anchorWordId: string, side: InsertSide, text: string) => {
			if (!insertionsEnabled()) return;
			void enqueueTimelineWrite(async () => {
				const doc = useProjectStore.getState().document;
				if (!doc) return;
				try {
					await saveDocument(insertDocumentWord(doc, assetId, anchorWordId, side, text), {
						history: true,
					});
				} catch (err) {
					toast.error(te("errors.wordInsertFailed"), {
						description: err instanceof Error ? err.message : String(err),
					});
				}
			});
		},
		[enqueueTimelineWrite, saveDocument, te],
	);

	// Deleting inserted words. One save for the whole set, so a Backspace over several of
	// them is one Ctrl+Z, and the document layer refuses anything that was actually spoken.
	const handleRemoveWords = useCallback(
		(assetId: string, wordIds: string[]) => {
			void enqueueTimelineWrite(async () => {
				const doc = useProjectStore.getState().document;
				if (!doc || wordIds.length === 0) return;
				try {
					await saveDocument(removeDocumentWords(doc, assetId, wordIds), { history: true });
				} catch (err) {
					toast.error(te("errors.wordRemoveFailed"), {
						description: err instanceof Error ? err.message : String(err),
					});
				}
			});
		},
		[enqueueTimelineWrite, saveDocument, te],
	);

	// Studio tools dialog → serialize its document write on the same chain as the
	// transcript edits, so a cut applied here cannot overwrite a word correction
	// queued a moment earlier. Undoable like any other user edit.
	const handleStudioWrite = useCallback(
		(mutate: (doc: AxcutDocument) => AxcutDocument): Promise<boolean> =>
			enqueueTimelineWrite(async () => {
				const doc = useProjectStore.getState().document ?? document;
				if (!doc) return false;
				try {
					return await saveDocument(mutate(doc), { history: true });
				} catch (err) {
					toast.error(te("errors.studioToolsFailed"), {
						description: err instanceof Error ? err.message : String(err),
					});
					return false;
				}
			}),
		[enqueueTimelineWrite, saveDocument, te, document],
	);

	const handleSelectProject = useCallback(
		async (id: string) => {
			try {
				await loadProject(id);
			} catch (err) {
				toast.error("Could not open project", {
					description: err instanceof Error ? err.message : String(err),
				});
			}
		},
		[loadProject],
	);

	// The dialog's starting point decides what happens after creation: an import
	// project lands in the editor with the media library open, while a screen
	// recording hands over to the HUD to start capturing right away.
	const handleCreateProject = useCallback(
		async (title: string, startingPoint: StartingPoint) => {
			try {
				await createProject(title);
				if (startingPoint === "screen-recording") {
					void window.electronAPI?.startNewRecording?.().catch((err) => {
						console.warn("[editor] failed to start a new recording:", err);
					});
				}
			} catch (err) {
				toast.error("Could not create project", {
					description: err instanceof Error ? err.message : String(err),
				});
			}
		},
		[createProject],
	);

	// Recordings are kept unless the user opts in, and even then only the ones no other
	// project uses (`electron/ai-edition/project-recordings.ts`).
	const handleDeleteProject = useCallback(
		async (id: string, recordings: AiEditionRecordingsDisposal) => {
			try {
				const result = await nativeBridgeClient.aiEdition.delete(id, recordings);
				if (!result.success && result.trashFailed) return { trashFailed: true };
				if (!result.success) throw new Error(result.error ?? "Failed to delete project");
				setProjectSummaries((prev) => prev.filter((p) => p.id !== id));
				// Deleting the project that is open leaves the editor pointing at a file
				// that no longer exists — any save from there would recreate it.
				if (useProjectStore.getState().projectId === id) {
					useProjectStore.getState().clear();
				}
				toast.success("Project deleted");
			} catch (err) {
				toast.error("Could not delete project", {
					description: err instanceof Error ? err.message : String(err),
				});
			}
			return undefined;
		},
		[],
	);

	// The live document, read at call time: unsaved edits and a pending agent edit count.
	const handleListRecordings = useCallback(
		() => nativeBridgeClient.aiEdition.listRecordings(useProjectStore.getState().document),
		[],
	);

	const handleDeleteRecordings = useCallback(
		async (ids: string[], disposal: "trash" | "permanent") => {
			const result = await nativeBridgeClient.aiEdition
				.deleteRecordings(ids, disposal, useProjectStore.getState().document)
				.catch((err: unknown) => ({
					success: false,
					trashFailed: false,
					error: err instanceof Error ? err.message : String(err),
				}));
			if (result.success) toast.success(te("recordingsDialog.deleted"));
			else if (!result.trashFailed) {
				toast.error(te("recordingsDialog.deleteFailed"), { description: result.error });
			}
			return result;
		},
		[te],
	);

	const handleSave = useCallback(async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		if (await saveDocument(doc, { history: true })) toast.success("Project saved");
	}, [saveDocument]);

	// Native File menu (electron/main.ts) → v4 actions. The menu is shown via
	// Menu.setApplicationMenu and dispatches these IPC events; the old editor
	// listened to them, but the v4 shell replaced it, leaving the File items
	// dead. Wire them to the same handlers the top-bar buttons use so the
	// File/Edit/View menu bar works again (the View items still use Electron roles).
	// The v4 editor has no separate "Save As" location, so it maps to Save.
	//
	// Edit > Undo/Redo are here too, and not roles: on macOS the menu's Cmd+Z key
	// equivalent is matched by AppKit before the key event reaches the renderer, so
	// this subscription is the ONLY thing that makes Ctrl+Z work there. See
	// `electron/edit-menu.ts`.
	useEffect(() => {
		const api = window.electronAPI;
		if (!api) return;
		const unsubscribers = [
			api.onMenuNewProject?.(() => void requestProjectDialog("new")),
			api.onMenuLoadProject?.(() => void requestProjectDialog("open")),
			api.onMenuSaveProject?.(() => void handleSave()),
			api.onMenuSaveProjectAs?.(() => void handleSave()),
			api.onMenuUndo?.(runUndo),
			api.onMenuRedo?.(runRedo),
		];
		return () => {
			for (const unsub of unsubscribers) unsub?.();
		};
	}, [handleSave, runUndo, runRedo, requestProjectDialog]);

	const handleRenameProject = useCallback(
		async (title: string) => {
			const doc = useProjectStore.getState().document;
			if (!doc) return;
			if (title === doc.project.title) return;
			await saveDocument({ ...doc, project: { ...doc.project, title } }, { history: true });
		},
		[saveDocument],
	);

	const handleConfirmUnsaved = useCallback(
		(choice: UnsavedChoice) => {
			if (!unsavedPrompt) return;
			const prompt = unsavedPrompt;
			const { resolve } = unsavedPrompt;
			const settle = (result: UnsavedChoice) => {
				if (unsavedPromptRef.current === prompt) unsavedPromptRef.current = null;
				resolve(result);
			};
			setUnsavedPrompt(null);
			// ponytail: resolve the action when the user picks save / discard.
			// The "continue with action" path is handled below in handleNewRecording /
			// the open-project branch. We resolve the promise once the work is done
			// (or cancelled).
			void (async () => {
				if (choice === "cancel") {
					settle("cancel");
					return;
				}
				if (choice === "save") {
					const doc = useProjectStore.getState().document;
					// A failed save cancels the action that prompted this dialog. The store has
					// already said why -- which is what the bare `catch {}` here used to swallow,
					// leaving the window refusing to close with nothing on screen explaining it.
					if (doc && !(await saveDocument(doc, { history: true, protectLiveEdits: true }))) {
						settle("cancel");
						return;
					}
				}
				if (unsavedPromptRef.current !== prompt) return;
				settle(choice);
			})();
		},
		[saveDocument, unsavedPrompt],
	);

	const handleExport = useCallback(() => {
		if (!hasAsset) {
			toast.info("Add a video to the project before exporting.");
			return;
		}
		setExportOpen(true);
	}, [hasAsset]);

	const handleOpenSettings = useCallback(() => {
		openShortcutsConfig();
	}, [openShortcutsConfig]);

	// Both hand off to the main process rather than rendering anything here: the About box and
	// the update dialogs are native message boxes owned by a window (see showMessageBox in
	// electron/main.ts), which is what keeps them from opening behind the always-on-top HUD.
	// Errors are swallowed on purpose — the main process is the one that reports them, and a
	// rejection here would only surface as an unhandled promise in the renderer.
	const handleShowAbout = useCallback(() => {
		void window.electronAPI?.showAbout?.().catch(() => {
			// Swallowed: see above.
		});
	}, []);

	const handleCheckForUpdates = useCallback(() => {
		void window.electronAPI?.checkForUpdates?.().catch(() => {
			// Swallowed: see above.
		});
	}, []);

	// Voiceover recording (the one audio gesture that is not a file import). The
	// dialog owns the mic; the shell owns the transport and the placement.
	const [voiceoverFlow, setVoiceoverFlow] = useState<{ maxDurationSec: number } | null>(null);
	// The playhead as it was when RECORDING STARTED. Recording plays the video so
	// the user can narrate what they see, which means the live playhead has moved
	// on by the take's own length by the time the take ends — reading it then
	// placed every voiceover one full take-length to the right of where it was
	// spoken. Captured on the way in, used on the way out.
	const voiceoverStartSecRef = useRef(0);

	const openVoiceoverFlow = useCallback(() => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		const total = doc.timeline.clips.reduce((max, c) => Math.max(max, c.timelineEndSec), 0);
		const playhead = useProjectStore.getState().currentTimeSec;
		voiceoverStartSecRef.current = playhead;
		// Recording stops itself at the end of the timeline: a take can never
		// outlive the video it was recorded over.
		setVoiceoverFlow({ maxDurationSec: Math.max(0.5, total - playhead) });
	}, []);

	// Silences the timeline's own audio tracks for the duration of a take — see
	// where it is passed to the preview.
	const [voiceoverRecording, setVoiceoverRecording] = useState(false);

	/** Anchor a new take at the playhead and start preview playback at normal speed. */
	const handleVoiceoverRecordingStart = useCallback(async () => {
		voiceoverSessionRef.current++;
		voiceoverActiveRef.current = true;
		voiceoverPausedRef.current = false;
		// Re-capture: the user may have scrubbed between opening the dialog and
		// hitting Record, and playback starts from wherever the playhead is now.
		const doc = useProjectStore.getState().document;
		const playhead = useProjectStore.getState().currentTimeSec;
		voiceoverStartSecRef.current = playhead;
		if (doc) {
			const total = doc.timeline.clips.reduce((max, c) => Math.max(max, c.timelineEndSec), 0);
			setVoiceoverFlow({ maxDurationSec: Math.max(0.5, total - playhead) });
		}
		setVoiceoverRecording(true);
		if (!videoElement) throw new Error("The preview is not ready.");
		videoElement.playbackRate = 1;
		if (videoElement.paused) await videoElement.play();
	}, [videoElement]);

	/** End the take, invalidate pending playback and restore timeline audio. */
	const handleVoiceoverRecordingStop = useCallback(() => {
		voiceoverSessionRef.current++;
		voiceoverActiveRef.current = false;
		voiceoverPausedRef.current = false;
		setVoiceoverRecording(false);
		cancelPendingPlaybackRef.current?.();
		videoElement?.pause();
	}, [videoElement]);

	/** Freeze the picture and invalidate queued scrubs without ending the take. */
	const handleVoiceoverRecordingPause = useCallback(() => {
		voiceoverPausedRef.current = true;
		voiceoverSeekEpochRef.current++;
		cancelPendingPlaybackRef.current?.();
		videoElement?.pause();
		// Keep voiceoverRecording true: the take still owns the unedited clock and mute.
	}, [videoElement]);

	/** Resume the picture before the microphone, unless Stop superseded this request. */
	const handleVoiceoverRecordingResume = useCallback(async () => {
		if (!voiceoverActiveRef.current) return;
		if (!videoElement) throw new Error("The preview is not ready.");
		const doc = useProjectStore.getState().document;
		const end =
			doc?.timeline.clips.reduce((max, clip) => Math.max(max, clip.timelineEndSec), 0) ?? 0;
		if (end > 0 && useProjectStore.getState().currentTimeSec >= end - 0.001) return false;
		const session = voiceoverSessionRef.current;
		await videoElement.play();
		if (session !== voiceoverSessionRef.current) {
			// A pending play() must not restart the picture after Stop/Cancel.
			if (!voiceoverActiveRef.current) videoElement.pause();
			return;
		}
		voiceoverPausedRef.current = false;
		return true;
	}, [videoElement]);

	/** Place saved audio at the original take anchor using active recording duration. */
	const handleVoiceoverReady = useCallback(
		async (assetId: string, durationSec: number) => {
			setVoiceoverFlow(null);
			const startSec = voiceoverStartSecRef.current;
			await tl.addAudioTrack(assetId, startSec, {
				kind: "voiceover",
				durationSec,
				spanSec: durationSec,
			});
		},
		[tl],
	);

	const pasteRegion = useCallback(async () => {
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		const { pasteClipboard } = await import("@/lib/ai-edition/store/regionClipboard");
		const snapshot = pasteClipboard();
		if (!snapshot) return;
		if (snapshot.kind === "cameraFullscreen") {
			const { applyLayoutSpan } = await import("@/lib/ai-edition/document/layout");
			const time = useProjectStore.getState().currentTimeSec;
			const duration = (Number(snapshot.region.endMs) - Number(snapshot.region.startMs)) / 1000;
			await saveDocument(applyLayoutSpan(doc, time, time + duration, "camera-only"), {
				history: true,
			});
			return;
		}
		if (snapshot.kind === "layout") {
			const { isLayoutPreset } = await import("@/lib/layoutTypes");
			if (isLayoutPreset(snapshot.region.preset)) await tl.addLayoutChange(snapshot.region.preset);
			return;
		}

		// A copied trim is just a length: recreate one of that length at the
		// playhead, through the same call the toolbar's cut button uses (which
		// resolves the timeline span down to the carrying clip's source time).
		if (snapshot.kind === "trim") {
			await tl.addTrim(snapshot.region.durationSec);
			toast.success("Region pasted");
			return;
		}

		// Validate before building anything. The clipboard outlives the project, so
		// a track copied in one project and pasted in another would reference an
		// asset that only exists back where it came from — a pill that plays
		// nothing and exports nothing. Audio is the only kind carrying a reference
		// out of the document today; the next one belongs here too, rather than in
		// its own branch below.
		const referencedAssetId = (snapshot.region as { assetId?: unknown }).assetId;
		if (
			typeof referencedAssetId === "string" &&
			!doc.assets.some((a) => a.id === referencedAssetId)
		) {
			toast.error(te("regionClipboard.pasteAssetMissing"));
			return;
		}

		const { anchorRegionsWithDerivedMs } = await import("@/lib/ai-edition/timeline/timelineMap");
		const { createId } = await import("@/lib/ai-edition/document/ids");

		// Land it at the playhead, keeping the copied length.
		const timeMs = Math.round(useProjectStore.getState().currentTimeSec * 1000);
		const src = snapshot.region as { startMs: number; endMs: number };
		const prefix =
			snapshot.kind === "annotation"
				? "ann"
				: snapshot.kind === "shaderEffect"
					? "fxr"
					: snapshot.kind;

		// Audio re-ventilates through its own anchorer, which advances each
		// fragment's source offset — the generic one would copy the offset into
		// every fragment and restart the file at each cut.
		if (snapshot.kind === "audio") {
			const { placeAudioTrackInDocument } = await import("@/lib/ai-edition/document/audioTracks");
			const track = {
				...(snapshot.region as unknown as AxcutAudioTrack),
				id: createId("audio"),
				trackId: undefined,
				startMs: timeMs,
				endMs: timeMs + (Number(src.endMs) - Number(src.startMs)),
			};
			// Pasting onto an occupied lane queues behind what is there rather than doubling
			// the row — the same rule every other placement obeys (issue #560).
			const next = placeAudioTrackInDocument(doc, track, () => createId("audio"), "create");
			if (next === doc) return;
			await saveDocument(next, { history: true });
			toast.success("Region pasted");
			return;
		}
		const pasted = {
			...snapshot.region,
			id: createId(prefix),
			startMs: timeMs,
			endMs: timeMs + (Number(src.endMs) - Number(src.startMs)),
		};
		// Anchor to the clip(s) it covers, exactly like every add* does. Pasting
		// used to store a bare startMs/endMs, so the region survived until the
		// first clip reorder or trim and then drifted off its content — see
		// technical-documentation/architecture/timeline-model.md.
		const anchored = anchorRegionsWithDerivedMs(
			[pasted as unknown as { id: string; startMs: number; endMs: number }],
			doc.timeline.clips,
			() => createId(prefix),
		);

		if (snapshot.kind === "zoom") {
			await saveDocument(
				{
					...doc,
					zoomRanges: [...doc.zoomRanges, ...anchored] as typeof doc.zoomRanges,
				},
				{ history: true },
			);
		} else if (snapshot.kind === "annotation") {
			await saveDocument(
				{
					...doc,
					annotations: [...doc.annotations, ...anchored] as typeof doc.annotations,
				},
				{ history: true },
			);
		} else if (snapshot.kind === "shaderEffect") {
			// With its definition; refused onto another effect, as the agent's would be.
			const next = withPastedShaderEffect(
				doc,
				snapshot.definition,
				anchored as AxcutShaderEffectRange[],
				() => createId("fx"),
			);
			if (!next) {
				toast.error(te("regionClipboard.pasteEffectOverlap"));
				return;
			}
			await saveDocument(next, { history: true });
		} else {
			const key = "speedRegions";
			const legacy = (doc.legacyEditor as Record<string, unknown>) ?? {};
			const prev = (legacy[key] as unknown[]) ?? [];
			await saveDocument(
				{
					...doc,
					legacyEditor: { ...legacy, [key]: [...prev, ...anchored] },
				},
				{ history: true },
			);
		}
		toast.success("Region pasted");
		// `tl` belongs here now that the trim branch calls tl.addTrim: useTimeline
		// returns a fresh object each render, so memoizing on saveDocument alone
		// would paste through a callback holding a stale document.
	}, [saveDocument, tl, te]);

	// Copy the SELECTED pill. Reads the same arrays the lanes render, so what gets
	// copied is what the user is looking at — the old version dug into the raw
	// document with a ternary chain that mapped a trim to "zoom" and sent
	// cameraFullscreen down the speed branch, where neither could ever be found.
	const handleCopyRegion = useCallback(async () => {
		const sel = tl.selection;
		if (!sel) return;
		const { copyRegion } = await import("@/lib/ai-edition/store/regionClipboard");
		if (sel.kind === "layout") {
			const run = tl.layoutSegments.find((r) => r.ids.includes(sel.id));
			if (run) {
				copyRegion({ kind: "layout", region: { preset: run.member.preset } });
				setCopiedClipId(null);
			}
			return;
		}

		// A trim is stored in SOURCE time against a clip anchor, so there is no
		// row to clone — but there is nothing to clone either: what the user means
		// by copying a cut is its LENGTH. Paste then makes a fresh trim of that
		// length at the playhead, which is the same deal every other kind gets
		// (properties kept, position taken from the playhead).
		if (sel.kind === "trim") {
			const { coalescedTrimGroups } = await import("@/lib/ai-edition/timeline/trim-mapping");
			const group = coalescedTrimGroups(tl.trimRanges, tl.clips).find((g) =>
				g.ids.includes(sel.id),
			);
			if (!group) return;
			copyRegion({ kind: "trim", region: { durationSec: group.end - group.start } });
			setCopiedClipId(null);
			toast.success("Region copied");
			return;
		}

		// An audio track is stored as one fragment per clip it covers; the user
		// copied the PILL, so collapse it back before it goes on the clipboard.
		if (sel.kind === "audio") {
			const { collapseTracksToPills, trackGroupId } = await import(
				"@/lib/ai-edition/document/audioTracks"
			);
			const [pill] = collapseTracksToPills(
				tl.audioTracks.filter((t) => trackGroupId(t) === sel.id),
			);
			if (!pill) return;
			copyRegion({ kind: "audio", region: pill as unknown as Record<string, unknown> });
			setCopiedClipId(null);
			toast.success("Region copied");
			return;
		}

		// The pill on screen, not the fragment clicked: a region cut by a clip boundary is several.
		const { wholePillOf } = await import("@/lib/ai-edition/timeline/timelineMap");

		// An effect region goes with its definition (`RegionSnapshot`).
		if (sel.kind === "shaderEffect") {
			const region = wholePillOf(tl.shaderEffectRanges, sel.id);
			const definition = region && tl.shaderEffects.find((e) => e.id === region.effectId);
			if (!region || !definition) return;
			copyRegion({
				kind: "shaderEffect",
				region: region as unknown as Record<string, unknown>,
				definition,
			});
			setCopiedClipId(null);
			toast.success("Region copied");
			return;
		}
		const source =
			sel.kind === "zoom"
				? tl.zoomRegions
				: sel.kind === "annotation"
					? tl.annotationRegions
					: sel.kind === "speed"
						? tl.speedRegions
						: tl.cameraFullscreenRegions;
		const region = wholePillOf(
			source as Array<{ id: string; startMs: number; endMs: number }>,
			sel.id,
			{ annotations: sel.kind === "annotation" },
		);
		if (!region) return;
		copyRegion({ kind: sel.kind, region: region as unknown as Record<string, unknown> });
		// One clipboard wins at a time: a copied pill retires the copied clip.
		setCopiedClipId(null);
		toast.success("Region copied");
	}, [tl]);

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
			if (e.target instanceof HTMLElement && e.target.isContentEditable) return;
			// A modal owns the screen. Its own controls are buttons, not text fields, so the two
			// guards above let every editor shortcut through underneath it: Delete destroyed the
			// selected region behind the backdrop, Ctrl+O stacked a second `aria-modal` dialog on
			// top, and `?` stacked the shortcuts dialog. One question about the screen, not one
			// flag per dialog — the flag version knew only about the two dialogs whose open state
			// happened to live in a context, so Z/T/C kept adding regions under Export (#434).
			if (isModalOpen()) return;
			const ctrl = e.ctrlKey || e.metaKey;
			if (ctrl && e.key === "s") {
				e.preventDefault();
				void handleSave();
				return;
			}
			if (ctrl && e.key === "n") {
				e.preventDefault();
				void requestProjectDialog("new");
				return;
			}
			if (ctrl && e.key === "o") {
				e.preventDefault();
				void requestProjectDialog("open");
				return;
			}
			if (!hasProject && e.key !== "?") return;
			if (ctrl && (e.key === "z" || e.key.toLowerCase() === "y")) return;
			if (e.key === "?" || (e.shiftKey && e.key === "/")) {
				e.preventDefault();
				openShortcutsConfig();
				return;
			}

			const deleteSelection = () => {
				// F2.7 — a shift-click multi-selection deletes as one batch (one
				// undo snapshot); a single selection keeps the original path.
				if (tl.multiSelection.length > 1) {
					void tl.removeRegions(tl.multiSelection);
					return;
				}
				if (tl.selection) {
					void tl.removeRegion(tl.selection.kind, tl.selection.id);
					return;
				}
				// An audio track is selected through its OWN channel, not `selection`
				// (the two are mutually exclusive — see addAudioTrack), so it needs its
				// own branch here or Delete does nothing on the one lane that looks
				// exactly like every other.
				if (tl.selectedAudioTrackId) {
					void tl.removeAudioTrack(tl.selectedAudioTrackId);
				}
			};

			// F2.9 — configurable actions read the user's saved bindings instead
			// of hardcoded keys, so rebinding in the shortcuts dialog actually
			// changes runtime behavior.
			if (matchesShortcut(e, shortcuts.copySelected, isMac)) {
				// A pill and a clip can no longer both be selected (see selectRegion /
				// selectClip), so this reads the one the user actually picked instead
				// of preferring clips whatever was clicked last.
				if (tl.selection) {
					e.preventDefault();
					void handleCopyRegion();
					return;
				}
				if (tl.clipSelection) {
					e.preventDefault();
					setCopiedClipId(tl.clipSelection);
					// A copied clip retires the copied pill — see clearRegionClipboard.
					void import("@/lib/ai-edition/store/regionClipboard").then((m) =>
						m.clearRegionClipboard(),
					);
					return;
				}
			}
			if (ctrl && e.key.toLowerCase() === "x") {
				// F2.8 — cut: remember the region in the clipboard, then remove it.
				// Trims included now that copying one means copying its length.
				if (tl.selection) {
					e.preventDefault();
					const cut = tl.selection;
					void handleCopyRegion().then(() => tl.removeRegion(cut.kind, cut.id));
					return;
				}
			}
			if (matchesShortcut(e, shortcuts.paste, isMac)) {
				e.preventDefault();
				// Paste what was COPIED. It used to fall back to `tl.clipSelection`,
				// so a clip merely being selected hijacked the paste — and since
				// `copiedClipId` was never cleared, one Ctrl+C on a clip turned every
				// later Ctrl+V into a clip duplication for the rest of the session,
				// whatever the user copied afterwards.
				if (copiedClipId) {
					void tl.duplicateClip(copiedClipId);
					return;
				}
				void pasteRegion();
				return;
			}
			if (matchesShortcut(e, shortcuts.playPause, isMac)) {
				e.preventDefault();
				togglePlay();
				return;
			}
			if (matchesShortcut(e, shortcuts.deleteSelected, isMac)) {
				e.preventDefault();
				deleteSelection();
				return;
			}
			if (e.key === "Delete" || e.key === "Backspace") {
				e.preventDefault();
				deleteSelection();
				return;
			}
			// Same size on screen as the toolbar buttons produce — these shortcuts are
			// what the empty lanes advertise ("Press Z to add zoom"), so they are the
			// way most regions get created. Left on the flat default they came out
			// under two pixels on a 30-minute recording, hidden behind the playhead
			// they were created at. See timeline/newRegionDuration.
			if (matchesShortcut(e, shortcuts.addZoom, isMac)) {
				e.preventDefault();
				void tl.addZoom(newRegionDurationSec());
				return;
			}
			if (matchesShortcut(e, shortcuts.addTrim, isMac)) {
				e.preventDefault();
				void tl.addTrim(newRegionDurationSec());
				return;
			}
			if (matchesShortcut(e, shortcuts.addAnnotation, isMac)) {
				e.preventDefault();
				void tl.addAnnotation(newRegionDurationSec());
				return;
			}
			// Unlike its neighbours this opens a file picker rather than dropping a region at
			// the playhead — there is nothing to size, so it takes no duration (issue #350).
			if (matchesShortcut(e, shortcuts.addAudio, isMac)) {
				e.preventDefault();
				void tl.addAudio();
				return;
			}
			if (matchesShortcut(e, shortcuts.addVoiceover, isMac)) {
				e.preventDefault();
				openVoiceoverFlow();
				return;
			}
			if (matchesShortcut(e, shortcuts.addSpeed, isMac)) {
				e.preventDefault();
				void tl.addSpeed(newRegionDurationSec());
				return;
			}
			if (matchesShortcut(e, shortcuts.addCameraFullscreen, isMac)) {
				e.preventDefault();
				window.dispatchEvent(new Event("openscreen:change-layout"));
				return;
			}

			// Fixed (non-configurable) shortcuts advertised in the shortcuts dialog.
			if (e.key === "Tab") {
				const annotations = [...tl.annotationRegions].sort((a, b) => a.startMs - b.startMs);
				if (annotations.length > 0) {
					e.preventDefault();
					const direction = e.shiftKey ? -1 : 1;
					const currentId = tl.selection?.kind === "annotation" ? tl.selection.id : null;
					const currentIndex = currentId ? annotations.findIndex((a) => a.id === currentId) : -1;
					const nextIndex =
						currentIndex === -1
							? direction === 1
								? 0
								: annotations.length - 1
							: (currentIndex + direction + annotations.length) % annotations.length;
					tl.selectRegion("annotation", annotations[nextIndex].id);
				}
				return;
			}
			if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
				e.preventDefault();
				const frameStepSec = 1 / 60;
				const direction = e.key === "ArrowLeft" ? -1 : 1;
				const playhead = useProjectStore.getState().currentTimeSec;
				handleSeek(Math.max(0, playhead + direction * frameStepSec));
				return;
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [
		hasProject,
		handleCopyRegion,
		handleSave,
		pasteRegion,
		tl,
		requestProjectDialog,
		copiedClipId,
		openShortcutsConfig,
		shortcuts,
		isMac,
		togglePlay,
		handleSeek,
		openVoiceoverFlow,
	]);

	const bodyColumns = bodyPanels
		.map((panel) => {
			if (panel === "inspector") return "auto";
			if (panel === "chat") return `${chatWidthPx}px`;
			return "minmax(0, 1fr)";
		})
		.join(" ");
	// In full-height mode `.body` dissolves into the app grid, so the app grid carries the
	// panel columns and the timeline footer stops at the sidebar column.
	const appGridColumns = chatIsSidebar
		? layoutPanels
				.map((panel) => {
					if (panel === "inspector") return "auto";
					if (panel === "chat") return `${chatWidthPx}px`;
					return "minmax(0, 1fr)";
				})
				.join(" ")
		: undefined;
	const timelineGridColumn = chatIsSidebar
		? chatSide === "left"
			? "2 / -1"
			: `1 / ${chatSlot + 1}`
		: undefined;

	// Drag the chat/stage divider (col-resize) or the timeline's top edge
	// (row-resize) to resize. Pointer-driven like V4Timeline's pill/nav/clip
	// drags — pointerdown arms a window-level pointermove/pointerup pair, no
	// drag library. Persisted to localStorage (a UI layout preference, not
	// project content, so it doesn't belong in the document/useEditorSettings
	// round-trip).
	const startChatResize = useCallback(
		(e: React.PointerEvent) => {
			e.preventDefault();
			const startX = e.clientX;
			const startWidth = chatWidthPx;
			const unlockCursor = lockDragCursor("col-resize");
			let latest = startWidth;
			const move = (ev: PointerEvent) => {
				// The divider sits on the chat panel's preview-facing edge: to the right when the chat
				// is left of the preview, to the left when it is right of the preview.
				const delta = chatSide === "left" ? ev.clientX - startX : startX - ev.clientX;
				latest = Math.min(MAX_CHAT_WIDTH_PX, Math.max(MIN_CHAT_WIDTH_PX, startWidth + delta));
				setChatWidthPx(latest);
			};
			const finish = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", finish);
				unlockCursor();
				localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(latest));
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", finish);
		},
		[chatWidthPx, chatSide],
	);

	const startInspectorResize = useCallback(
		(e: React.PointerEvent) => {
			e.preventDefault();
			const startX = e.clientX;
			const panel =
				stageRef.current?.parentElement?.querySelector<HTMLElement>("[data-inspector-panel]");
			const measured = panel?.getBoundingClientRect().width ?? 0;
			const startWidth = inspectorWidthPx ?? (measured > 0 ? measured : MIN_INSPECTOR_WIDTH_PX);
			const bodyWidth = bodyRef.current ? (measureDockArea(bodyRef.current)?.width ?? 0) : 0;
			// As a full-height sidebar chat sits outside the body grid, so bodyWidth already
			// excludes it and nothing needs to be subtracted for the chat column.
			const chatWidth = chatOpen && !chatIsSidebar ? chatWidthPx : 0;
			const maxWidth =
				bodyWidth > 0
					? Math.max(
							MIN_INSPECTOR_WIDTH_PX,
							Math.min(
								MAX_INSPECTOR_WIDTH_PX,
								bodyWidth - INSPECTOR_COLUMN_RAIL_PX - chatWidth - 16 - MIN_PREVIEW_STAGE_ROOM_PX,
							),
						)
					: MAX_INSPECTOR_WIDTH_PX;
			const unlockCursor = lockDragCursor("col-resize");
			let latest = startWidth;
			const move = (ev: PointerEvent) => {
				// Same divider logic for the inspector: it grows toward the stage from whichever
				// side it is docked on.
				const delta = inspectorSide === "left" ? ev.clientX - startX : startX - ev.clientX;
				latest = Math.min(maxWidth, Math.max(MIN_INSPECTOR_WIDTH_PX, startWidth + delta));
				setInspectorWidthPx(latest);
			};
			const finish = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", finish);
				unlockCursor();
				localStorage.setItem(INSPECTOR_WIDTH_STORAGE_KEY, String(latest));
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", finish);
		},
		[inspectorWidthPx, chatOpen, chatWidthPx, inspectorSide, chatIsSidebar],
	);

	const startTimelineResize = useCallback(
		(e: React.PointerEvent) => {
			e.preventDefault();
			const startY = e.clientY;
			const startBase = timelineBaseHeightPx;
			const startRendered = timelineHeightPx;
			const unlockCursor = lockDragCursor("row-resize");
			let latestBase = startBase;
			const move = (ev: PointerEvent) => {
				// Dragging the handle up (negative clientY delta) enlarges the
				// timeline, since it sits below the handle.
				const renderedTarget = Math.min(
					MAX_TIMELINE_HEIGHT_PX,
					Math.max(MIN_TIMELINE_HEIGHT_PX, startRendered - (ev.clientY - startY)),
				);
				// Apply only the rendered-height delta, preserving the base when expansion hits the cap.
				latestBase = Math.min(
					MAX_TIMELINE_HEIGHT_PX,
					Math.max(MIN_TIMELINE_HEIGHT_PX, startBase + (renderedTarget - startRendered)),
				);
				setTimelineBaseHeightPx(latestBase);
			};
			const finish = () => {
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", finish);
				window.removeEventListener("pointercancel", finish);
				unlockCursor();
				localStorage.setItem("os-editor-timeline-height", String(latestBase));
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", finish);
			window.addEventListener("pointercancel", finish);
		},
		[timelineBaseHeightPx, timelineHeightPx],
	);

	// Swap the given body panel with the panel in another body slot.
	const swapPanelWithSlot = useCallback(
		(panel: DockPanel, targetSlot: number) => {
			const targetPanel = bodyPanels[targetSlot];
			if (!targetPanel || targetPanel === panel) return;
			const next = [...panelOrder];
			const currentIndex = next.indexOf(panel);
			const targetIndex = next.indexOf(targetPanel);
			if (currentIndex < 0 || targetIndex < 0) return;
			[next[currentIndex], next[targetIndex]] = [next[targetIndex], next[currentIndex]];
			applyPanelOrder(next);
		},
		[bodyPanels, panelOrder, applyPanelOrder],
	);

	// Move a panel to the next body slot, wrapping around. Used by keyboard activation of a
	// dock grip so the handles also work without a pointer.
	const cycleDockPanel = useCallback(
		(panel: DockPanel) => {
			const currentSlot = bodyPanels.indexOf(panel);
			if (currentSlot < 0 || bodyPanels.length < 2) return;
			swapPanelWithSlot(panel, (currentSlot + 1) % bodyPanels.length);
		},
		[bodyPanels, swapPanelWithSlot],
	);

	// Drag a panel's grip across the body to move it. The body is divided into one drop slot per
	// visible panel; dropping on a different slot swaps the dragged panel with that slot's
	// occupant (preview included), while the preview keeps the flexible column. Releasing on the
	// current slot or outside the body, or pressing Escape, cancels.
	const startDockDrag = useCallback(
		(panel: DockPanel, e: React.PointerEvent) => {
			if (e.button !== 0) return;
			e.stopPropagation();
			const body = bodyRef.current;
			if (!body || bodyPanels.length < 2) return;
			const slotCount = bodyPanels.length;
			const startX = e.clientX;
			const startY = e.clientY;
			// A click on the grip must not start a drag. Only movement past a small
			// threshold arms the drag; until then the cursor, panel state and layout
			// stay completely untouched.
			const dragThresholdPx = 4;
			let drag: { panel: DockPanel; target: number | null } | null = null;
			let unlockCursor: (() => void) | null = null;
			const slotAt = (clientX: number, clientY: number): number | null => {
				const rect = measureDockArea(body);
				if (!rect || rect.width <= 0 || rect.height <= 0) return null;
				if (
					clientX < rect.left ||
					clientX > rect.right ||
					clientY < rect.top ||
					clientY > rect.bottom
				)
					return null;
				const ratio = (clientX - rect.left) / rect.width;
				return Math.min(slotCount - 1, Math.max(0, Math.floor(ratio * slotCount)));
			};
			const move = (ev: PointerEvent) => {
				if (!drag) {
					if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < dragThresholdPx) {
						return;
					}
					ev.preventDefault();
					drag = { panel, target: null };
					unlockCursor = lockDragCursor("grabbing");
					dockDragRef.current = drag;
					setDockDrag({ panel, target: null });
				}
				const target = slotAt(ev.clientX, ev.clientY);
				if (dockDragRef.current !== drag) return;
				drag.target = target;
				setDockDrag({ panel, target });
			};
			let done = false;
			const finish = (cancelled: boolean, clientX = 0, clientY = 0) => {
				if (done) return;
				done = true;
				window.removeEventListener("pointermove", move);
				window.removeEventListener("pointerup", onUp);
				window.removeEventListener("pointercancel", onCancel);
				window.removeEventListener("keydown", onKey, true);
				unlockCursor?.();
				if (drag) {
					dockDragRef.current = null;
					setDockDrag(null);
				}
				if (cancelled || !drag) return;
				const target = slotAt(clientX, clientY);
				const currentSlot = bodyPanels.indexOf(panel);
				if (target === null || target === currentSlot) return;
				swapPanelWithSlot(panel, target);
			};
			const onUp = (ev: PointerEvent) => finish(false, ev.clientX, ev.clientY);
			const onCancel = () => finish(true);
			const onKey = (ev: KeyboardEvent) => {
				if (ev.key !== "Escape") return;
				ev.preventDefault();
				finish(true);
			};
			window.addEventListener("pointermove", move);
			window.addEventListener("pointerup", onUp);
			window.addEventListener("pointercancel", onCancel);
			window.addEventListener("keydown", onKey, true);
		},
		[bodyPanels, swapPanelWithSlot],
	);

	const transcriptProps = {
		clips,
		audioTracks: document?.audioTracks ?? [],
		transcripts: document?.transcripts ?? [],
		assets: document?.assets ?? [],
		trimRanges: document?.timeline?.trimRanges ?? [],
		busyAssetIds,
		transcriptions,
		busyView: timelineBusyView,
		onSeek: handleSeek,
		onTrimTimelineSpan: handleTrimTimelineSpan,
		onRemoveTrimRanges: handleRemoveTrimRanges,
		onSetWordText: handleSetWordText,
		onInsertWord: handleInsertWord,
		onRemoveWords: handleRemoveWords,
		onWriteDocument: handleStudioWrite,
		onTranscribe: handleTranscribe,
		canTranscribe: hasAsset,
		isTranscribing: transcriptGate.state === "pending",
		blocked:
			transcriptGate.state === "blocked" && transcriptGate.reason
				? { reason: transcriptGate.reason, message: transcriptGate.message }
				: undefined,
	};

	const dockInspectorLabel = te("shell.dockInspector");
	const dockChatLabel = te("shell.dockChat");
	const dockPreviewLabel = te("shell.dockPreview");
	// While a panel is being dragged, the panel itself dims and whichever panel sits in the
	// hovered slot gets the drop highlight. No full-body overlay — the real panels preview
	// the swap directly.
	const dockStateFor = (panel: DockPanel): "dragging" | "target" | null => {
		if (!dockDrag) return null;
		if (dockDrag.panel === panel) return "dragging";
		if (dockDrag.target == null) return null;
		return bodyPanels[dockDrag.target] === panel ? "target" : null;
	};
	const inspectorDockGrip = (
		<Tooltip content={dockInspectorLabel} side={inspectorSide === "left" ? "right" : "left"}>
			<button
				type="button"
				className={v4.dockGrip}
				aria-label={dockInspectorLabel}
				onPointerDown={(e) => startDockDrag("inspector", e)}
				onKeyDown={(e) => {
					if (e.key !== "Enter" && e.key !== " ") return;
					e.preventDefault();
					cycleDockPanel("inspector");
				}}
			>
				<GripVertical size={16} />
			</button>
		</Tooltip>
	);
	const chatDockGrip = (
		<Tooltip content={dockChatLabel} side="bottom">
			<button
				type="button"
				className={v4.dockGrip}
				aria-label={dockChatLabel}
				onPointerDown={(e) => startDockDrag("chat", e)}
				onKeyDown={(e) => {
					if (e.key !== "Enter" && e.key !== " ") return;
					e.preventDefault();
					cycleDockPanel("chat");
				}}
			>
				<GripVertical size={14} />
			</button>
		</Tooltip>
	);
	const previewDockGrip = (
		<Tooltip content={dockPreviewLabel} side="bottom">
			<button
				type="button"
				className={v4.previewDockGrip}
				aria-label={dockPreviewLabel}
				onPointerDown={(e) => startDockDrag("preview", e)}
				onKeyDown={(e) => {
					if (e.key !== "Enter" && e.key !== " ") return;
					e.preventDefault();
					cycleDockPanel("preview");
				}}
			>
				<GripVertical size={14} />
			</button>
		</Tooltip>
	);

	if (booting) {
		return (
			<div
				className="flex flex-col items-center justify-center gap-3 h-screen bg-[var(--bg)]"
				data-testid="editor-booting"
			>
				<svg
					className="animate-spin text-[var(--brand)]"
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					width={28}
					height={28}
				>
					<circle
						className="opacity-25"
						cx="12"
						cy="12"
						r="10"
						stroke="currentColor"
						strokeWidth="4"
					/>
					<path
						className="opacity-75"
						fill="currentColor"
						d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
					/>
				</svg>
				<span className="text-[var(--muted)] text-sm">{te("loadingEditor")}</span>
			</div>
		);
	}

	return (
		<div
			className={v4.app}
			data-chat-layout={chatIsSidebar ? "sidebar" : "inline"}
			style={
				{
					gridTemplateRows: `58px 1fr ${timelineHeightPx}px`,
					...(appGridColumns ? { gridTemplateColumns: appGridColumns } : {}),
				} as React.CSSProperties
			}
		>
			<NativePlaybackSync
				visibleClips={visibleClips}
				clips={clips}
				playUneditedTimeline={voiceoverRecording}
			/>
			<EditorTopBar
				projectTitle={project?.title ?? null}
				dirty={dirty}
				canExport={hasAsset}
				// The stacks are plain arrays, not state; every push or pop comes with a document
				// write, which re-renders this shell, so reading them here is never stale.
				canUndo={undoStack.length > 0}
				canRedo={redoStack.length > 0}
				chatOpen={chatOpen}
				actions={{
					goHome: () => void handleGoHome(),
					recordAgain: () => void handleRecordAgain(),
					openProject: () => void requestProjectDialog("open"),
					manageRecordings: () => setManageRecordingsOpen(true),
					newProject: () => void requestProjectDialog("new"),
					save: () => void handleSave(),
					export: handleExport,
					openSettings: handleOpenSettings,
					renameProject: handleRenameProject,
					toggleChat: () => setChatOpen((v) => !v),
					openProviderSettings: () => openDialog("providers"),
					openSystemSettings: () => {
						void window.electronAPI?.openSystemSettings?.().catch((err) => {
							console.warn("[editor] failed to open system settings:", err);
						});
					},
					showAbout: handleShowAbout,
					checkForUpdates: handleCheckForUpdates,
					undo: runUndo,
					redo: runRedo,
				}}
			/>

			<div
				ref={bodyRef}
				className={chatIsSidebar ? `${v4.body} ${v4.bodySidebar}` : v4.body}
				data-panel-layout={visiblePanels.join("-")}
				style={
					{
						gridTemplateColumns: bodyColumns,
						...(inspectorWidthPx != null ? { "--inspector-w": `${inspectorWidthPx}px` } : {}),
					} as React.CSSProperties
				}
			>
				<FloatingInspector
					facet={facet}
					open={inspectorOpen}
					dockSide={inspectorSide}
					dockOrder={chatIsSidebar ? undefined : inspectorBodySlot}
					dockColumn={chatIsSidebar ? inspectorSlot + 1 : undefined}
					dockState={dockStateFor("inspector")}
					dockGrip={inspectorDockGrip}
					tl={tl}
					onFacetChange={(f) => {
						setSelectedCaptionId(null);
						setFacet(f);
						setInspectorOpen(true);
					}}
					onToggleOpen={() => {
						setSelectedCaptionId(null);
						setInspectorOpen((v) => !v);
					}}
					onResizeStart={startInspectorResize}
					clips={tl.clips}
					onEditClip={setEditClipTarget}
					onAddToTimeline={handleDropAsset}
					transcriptProps={transcriptProps}
				/>
				<section
					ref={stageRef}
					className={v4.stage}
					style={
						chatIsSidebar ? { gridColumn: previewSlot + 1, gridRow: 2 } : { order: previewBodySlot }
					}
					data-dock-state={dockStateFor("preview") ?? undefined}
					aria-label={te("shell.previewStage")}
				>
					<div className={v4.stageInner}>
						<PreviewHeader
							dockGrip={previewDockGrip}
							onOpenComposition={() => {
								setSelectedCaptionId(null);
								setFacet("effects");
								setInspectorOpen(true);
							}}
						/>
						<div className={v4.stageCanvas}>
							<Preview
								hasProject={hasProject}
								hasAsset={hasAsset}
								videoSources={videoSources}
								// While the timeline is empty the preview mounts this asset rather
								// than whichever one sorts first, so the clip `handleLoadedMetadata`
								// seeds comes from the video it is sized against.
								primaryAssetId={document?.project.primaryAssetId}
								// Imported audio tracks (issue #350). `videoSources` already
								// resolves a URL for every asset (audio included), so it doubles as
								// the audio source list; VirtualPreview looks each track up by assetId.
								// Nothing already on the timeline plays while a take is being
								// recorded. On speakers it bleeds straight into the microphone
								// and lands in the new take; even on headphones, narrating over
								// an earlier voiceover is not what the button offers. The video
								// itself keeps playing — that is what the user is narrating to.
								audioTracks={voiceoverRecording ? NO_AUDIO_TRACKS : tl.audioTracks}
								audioSources={videoSources}
								clips={clips}
								zoomRegions={tl.zoomRegions}
								speedRegions={tl.speedRegions}
								playUneditedTimeline={voiceoverRecording}
								cameraFullscreenRegions={tl.cameraFullscreenRegions}
								trimRanges={tl.trimRanges}
								selectedZoomRegionId={tl.selection?.kind === "zoom" ? tl.selection.id : null}
								onZoomFocusChange={tl.updateZoomFocusLive}
								onZoomFocusCommit={() => void tl.commitZoomFocus()}
								annotationRegions={tl.annotationRegions}
								selectedAnnotationId={tl.selection?.kind === "annotation" ? tl.selection.id : null}
								onSelectAnnotation={(id) => tl.selectRegion("annotation", id)}
								// Live seulement : appelé à chaque mouvement de souris pour que le
								// compositeur natif suive le geste. L'écriture disque se fait une fois,
								// au relâchement, via `onAnnotationCommit`.
								onAnnotationChange={tl.updateAnnotationLive}
								onAnnotationBlurDataChange={(id, blurData) =>
									tl.updateAnnotationLive(id, { blurData })
								}
								onAnnotationCommit={() => void tl.commitAnnotationChange()}
								captionCues={captions.cues}
								captionSettings={captions.settings}
								selectedCaptionId={selectedCaptionId}
								onSelectCaption={handleSelectCaption}
								seekTarget={seekTarget}
								onTimeChange={handleTimeChange}
								onSeek={handleSeek}
								onLoadedMetadata={handleLoadedMetadata}
								onVideoElement={setVideoElement}
								cancelPendingPlaybackRef={cancelPendingPlaybackRef}
								playing={playing}
							/>
							{document?.project.presentationMode === "voiceover" ? (
								<div className={v4.voiceoverStageOverlay}>
									<AppendRecordingButton onAppend={handleAppendRecording} />
								</div>
							) : null}
						</div>
					</div>
				</section>

				{chatOpen ? (
					<aside
						className={chatIsSidebar ? `${v4.agent} ${v4.agentSidebar}` : v4.agent}
						data-side={chatSide}
						data-chat-panel="true"
						style={
							chatIsSidebar
								? { gridColumn: chatSlot + 1, gridRow: "2 / 4" }
								: { order: bodyPanels.indexOf("chat") }
						}
						data-dock-state={dockStateFor("chat") ?? undefined}
						aria-label={te("shell.aiEditor")}
					>
						<ChatStripPanel
							dockGrip={chatIsSidebar ? undefined : chatDockGrip}
							fullHeight={chatIsSidebar}
							onToggleFullHeight={toggleChatFullHeight}
						/>
						<div
							className={v4.chatResizeHandle}
							style={{ left: chatSide === "left" ? "100%" : "0px" }}
							role="separator"
							aria-orientation="vertical"
							aria-label={te("shell.resizeChatPanel")}
							onPointerDown={startChatResize}
						/>
					</aside>
				) : null}
			</div>

			{/* Timeline footer. */}
			<div
				style={{
					position: "relative",
					gridRow: 3,
					...(timelineGridColumn ? { gridColumn: timelineGridColumn } : {}),
					minHeight: 0,
					background: "var(--bg)",
					borderTop: "1px solid var(--shell-rule)",
				}}
			>
				<div
					className={v4.timelineResizeHandle}
					role="separator"
					aria-orientation="horizontal"
					aria-label={te("shell.resizeTimeline")}
					onPointerDown={startTimelineResize}
				/>
				<V4Timeline
					onVisualRowCountChange={setVisualRowCount}
					onTrackScaleChange={setTrackScale}
					tl={tl}
					setCurrentTime={handleSeek}
					canSeek={canSeek}
					seekEpochRef={voiceoverSeekEpochRef}
					onDropAsset={handleDropAsset}
					onDropPreset={handleDropPreset}
					videoSources={videoSources}
					playing={playing}
					onTogglePlay={togglePlay}
					onAddVoiceover={openVoiceoverFlow}
					voiceoverActions={
						document?.project.presentationMode === "voiceover"
							? {
									onSupplementScreen: () => startScreenSupplement(),
									onCopyPrompt: () => void handleCopyVoiceoverPrompt(),
									rail: <ScreenClipRail onAppendRecording={handleAppendRecording} />,
								}
							: undefined
					}
					onEditClip={setEditClipTarget}
					selectedCaptionId={selectedCaptionId}
					onSelectCaption={handleSelectCaption}
					onOpenInspector={() => setInspectorOpen(true)}
				/>
			</div>

			{/* Modals */}
			<OpenProjectModal
				open={openProjectOpen}
				onClose={() => setOpenProjectOpen(false)}
				projects={projectSummaries}
				activeProjectId={projectId}
				onSelect={handleSelectProject}
				onDelete={handleDeleteProject}
				loadRecordings={nativeBridgeClient.aiEdition.recordings}
				onBrowse={handleBrowseProject}
			/>
			<ManageRecordingsModal
				open={manageRecordingsOpen}
				onClose={() => setManageRecordingsOpen(false)}
				loadRecordings={handleListRecordings}
				deleteRecordings={handleDeleteRecordings}
				onReveal={(filePath) => void window.electronAPI?.revealInFolder?.(filePath)}
			/>
			<NewProjectModal
				open={newProjectOpen}
				onClose={() => setNewProjectOpen(false)}
				onCreate={handleCreateProject}
			/>
			<EditClipModal
				open={editClipTarget !== null}
				onClose={() => setEditClipTarget(null)}
				clip={editClipTarget}
				clipIndex={
					editClipTarget
						? Math.max(
								1,
								(document?.timeline.clips.findIndex((c) => c.id === editClipTarget.id) ?? -1) + 1,
							)
						: undefined
				}
				clipCount={document?.timeline.clips.length}
				assetMeta={
					editClipTarget
						? {
								label:
									document?.assets.find((a) => a.id === editClipTarget.assetId)?.label ??
									editClipTarget.assetId,
								durationSec: document?.assets.find((a) => a.id === editClipTarget.assetId)
									?.durationSec,
							}
						: null
				}
				videoSources={videoSources}
				onApply={(sStart, sEnd, cropRegion, rotation) => {
					if (!editClipTarget) return;
					const clipId = editClipTarget.id;
					// One user action, one document, one save. This used to be two calls —
					// `updateClipSourceRange` then `updateClipCrop` — each building its next
					// document from the same pre-Apply one, so the second write clobbered the
					// first and one of the two edits vanished silently (#355). It goes on the
					// shared write queue for the same reason every other timeline edit does:
					// so it can't clobber, or be clobbered by, a save already in flight.
					void enqueueTimelineWrite(() =>
						tl.applyClipEdit(clipId, sStart, sEnd, cropRegion, rotation),
					);
					setEditClipTarget(null);
				}}
				onSplit={(sourceSec) => {
					if (!editClipTarget) return;
					const timelineSec =
						editClipTarget.timelineStartSec + (sourceSec - editClipTarget.sourceStartSec);
					const clipId = editClipTarget.id;
					void enqueueTimelineWrite(() => tl.splitClipAtPlayhead(clipId, timelineSec));
					setEditClipTarget(null);
				}}
				onDuplicate={() => {
					if (!editClipTarget) return;
					const clipId = editClipTarget.id;
					void enqueueTimelineWrite(() => tl.duplicateClip(clipId));
					setEditClipTarget(null);
				}}
				onDelete={() => {
					if (!editClipTarget) return;
					const clipId = editClipTarget.id;
					void enqueueTimelineWrite(() => tl.removeClip(clipId));
					setEditClipTarget(null);
				}}
			/>
			<RecordAgainConfirmModal
				open={recordAgainConfirmOpen}
				onClose={() => setRecordAgainConfirmOpen(false)}
				onConfirm={() => void handleConfirmRecordAgain()}
			/>
			<UnsavedChangesModal
				open={unsavedPrompt !== null}
				onClose={() => {
					unsavedPrompt?.resolve("cancel");
					if (unsavedPromptRef.current === unsavedPrompt) unsavedPromptRef.current = null;
					setUnsavedPrompt(null);
				}}
				action={unsavedPrompt?.action ?? "new"}
				onChoose={handleConfirmUnsaved}
			/>
			<ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} document={document} />
			<AddAudioLayerDialog
				open={voiceoverFlow !== null}
				maxDurationSec={voiceoverFlow?.maxDurationSec ?? 0}
				onClose={() => {
					// Belt and braces: the recorder's own stop handler clears this, but a
					// flow that ends any other way must not leave the timeline muted.
					if (voiceoverActiveRef.current) handleVoiceoverRecordingStop();
					setVoiceoverFlow(null);
				}}
				onComplete={(assetId, durationSec) => {
					void handleVoiceoverReady(assetId, durationSec);
				}}
				onRecordingStart={handleVoiceoverRecordingStart}
				onRecordingStop={handleVoiceoverRecordingStop}
				onRecordingPause={handleVoiceoverRecordingPause}
				onRecordingResume={handleVoiceoverRecordingResume}
			/>
		</div>
	);
}
