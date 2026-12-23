// Leaf components and geometry for V4Timeline (third batch refactor).
import { Music } from "lucide-react";
import {
	memo,
	type KeyboardEvent as ReactKeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	useMemo,
} from "react";

import { useScopedT } from "@/contexts/I18nContext";

import { useAudioPeaks } from "@/hooks/useAudioPeaks";
import { useVideoFilmstrip } from "@/hooks/useVideoFilmstrip";
import { AUDIO_LANE_PAD_PX, AUDIO_ROW_HEIGHT_PX } from "@/lib/ai-edition/document/audioTracks";

import type { AxcutAudioTrack } from "@/lib/ai-edition/schema";
import { audioGainScalar } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";

import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";

import { formatSec } from "@/lib/ai-edition/timeline/format";

import styles from "./EditorShellV4.module.css";

import { LayoutPicker } from "./LayoutPicker";

export const AI_ENHANCE_PROMPT =
	"Cut the dead time in this recording: long pauses, silences, and idle stretches where nothing is being said or done. Keep the pacing tight and natural, and do not cut anything a viewer needs. Apply the edits directly to the timeline.";

export type TimelineApi = ReturnType<typeof useTimeline>;

export { ASSET_MIME } from "./mediaDrag";

export type ToolId = "cut" | "comment" | "speed" | "spotlight" | "magnifier";

// "Nice" ruler steps, from a 20th of a second up to an hour. The one that gets
// used depends on the zoom (see rulerTicks), so the ladder has to cover both a
// 5-second span blown up across the panel and a two-hour recording.
export const TICK_STEPS_SEC = [
	0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
];
/** Smallest gap two ruler labels may sit at — the step grows until they clear it. */
export const MIN_LABEL_GAP_PX = 76;
/** Unlabelled ticks drawn between two labelled ones. */
export const MINOR_PER_MAJOR = 5;

// ── lane-pill screen geometry ───────────────────────────────────────
// A pill's width IS its duration — there is no minimum beyond the 1px the CSS
// keeps so a very short region doesn't vanish entirely. The floor used to be
// `max(1.5%, …)` of the whole timeline, a percentage and therefore a DURATION:
// on a 30-minute recording every region shorter than 27 s was drawn as if it
// lasted 27 s, at every zoom level, so agent-placed zooms and trims lied about
// what they covered and touching ones merged into one visual block.
//
// What a pill needs room FOR (two resize handles, a label) is a question about
// its width in PIXELS at the current zoom, which is what pillAffordance answers.
/** Grab-strip width of one resize handle — mirrors .lanePillHandle in the CSS. */
const PILL_HANDLE_PX = 6;
/** Clear body left between two inside-mounted handles. Under this the handles
 *  would meet (or overlap) and a "move" drag would silently become a resize —
 *  the point at which the pill flips to the compact geometry below. */
const PILL_MOVE_PX = 6;
/** Two handles + a grabbable body: the narrowest pill that can host its own
 *  chrome inside its box. */
const PILL_HANDLES_MIN_PX = PILL_HANDLE_PX * 2 + PILL_MOVE_PX;
/**
 * Compact pills keep BOTH affordances by moving the chrome outside the box:
 * handle | gap | «the pill» | gap | handle. The gaps belong to the move target
 * (the pill's ::after strip widens by exactly this much), so even a 1px pill
 * offers ~8px to grab for a move and 6px on each side to resize — at every zoom,
 * at every duration. Mirrors .lanePillCompact in the CSS.
 */
const PILL_MOVE_GAP_PX = 4;
/** Offset of an outside-mounted handle from the pill's edge. */
export const PILL_HANDLE_OUT_PX = PILL_HANDLE_PX + PILL_MOVE_GAP_PX;
/** Icon (11px) + the pill's own padding (15px): below this, content is pure
 *  overflow — the lane's colour already says which kind it is, and the title
 *  attribute still gives the value on hover. */
