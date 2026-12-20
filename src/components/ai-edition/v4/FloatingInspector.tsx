import {
	AudioLines,
	Camera,
	ChevronLeft,
	ChevronRight,
	FileText,
	FolderOpen,
	MousePointer2,
	SlidersHorizontal,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { TOOLTIP_GAP_PX, Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutClip } from "@/lib/ai-edition/schema";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import {
	AudioPane,
	AudioTrackPane,
	CursorPane,
	LayoutPane,
	TranscriptPane,
	VideoEffectsPane,
} from "../RightPanes";
import { useHasRecordedCursor } from "../recordedCursorTypes";
import styles from "./EditorShellV4.module.css";
import { MediaLibraryPane } from "./MediaLibraryPane";

type TimelineApi = ReturnType<typeof useTimeline>;

// One "captions" inspector holds captions and transcript together: the caption list,
// word-level editing and style live as views inside it, so there is a single entry
// point and a single close. See issue #560 and the caption/transcript unification.
export type Facet = "media" | "effects" | "layout" | "audio" | "cursor" | "transcript";

const FACETS: Array<{ id: Facet; labelKey: string; icon: typeof SlidersHorizontal }> = [
	// The media library is the first rail tab: import videos, images and audio, or
	// drop in one of the bundled presets without leaving the editor.
	{ id: "media", labelKey: "facets.media", icon: FolderOpen },
	// Background is a SECTION of this facet now, not a facet of its own — see
	// VideoEffectsPane for why the split had nowhere to sit.
	{ id: "effects", labelKey: "effects.title", icon: SlidersHorizontal },
	{ id: "layout", labelKey: "layout.title", icon: Camera },
	{ id: "audio", labelKey: "audio.title", icon: AudioLines },
	{ id: "cursor", labelKey: "cursor.title", icon: MousePointer2 },
	{ id: "transcript", labelKey: "facets.captions", icon: FileText },
];

// The rail's own padding and border (6px + 1px) come on top of the usual gap, so the gap is
// measured from the rail's edge, not from the button's. The rail sits on the outer edge of the
// docked side, so its tooltips open inward toward the preview on the opposite side.
const RAIL_TOOLTIP_GAP_PX = TOOLTIP_GAP_PX + 7;

type TranscriptProps = ComponentProps<typeof TranscriptPane>;

interface FloatingInspectorProps {
	facet: Facet;
	open: boolean;
	onFacetChange: (facet: Facet) => void;
	onToggleOpen: () => void;
	/** Which side of the preview the inspector is docked on. On the right the pane/rail order
	 *  flips so the rail stays on the outer edge next to the preview. */
	dockSide?: "left" | "right";
	/** Slot in the shell's grid body, so the inspector can sit before or after the preview. */
	dockOrder?: number;
	/** Explicit 1-based column when the body dissolves into the app grid during full-height chat. */
	dockColumn?: number;
	/** Docking drag feedback: dims the source panel, highlights the hovered swap target. */
	dockState?: "dragging" | "target" | null;
	/** Pointer-down grip rendered at the top of the facet rail; the shell owns the docking drag. */
	dockGrip?: ReactNode;
	/** Starts a horizontal drag on the inspector's right edge; the shell owns the width so the
	 *  preview's left inset follows the same value. */
	onResizeStart?: (e: React.PointerEvent) => void;
	/** Clips on the timeline: a selected clip opens ClipPane, and ClipPane's edit
	 * action opens EditClipModal. */
	clips: AxcutClip[];
	onEditClip: (clip: AxcutClip) => void;
	/** Adds a library asset to the timeline (video/still clip or audio track). */
	onAddToTimeline: (assetId: string) => Promise<void>;
	transcriptProps: TranscriptProps;
	/** Drives the selected-element settings pane (zoom/speed/annotation/trim) —
	 * takes over the inspector, forcing it open, whenever a timeline region is
	 * selected. Clicking elsewhere on the timeline clears the selection
	 * (see V4Timeline's empty-area click handler) which closes this pane. */
	tl: TimelineApi;
}

export function FloatingInspector({
	facet: chosenFacet,
	open,
	onFacetChange,
	onToggleOpen,
	dockSide = "left",
	dockOrder,
	dockColumn,
	dockState,
	dockGrip,
	onResizeStart,
	clips,
	onEditClip,
	onAddToTimeline,
	transcriptProps,
	tl,
}: FloatingInspectorProps) {
	const ts = useScopedT("settings");
	const te = useScopedT("editor");
	// A take with no cursor data (recorded with the system cursor, or imported) has nothing for
	// the cursor settings to act on, so that facet is not offered: never shown while the answer is
	// unknown, and a choice of it that lost its footing falls back to the first facet.
	const hasCursor = useHasRecordedCursor() === true;
	const facets = hasCursor ? FACETS : FACETS.filter(({ id }) => id !== "cursor");
	// Literal keys, one call each, so `npm run i18n:check` resolves them (a key held in FACETS
	// would not be checked).
	const railTips: Record<Facet, string> = {
		media: ts("facets.tips.media"),
		effects: ts("facets.tips.effects"),
		layout: ts("facets.tips.layout"),
		audio: ts("facets.tips.audio"),
		cursor: ts("facets.tips.cursor"),
		transcript: ts("facets.tips.transcript"),
	};
	const facet = facets.some(({ id }) => id === chosenFacet) ? chosenFacet : facets[0].id;
	const railTooltip = {
		side: dockSide === "left" ? ("right" as const) : ("left" as const),
		sideOffset: RAIL_TOOLTIP_GAP_PX,
	};
	const selection = tl.selection;
	// An imported audio track is selected (issue #350) — like a region selection it
	// takes over the inspector body with its own pane (see AudioTrackPane).
	const audioTrackSelected = Boolean(tl.selectedAudioTrackId);
	const clipSelected = clips.some((clip) => clip.id === tl.clipSelection);
	const effectiveOpen = open || selection !== null || audioTrackSelected || clipSelected;
	return (
		<div
			className={styles.inspectorWrap}
			data-side={dockSide}
			data-dock-state={dockState ?? undefined}
			style={{
				order: dockOrder,
				...(dockColumn != null ? { gridColumn: dockColumn, gridRow: 2 } : {}),
			}}
		>
			{effectiveOpen ? (
				<div className={styles.inspector} data-inspector-panel="">
					{selection ? (
						<SelectionPane tl={tl} onClose={() => tl.clearSelection()} />
					) : audioTrackSelected ? (
						<AudioTrackPane tl={tl} onClose={() => tl.clearSelection()} />
					) : clipSelected ? (
						<ClipPane
							clips={clips}
							tl={tl}
							onEditClip={onEditClip}
							onClose={() => tl.clearSelection()}
						/>
					) : (
						<FacetBody
							facet={facet}
							onCollapse={onToggleOpen}
							onAddToTimeline={onAddToTimeline}
							transcriptProps={transcriptProps}
							dockSide={dockSide}
						/>
					)}
				</div>
			) : null}
			{effectiveOpen && onResizeStart ? (
				<div
					className={styles.inspectorResizeHandle}
					role="separator"
					aria-orientation="vertical"
					aria-label={te("shell.resizeInspector")}
					onPointerDown={onResizeStart}
				/>
			) : null}
			<div className={styles.facetRail}>
				{dockGrip}
				{facets.map(({ id, labelKey, icon: Icon }) => (
					// The name is the pane's title; the tip says what the pane holds. They are two keys
					// because the title is also the pane's heading and cannot carry the list.
					<Tooltip key={id} content={railTips[id]} {...railTooltip}>
						<button
							type="button"
							aria-label={ts(labelKey)}
							aria-pressed={
								!selection && !audioTrackSelected && !clipSelected && open && facet === id
							}
							onClick={() => {
								// Switching facets while an element is selected should show
								// the facet, not leave the selection pane on top of it.
								if (selection || audioTrackSelected || clipSelected) tl.clearSelection();
								if (facet === id && open) {
									onToggleOpen();
								} else {
									onFacetChange(id);
								}
							}}
						>
							<Icon size={17} />
						</button>
					</Tooltip>
				))}
			</div>
		</div>
	);
}

import { ClipPane } from "./inspector/ClipPane";
import { wrap } from "./inspector/primitives";
import { SelectionPane } from "./inspector/SelectionPane";

export {
	AnnotationSizeControl,
	AnnotationSizeField,
	SpeedControl,
	ZoomLevelControl,
} from "./inspector/controls";

function FacetBody({
	facet,
	onCollapse,
	onAddToTimeline,
	transcriptProps,
	dockSide,
}: {
	facet: Facet;
	onCollapse: () => void;
	onAddToTimeline: (assetId: string) => Promise<void>;
	transcriptProps: TranscriptProps;
	dockSide: "left" | "right";
}) {
	const te = useScopedT("editor");
	const CollapseIcon = dockSide === "left" ? ChevronLeft : ChevronRight;
	// A small collapse affordance floated over the reused pane header.
	const collapse = (
		<Tooltip content={te("inspector.collapseInspector")}>
			<button
				type="button"
				aria-label={te("inspector.collapseInspector")}
				onClick={onCollapse}
				style={{
					position: "absolute",
					top: 12,
					right: 12,
					width: 30,
					height: 30,
					display: "grid",
					placeItems: "center",
					borderRadius: 10,
					color: "var(--muted)",
					background: "var(--surface-1)",
					border: 0,
					cursor: "pointer",
					zIndex: 5,
				}}
			>
				<CollapseIcon size={16} />
			</button>
		</Tooltip>
	);

	if (facet === "media") {
		return wrap(collapse, <MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
	}
	if (facet === "layout") return wrap(collapse, <LayoutPane />);
	if (facet === "audio") return wrap(collapse, <AudioPane />);
	if (facet === "cursor") return wrap(collapse, <CursorPane />);
	if (facet === "transcript") return wrap(collapse, <TranscriptPane {...transcriptProps} />);
	// `effects` is the fallthrough rather than a branch of its own: the union has no
	// tail left now that captions is a popover, and a `never` check here would only
	// restate what the type already says.
	return wrap(collapse, <VideoEffectsPane />);
}
