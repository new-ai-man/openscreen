import {
	AudioLines,
	Camera,
	ChevronLeft,
	FileText,
	MousePointer2,
	Pencil,
	SlidersHorizontal,
} from "lucide-react";
import type { ComponentProps } from "react";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TOOLTIP_GAP_PX, Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutClip } from "@/lib/ai-edition/schema";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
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

type TimelineApi = ReturnType<typeof useTimeline>;

// One "captions" inspector holds captions and transcript together: the caption list,
// word-level editing and style live as views inside it, so there is a single entry
// point and a single close. See issue #560 and the caption/transcript unification.
export type Facet = "effects" | "layout" | "audio" | "cursor" | "transcript";

const FACETS: Array<{ id: Facet; labelKey: string; icon: typeof SlidersHorizontal }> = [
	// Background is a SECTION of this facet now, not a facet of its own — see
	// VideoEffectsPane for why the split had nowhere to sit.
	{ id: "effects", labelKey: "effects.title", icon: SlidersHorizontal },
	{ id: "layout", labelKey: "layout.title", icon: Camera },
	{ id: "audio", labelKey: "audio.title", icon: AudioLines },
	{ id: "cursor", labelKey: "cursor.title", icon: MousePointer2 },
	{ id: "transcript", labelKey: "facets.captions", icon: FileText },
];

// The rail is a column against the right edge, so its tooltips open to the left: above or below
// they would cover the next button. The rail's own padding and border (6px + 1px) come on top of
// the usual gap, so the gap is measured from the rail's edge, not from the button's.
const RAIL_TOOLTIP = { side: "right", sideOffset: TOOLTIP_GAP_PX + 7 } as const;

type TranscriptProps = ComponentProps<typeof TranscriptPane>;