const PILL_CONTENT_MIN_PX = 34;
/** Edge-snap radius while dragging a pill, in screen px. */
export const PILL_SNAP_PX = 8;
// One audio pill's height, the vertical step between stacked rows, and lane padding
// are defined in audioTracks.ts and imported above.
// The size a newly created pill aims for (PILL_CREATE_PX) lives in
// timeline/newRegionDuration, because the keyboard shortcuts create regions too
// and they are handled in NewEditorShell, outside this component.
/** Visual separation between two clip cards. Taken off each clip's own width
 *  (see .tlClip) rather than inserted between them, so it cannot displace the
 *  clips that follow — which is what a flex `gap` did, once per junction. */
/** Below this a clip cannot show a label and a delete button inside itself. */
export const NARROW_CLIP_PX = 120;
// Two 30px buttons, their 6px gap and the 6px gap beside the clip (see the CSS).
export const NARROW_CLIP_CONTROLS_OUTSET_PX = 72;
// Whether a card can also carry its edited duration. The label row is capped at
// `calc(100% - 50px)` so it clears the delete button, and everything in it but
// the duration is incompressible: the 30px edit button and the 8px gap after it.
// The timecode is the part that varies — `formatSec` never prints an hour field,
// so a clip past ten minutes reads `16:40.0` and one past a hundred `100:00.0` —
// so its width is measured with canvas `measureText` in the face
// `.tlClipDuration` actually renders, rather than guessed from a per-character
// average. Only where canvas is unavailable (jsdom) does the gate fall back to an
// estimate: 7px per character at 12px.
const CLIP_LABEL_RESERVE_PX = 50;
const CLIP_LABEL_FIXED_PX = 38;
const CLIP_LABEL_FALLBACK_CHAR_PX = 7;
// `.tlClipDuration` renders `500 12px/1.2 var(--font-body)`; canvas wants the
// same face without the line height, so the family comes from the token itself.
let durationMeasureCtx: CanvasRenderingContext2D | null | undefined;
function durationTextPx(text: string): number | undefined {
	if (durationMeasureCtx === undefined) {
		durationMeasureCtx = document.createElement("canvas").getContext("2d");
	}
	const ctx = durationMeasureCtx;
	if (ctx === null) return undefined;
	const family = getComputedStyle(document.documentElement).getPropertyValue("--font-body").trim();
	ctx.font = `500 12px ${family || "sans-serif"}`;
	// `.tlClipDuration` sets tabular numerals, which canvas cannot: there, every digit takes the
	// advance of the widest one, so count each digit at that width rather than at its own.
	let digitPx = 0;
	for (const digit of "0123456789") digitPx = Math.max(digitPx, ctx.measureText(digit).width);
	const others = text.replace(/[0-9]/g, "");
	return ctx.measureText(others).width + digitPx * (text.length - others.length);
}
export function cardFitsDuration(cardPx: number, text: string): boolean {
	const textPx = durationTextPx(text) ?? text.length * CLIP_LABEL_FALLBACK_CHAR_PX;
	return cardPx >= CLIP_LABEL_RESERVE_PX + CLIP_LABEL_FIXED_PX + textPx;
}

export const CLIP_GUTTER_PX = 6;

/** Enter and Space belong to the focused button. The shell's play/pause shortcut is Space on
 *  WINDOW and `preventDefault()`s it, which cancels the button's own activation, so the
 *  keystroke stops here, natively, and is not prevented. */
export function keepActivationKey(e: ReactKeyboardEvent) {
	if (e.key === "Enter" || e.key === " ") e.nativeEvent.stopPropagation();
}
/**
 * Shortest region a resize may leave behind — the storage grid itself (regions
 * are `Math.round`ed to whole ms, and coalesceRegionsForRuler's epsilon is 1 ms),
 * so nothing rounds away to a zero-length row. It replaced a flat 0.2 s floor,
 * which quietly refused the last 200 ms of every trim however far you zoomed in.
 * How SHORT a region can be is a data question; how PRECISELY you can aim at one
 * is the zoom's business, and the two were conflated.
 */
export const MIN_REGION_SEC = 0.001;

/**
 * How a pill's chrome is laid out at its current on-screen size.
 *
 * `compact` — the box is too narrow to hold handles AND a draggable body, so the
 * handles mount outside it (see PILL_MOVE_GAP_PX). Nothing is lost: move and
 * resize both stay reachable at any width and any zoom, the pill just stops
 * containing its own controls.
 *
 * `pxPerSec <= 0` means the panel hasn't been measured yet (first paint, jsdom).
 * Assume roomy rather than reflowing every pill's chrome for one frame.
 */
export function pillAffordance(
	durSec: number,
	pxPerSec: number,
): { compact: boolean; roomForLabel: boolean } {
	const widthPx = pxPerSec > 0 ? durSec * pxPerSec : Number.POSITIVE_INFINITY;
	const compact = widthPx < PILL_HANDLES_MIN_PX;
	// `!compact &&` is load-bearing, not belt-and-braces: .lanePillCompact turns
	// overflow visible (it has to, its handles hang outside the box), so a compact
	// pill that rendered a label would spill it across the lane with nothing to
	// clip it. Today PILL_CONTENT_MIN_PX > PILL_HANDLES_MIN_PX makes that
	// impossible; this makes it impossible whatever those two numbers become.
	return { compact, roomForLabel: !compact && widthPx >= PILL_CONTENT_MIN_PX };
}

// Ruler tick label. Precision follows the step: whole seconds read as a clean
// M:SS, but once the ruler is zoomed past one tick per second the fraction is
// the only thing telling two labels apart.
export function fmtTick(sec: number, stepSec: number): string {
	if (!Number.isFinite(sec) || sec < 0) sec = 0;
	const digits = stepSec < 0.5 ? 2 : stepSec < 1 ? 1 : 0;
	const h = Math.floor(sec / 3600);
	const m = Math.floor((sec % 3600) / 60);
	const s = sec % 60;
	if (h > 0) {
		const mm = String(m).padStart(2, "0");
		const ss = String(Math.floor(s)).padStart(2, "0");
		return `${h}:${mm}:${ss}`;
	}
	if (digits > 0) {
		const [whole, frac] = s.toFixed(digits).split(".");
		return `${m}:${whole.padStart(2, "0")}.${frac}`;
	}
	return `${m}:${String(Math.round(s)).padStart(2, "0")}`;
}

export interface RulerTick {
	sec: number;
	major: boolean;
}

interface PlayheadOverlayProps {
	/** Full timeline length in seconds — the denominator for the playhead's percentage. */
	totalSec: number;
	/** Live scrub position, when a drag is in flight. Takes precedence over the store. */
	overrideTimeSec: number | null;
	canvasStyle: React.CSSProperties;
	onPointerDown: (e: ReactPointerEvent) => void;
	playheadRef?: React.MutableRefObject<HTMLDivElement | null>;
}

/**
 * The playhead reads `currentTimeSec` from the store ITSELF instead of taking it
 * as a prop from V4Timeline.
 *
 * It is the only animated element on the timeline — everything around it (clips,
 * waveforms, ruler, lane pills) is static during playback. Threading the playhead
 * position down as a prop meant V4Timeline (and, above it, NewEditorShell) had to
 * re-render on every one of the ~60 store writes per second that playback
 * produces, just to move this one line: React had to render and commit the whole
 * editor before the playhead's DOM node moved, and any frame where that took
 * longer than ~16 ms showed up as visible playhead stutter.
 *
 * Subscribing here instead keeps the per-frame re-render confined to these three
 * nodes. `memo` then stops the surrounding timeline's own re-renders (zoom/pan,
 * clip edits) from re-rendering it for no reason.
 */