interface FloatingInspectorProps {
	facet: Facet;
	open: boolean;
	onFacetChange: (facet: Facet) => void;
	onToggleOpen: () => void;
	/** Starts a horizontal drag on the inspector's right edge; the shell owns the width so the
	 *  preview's left inset follows the same value. */
	onResizeStart?: (e: React.PointerEvent) => void;
	/** Clips on the timeline, for the "Edit clip" picker — crop + trim now live
	 * per-clip (see clipSchema.cropRegion) instead of behind a document-wide
	 * facet, so this button opens EditClipModal directly instead of routing
	 * through a facet body. */
	clips: AxcutClip[];
	onEditClip: (clip: AxcutClip) => void;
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
	onResizeStart,
	clips,
	onEditClip,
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
		effects: ts("facets.tips.effects"),
		layout: ts("facets.tips.layout"),
		audio: ts("facets.tips.audio"),
		cursor: ts("facets.tips.cursor"),
		transcript: ts("facets.tips.transcript"),
	};
	const facet = facets.some(({ id }) => id === chosenFacet) ? chosenFacet : facets[0].id;
	const [clipPickerOpen, setClipPickerOpen] = useState(false);
	const selection = tl.selection;
	// An imported audio track is selected (issue #350) — like a region selection it
	// takes over the inspector body with its own pane (see AudioTrackPane).
	const audioTrackSelected = Boolean(tl.selectedAudioTrackId);
	const clipSelected = clips.some((clip) => clip.id === tl.clipSelection);
	const effectiveOpen = open || selection !== null || audioTrackSelected || clipSelected;
	return (
		<div className={styles.inspectorWrap}>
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
						<FacetBody facet={facet} onCollapse={onToggleOpen} transcriptProps={transcriptProps} />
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
				{facets.map(({ id, labelKey, icon: Icon }) => (
					// The name is the pane's title; the tip says what the pane holds. They are two keys
					// because the title is also the pane's heading and cannot carry the list.
					<Tooltip key={id} content={railTips[id]} {...RAIL_TOOLTIP}>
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
				{/* A portal, like the timeline's menus: drawn inside the stage, the list was clipped by
				    the stage's edge, and the rows past it sat under the timeline, out of reach. */}
				<Popover open={clipPickerOpen && clips.length > 1} onOpenChange={setClipPickerOpen}>
					<Tooltip content={te("inspector.editClipTip")} {...RAIL_TOOLTIP}>
						<PopoverTrigger asChild>
							<button
								type="button"
								aria-label={te("editClipDialog.title")}
								aria-haspopup={clips.length > 1 ? "menu" : undefined}
								aria-expanded={clips.length > 1 ? clipPickerOpen : undefined}
								onClick={(event) => {
									if (selection || audioTrackSelected || clipSelected) tl.clearSelection();
									if (clips.length > 1) return;
									// One clip or none: no menu to open (Radix skips a prevented click).
									event.preventDefault();
									if (clips.length === 1) onEditClip(clips[0]);
								}}
							>
								<Pencil size={17} />
							</button>
						</PopoverTrigger>
					</Tooltip>
					<PopoverContent
						side="right"
						align="start"
						sideOffset={RAIL_TOOLTIP.sideOffset}
						collisionPadding={12}
						animated={false}
						className="w-auto border-0 bg-transparent p-0 shadow-none"
						onCloseAutoFocus={(event) => {
							// The clip's dialog has the focus by then: handing it back to this button would
							// leave it behind the dialog.
							if (document.activeElement !== document.body) event.preventDefault();
						}}
					>
						<div
							role="menu"
							aria-label={te("editClipDialog.pickClipTitle")}
							style={{
								minWidth: 200,
								maxHeight: 320,
								overflowY: "auto",
								background: "var(--surface-1)",
								border: "1px solid var(--border)",
								borderRadius: 12,
								boxShadow: "var(--elev-pop)",
								backdropFilter: "blur(18px)",
								padding: 6,
							}}
						>
							<p
								style={{
									margin: "4px 8px 6px",
									font: "600 12px/1.3 var(--font-body)",
									color: "var(--fg-2)",
								}}
							>
								{te("editClipDialog.pickClipTitle")}
							</p>
							{clips.map((clip, index) => (
								<button
									key={clip.id}
									type="button"
									role="menuitem"
									onClick={() => {
										setClipPickerOpen(false);
										onEditClip(clip);
									}}
									style={{
										display: "flex",
										flexDirection: "column",
										alignItems: "flex-start",
										width: "100%",
										padding: "7px 8px",
										border: "none",
										borderRadius: 8,
										background: "transparent",
										color: "var(--fg)",
										cursor: "pointer",
										textAlign: "left",
									}}
								>
									<span style={{ font: "600 13px var(--font-display)" }}>
										{te("editClipDialog.clipLabel", { index: index + 1 })}
									</span>
									<span
										style={{
											font: "500 12px var(--font-body)",
											fontVariantNumeric: "tabular-nums",
											color: "var(--muted)",
										}}
									>
										{formatSeconds(clip.timelineStartSec)}–{formatSeconds(clip.timelineEndSec)}
									</span>
								</button>
							))}
						</div>
					</PopoverContent>
				</Popover>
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
	transcriptProps,
}: {
	facet: Facet;
	onCollapse: () => void;
	transcriptProps: TranscriptProps;
}) {
	const te = useScopedT("editor");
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
				<ChevronLeft size={16} />
			</button>
		</Tooltip>
	);

	if (facet === "layout") return wrap(collapse, <LayoutPane />);
	if (facet === "audio") return wrap(collapse, <AudioPane />);
	if (facet === "cursor") return wrap(collapse, <CursorPane />);
	if (facet === "transcript") return wrap(collapse, <TranscriptPane {...transcriptProps} />);
	// `effects` is the fallthrough rather than a branch of its own: the union has no
	// tail left now that captions is a popover, and a `never` check here would only
	// restate what the type already says.
	return wrap(collapse, <VideoEffectsPane />);
}