export const PlayheadOverlay = memo(function PlayheadOverlay({
	totalSec,
	overrideTimeSec,
	canvasStyle,
	onPointerDown,
	playheadRef,
}: PlayheadOverlayProps) {
	const storeTimeSec = useProjectStore((s) => s.currentTimeSec);
	const pct = ((overrideTimeSec ?? storeTimeSec) / totalSec) * 100;
	return (
		<div className={styles.tlPlayheadLayer} aria-hidden>
			<div className={styles.tlCanvas} style={canvasStyle}>
				<div ref={playheadRef} className={styles.tlPlayhead} style={{ left: `${pct}%` }}>
					<span
						className={styles.tlPlayheadHead}
						style={{ pointerEvents: "auto", cursor: "grab" }}
						onPointerDown={(e) => {
							e.stopPropagation();
							onPointerDown(e);
						}}
					/>
				</div>
			</div>
		</div>
	);
});

/**
 * A clip's loudness as one smooth shape standing on its bottom edge, the way Screen Studio
 * draws it: a filled area under a line, not a row of 2px bars, which read as a barcode.
 *
 * `heights` are percentages of the wave box, one per sample, spread evenly across it. The
 * curve is a Catmull-Rom spline through the samples, so each sample is a point ON the line:
 * the shape is smoothed between them, never moved at them. Control points are held inside
 * the box, and a Bézier stays within its control points, so no stretch of it can poke above
 * full scale or below the baseline.
 */
function waveformPaths(heights: readonly number[]): { area: string; line: string } {
	const n = heights.length;
	const y = (i: number) => 100 - (heights[Math.min(n - 1, Math.max(0, i))] ?? 0);
	const r = (v: number) => Math.round(v * 100) / 100;
	const inBox = (v: number) => r(Math.min(100, Math.max(0, v)));
	let curve = "";
	for (let i = 0; i < n - 1; i++) {
		const c1 = inBox(y(i) + (y(i + 1) - y(i - 1)) / 6);
		const c2 = inBox(y(i + 1) - (y(i + 2) - y(i)) / 6);
		curve += ` C${r(i + 1 / 6)},${c1} ${r(i + 1 - 1 / 6)},${c2} ${i + 1},${r(y(i + 1))}`;
	}
	const start = `0,${r(y(0))}`;
	return {
		area: `M0,100 L${start}${curve} L${n - 1},100 Z`,
		line: `M${start}${curve}`,
	};
}

// The waveform inside a timeline clip. Derived from peaks data; each asset only
// decodes once. Renders nothing while decoding or if the source has no audio
// track, so the clip pill just shows its label until peaks arrive.
export const ClipWaveform = memo(function ClipWaveform({
	videoUrl,
	assetDurationSec,
	sourceStartSec,
	sourceEndSec,
	gain,
}: {
	videoUrl: string | undefined;
	assetDurationSec: number | undefined;
	sourceStartSec: number;
	sourceEndSec: number;
	/** Linear output gain — `audioGainScalar(settings.audioGainDb)`, not the dB.
	 *  Passed in rather than read from the settings store here: this component is
	 *  memoised per clip, and subscribing each one to the document would re-render
	 *  every waveform on any edit at all. As a prop it busts the memo on a gain
	 *  change and on nothing else. */
	gain: number;
}) {
	// The duration is what tells `useAudioPeaks` whether this recording is small
	// enough to decode whole — the file's byte size does not, on compressed video.
	const peaks = useAudioPeaks(videoUrl, assetDurationSec);
	const levels = useMemo(() => {
		if (!peaks || peaks.length === 0 || !assetDurationSec) return null;
		const totalBlocks = Math.floor(peaks.length / 2);
		if (totalBlocks === 0) return null;
		const blocksPerSec = totalBlocks / assetDurationSec;
		const startBlock = Math.max(0, Math.floor(sourceStartSec * blocksPerSec));
		const endBlock = Math.min(totalBlocks, Math.ceil(sourceEndSec * blocksPerSec));
		const rangeBlocks = Math.max(1, endBlock - startBlock);
		// One sample per ~120ms of clip duration — dense enough to follow speech —
		// but capped so a long recording doesn't build a path of thousands of
		// points for a clip that is at most ~the timeline width on screen.
		const sampleCount = Math.min(
			400,
			Math.max(20, Math.round((sourceEndSec - sourceStartSec) * 8)),
		);
		const result: number[] = [];
		for (let i = 0; i < sampleCount; i++) {
			const blockStart = startBlock + Math.floor((i / sampleCount) * rangeBlocks);
			const blockEnd = Math.max(
				blockStart + 1,
				startBlock + Math.floor(((i + 1) / sampleCount) * rangeBlocks),
			);
			let amp = 0;
			for (let b = blockStart; b < blockEnd && b < totalBlocks; b++) {
				const lo = Math.abs(peaks[b * 2] ?? 0);
				const hi = Math.abs(peaks[b * 2 + 1] ?? 0);
				amp = Math.max(amp, lo, hi);
			}
			result.push(amp);
		}
		return result;
	}, [peaks, assetDurationSec, sourceStartSec, sourceEndSec]);

	if (!levels) return null;
	// Gain is applied HERE and not inside the memo above, which scans the whole
	// asset's blocks: a slider drag fires one setLive per pointer move, so this
	// keeps a tick at one multiply per sample instead of re-folding the peaks.
	//
	// Clamped because `finish_audio` clamps: it does `(sample * trim).clamp(-1, 1)`
	// per sample, and a sample here is `max|sample|` over its bucket. Gain is positive
	// and clamping is monotonic, so the clamp gives the true output peak before display.
	//
	// The display curve is a square root: speech peaks sit low against full scale
	// (often 0.1–0.3), and a linear height leaves a quiet take looking empty. The
	// curve is monotonic, so relative loudness and the flat top of clipping still read
	// correctly; the clip lane shows the true shape in its dedicated waveform band.
	// The 8% floor is deliberately NOT scaled: it exists so an empty clip still
	// reads as a clip, and it is not amplitude.
	const { area, line } = waveformPaths(
		levels.map((h) => {
			const truePeak = Math.min(1, Math.max(0, h * gain));
			return Math.max(8, Math.round(Math.sqrt(truePeak) * 100));
		}),
	);
	return (
		<svg
			aria-hidden
			className={styles.tlWave}
			viewBox={`0 0 ${levels.length - 1} 100`}
			preserveAspectRatio="none"
		>
			<path className={styles.tlWaveArea} d={area} />
			<path className={styles.tlWaveLine} d={line} />
		</svg>
	);
});

// Video thumbnails inside a timeline clip: a filmstrip of frames from the clip's source
// range, tiled behind the waveform. Renders nothing until the frames decode (or when the
// source cannot produce them), leaving the plain dark card.
export const ClipFilmstrip = memo(function ClipFilmstrip({
	src,
	sourceStartSec,
	sourceEndSec,
}: {
	src: string | undefined;
	sourceStartSec: number;
	sourceEndSec: number;
}) {
	const strip = useVideoFilmstrip(src, sourceStartSec, sourceEndSec);
	if (!strip) return null;
	return (
		<div
			aria-hidden
			className={styles.tlFilmstrip}
			style={{ backgroundImage: `url("${strip}")` }}
		/>
	);
});

// One imported audio track on its lane (issue #350). Grab the body to move it,
// the edge handles to trim (left = in-point, which moves the head too; right =
// out-point). The waveform reuses ClipWaveform (its `.tlWave` stands on the pill's
// bottom edge, behind the label, just as it does inside a clip), windowed to the
// track's trim and scaled by the track's own gain. `leftPct`/`widthPct` are
// precomputed by the parent — during a drag they carry the live preview geometry
// — so this stays memoisable: a doc edit that doesn't touch this track, and a
// drag on another one, won't re-render it.
export const AudioLanePill = memo(function AudioLanePill({
	track,
	url,
	assetDurationSec,
	leftPct,
	widthPct,
	sourceStartSec,
	sourceEndSec,
	spanSec,
	loopWindowSec,
	row,
	rowHeight,
	trackScale = 1,
	selected,
	onStartDrag,
	onSelect,
	onContextMenu,
	label,
	slipHint,
	slipArmed,
	outputGain,
	ghost,
}: {
	track: AxcutAudioTrack;
	url: string | undefined;
	assetDurationSec: number | undefined;
	leftPct: number;
	widthPct: number;
	/** The slice of the source the pill is showing — the track's offset and its
	 *  span, or the live window while an edge is being dragged. */
	sourceStartSec: number;
	sourceEndSec: number;
	/** The pill's own length in seconds, and how much source one repeat plays —
	 *  together they say where the loop boundaries fall. */
	spanSec: number;
	loopWindowSec: number;
	/** Which row of the audio lane this pill occupies, and how tall a row is —
	 *  overlapping tracks are stacked rather than drawn on top of each other. */
	row: number;
	rowHeight: number;
	/** Track-height multiplier from the timeline display popover. */
	trackScale?: number;
	selected: boolean;
	onStartDrag: (e: ReactPointerEvent, track: AxcutAudioTrack, mode: "move" | "l" | "r") => void;
	onSelect: (id: string) => void;
	onContextMenu?: (e: React.MouseEvent, track: AxcutAudioTrack) => void;
	label: string;
	/** Appended to the pill's tooltip. A modifier is never discoverable on its own —
	 *  you either read it somewhere or you never find it — and the tooltip is where a
	 *  user already looks to ask what a thing does. */
	slipHint: string;
	/** True while Alt is held, so the pill can say the next drag will slip rather than
	 *  move. Confirms the modifier; the tooltip is what teaches it. */
	slipArmed: boolean;
	/** Linear project output gain, applied on top of the track gain — the mixer
	 *  applies both, so the bars must too or they under-read the exported level. */
	outputGain: number;
	/** Where the rest of the file sits around the pill, as percentages of the canvas
	 *  and the source window it covers. Absent when there is nothing to show. */
	ghost?: {
		leftPct: number;
		widthPct: number;
		sourceStartSec: number;
		sourceEndSec: number;
	} | null;
}) {
	const duration = assetDurationSec ?? track.durationSec;
	const rowTop = (AUDIO_LANE_PAD_PX + row * rowHeight) * trackScale;
	const pillHeight = AUDIO_ROW_HEIGHT_PX * trackScale;
	return (
		<>
			{/* The rest of the tape, dimmed and unclickable, behind the pill — so the pill
			    reads as a window onto it and an edge drag shows what is still available on
			    each side before it hits the stop. Same height and row as the pill: a ghost
			    that does not line up reads as a separate object sitting behind it. */}
			{ghost ? (
				<div
					aria-hidden
					className={styles.lanePillGhost}
					style={{
						left: `${ghost.leftPct}%`,
						width: `${ghost.widthPct}%`,
						top: rowTop,
						height: pillHeight,
					}}
				>
					<ClipWaveform
						videoUrl={url}
						assetDurationSec={duration}
						sourceStartSec={ghost.sourceStartSec}
						sourceEndSec={ghost.sourceEndSec}
						gain={audioGainScalar(track.gainDb) * outputGain}
					/>
				</div>
			) : null}
			<div
				role="button"
				tabIndex={0}
				className={`${styles.lanePill} ${styles.laneAudio}${
					selected ? ` ${styles.lanePillSel}` : ""
				}${slipArmed ? ` ${styles.laneAudioSlip}` : ""}`}
				style={{
					left: `${leftPct}%`,
					width: `${widthPct}%`,
					minWidth: 3,
					top: rowTop,
					height: pillHeight,
				}}
				// Body drag moves the track; it also selects and stops the .tlTracks scrub.
				onPointerDown={(e) => {
					if (e.button !== 0) return;
					onStartDrag(e, track, "move");
				}}
				onContextMenu={(e) => {
					e.preventDefault();
					e.stopPropagation();
					onContextMenu?.(e, track);
				}}
				onKeyDown={(e) => {
					if (e.key !== "Enter" && e.key !== " ") return;
					e.preventDefault();
					// The shell binds Space to play/pause on `window`, above React's root, so
					// stopping only the synthetic event selects the pill and toggles playback in
					// the same keystroke. Same fix as the region pill below.
					e.nativeEvent.stopPropagation();
					onSelect(track.id);
				}}
				title={`${label}\n${slipHint}`}
			>
				<span
					className={styles.lanePillHandle}
					style={{ left: 0 }}
					onPointerDown={(e) => onStartDrag(e, track, "l")}
				/>
				<ClipWaveform
					videoUrl={url}
					assetDurationSec={duration}
					sourceStartSec={sourceStartSec}
					sourceEndSec={sourceEndSec}
					// Track gain AND the project output gain — `finish_audio` applies both and
					// clamps, so scaling by the track gain alone under-read a boosted output.
					gain={audioGainScalar(track.gainDb) * outputGain}
				/>
				{/* Where the file starts over, so a looping bed reads as one deliberate
			    repeat rather than a mystery. Only drawn when the pill actually
			    outruns its source — otherwise there is nothing to repeat. */}
				{track.loop && loopWindowSec > 0
					? Array.from(
							{ length: Math.min(200, Math.ceil(spanSec / loopWindowSec) - 1) },
							(_, i) => (
								<span
									key={`loop-${i + 1}`}
									data-testid="audio-loop-mark"
									className={styles.laneLoopMark}
									style={{ left: `${(((i + 1) * loopWindowSec) / spanSec) * 100}%` }}
								/>
							),
						)
					: null}
				<span className={styles.laneAudioLabel}>
					<Music size={12} />
					{label}
				</span>
				<span
					className={styles.lanePillHandle}
					style={{ right: 0 }}
					onPointerDown={(e) => onStartDrag(e, track, "r")}
				/>
			</div>
		</>
	);
});

export interface LanePill {
	id: string;
	kind: "annotation" | "speed" | "trim" | "zoom" | "cameraFullscreen" | "shaderEffect";
	start: number;
	end: number;
	label: string;
	/** Underlying row ids this pill represents — >1 for a coalesced trim group. */
	sourceIds: string[];
	layer?: number;
	stackOrder?: number;
	/** Annotation lanes split into annotations and privacy (blur/spotlight). */
	privacy?: boolean;
	privacyType?: "blur" | "spotlight";
	/** Absolute times (timeline seconds) of magnifier path keyframes, for the diamond markers. */
	magnifierKeyframes?: number[];
}

export function LayoutChangeMenu({ tl, onClose }: { tl: TimelineApi; onClose: () => void }) {
	const t = useScopedT("timeline");
	const time = useProjectStore((s) => s.currentTimeSec);
	const active = tl.layoutSegments.find((r) => time >= r.start && time < r.end);
	const clip = tl.clips.find((c) => time >= c.timelineStartSec && time < c.timelineEndSec);
	const camera = tl.assets.find((a) => a.id === clip?.assetId)?.cameraTrack;
	return (
		<div>
			<div style={{ marginBottom: 10, fontSize: 12 }}>
				{t("layouts.fromUntil", { start: formatSec(time), end: formatSec(active?.end ?? time) })}
			</div>
			<LayoutPicker
				value={active?.member.preset ?? "picture-in-picture"}
				hasCamera={Boolean(camera?.visible && camera.sourcePath)}
				onSelect={(preset) => {
					void tl.addLayoutChange(preset, time);
					onClose();
				}}
			/>
		</div>
	);
}
