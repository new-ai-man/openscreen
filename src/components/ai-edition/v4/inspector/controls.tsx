// Inspector control primitives (zoom, speed, annotation size) used by the
// selection pane and exported for their focused tests.

import {
	ArrowDown,
	ArrowDownLeft,
	ArrowDownRight,
	ArrowLeft,
	ArrowRight,
	ArrowUp,
	ArrowUpLeft,
	ArrowUpRight,
	type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { parseCustomPlaybackSpeedInput } from "@/components/video-editor/customPlaybackSpeed";
import {
	effectiveZoomScale,
	MAX_PLAYBACK_SPEED,
	MAX_ZOOM_SCALE,
	MIN_ZOOM_SCALE,
	type Rotation3DPreset,
	ZOOM_DEPTH_SCALES,
	type ZoomDepth,
} from "@/components/video-editor/types";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutAnnotationRegion } from "@/lib/ai-edition/schema";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { zoomLevelFor } from "@/lib/ai-edition/timeline/zoom-scale";
import { clampToBound } from "@/lib/projectDefaults";
import shell from "../../NewEditorShell.module.css";
import { ChoiceRow } from "../../RightPanes";

import { paneRow, paneStack } from "./primitives";

type TimelineApi = ReturnType<typeof useTimeline>;

/** What each camera does to the screen (viewBox 0 0 32 22, as the camera layout tiles). A fixed
 *  angle is the outline of its pose: `ROTATION_3D_PRESETS` projected with the shipped
 *  perspective and centred. The moving camera leaves the screen flat and circles it. */
export const CAMERA_ICONS: Record<Rotation3DPreset | "off", React.ReactNode> = {
	off: <rect x="6.5" y="5.5" width="19" height="11" rx="1.5" />,
	left: <polygon points="6.1,6.2 25.9,4.7 24.7,17.3 7.2,15.1" />,
	right: <polygon points="6.1,4.7 25.9,6.2 24.8,15.1 7.3,17.3" />,
	orbit: (
		<>
			<rect x="10.5" y="7.5" width="11" height="7" rx="1" />
			<ellipse cx="16" cy="11" rx="14" ry="7.5" strokeDasharray="2 2.5" />
		</>
	),
};

export type AnnotationKind = AxcutAnnotationRegion["type"];
export type ArrowDirectionKind = NonNullable<AxcutAnnotationRegion["figureData"]>["arrowDirection"];

/** Les huit directions de `ArrowSvgs.tsx`, dans l'ordre d'une boussole (du haut, dans le sens
 *  des aiguilles d'une montre), chacune avec la flèche qui la montre. Aucune langue n'a de
 *  libellé pour elles, et la valeur brute (« up-right ») s'affichait telle quelle : le caractère
 *  fléché sert de nom accessible. */
export const ARROW_DIRECTIONS: Array<{
	value: ArrowDirectionKind;
	glyph: string;
	Icon: LucideIcon;
}> = [
	{ value: "up", glyph: "↑", Icon: ArrowUp },
	{ value: "up-right", glyph: "↗", Icon: ArrowUpRight },
	{ value: "right", glyph: "→", Icon: ArrowRight },
	{ value: "down-right", glyph: "↘", Icon: ArrowDownRight },
	{ value: "down", glyph: "↓", Icon: ArrowDown },
	{ value: "down-left", glyph: "↙", Icon: ArrowDownLeft },
	{ value: "left", glyph: "←", Icon: ArrowLeft },
	{ value: "up-left", glyph: "↖", Icon: ArrowUpLeft },
];

/** Défauts du schéma, pour compléter un `blurData` absent sans écraser ce qui existe. */
export const BLUR_DEFAULTS = {
	type: "mosaic",
	shape: "rectangle",
	color: "white",
	intensity: 12,
	blockSize: 12,
} as const;

// The row: the default and one step either side, plus a strong close-up. The two ends of the
// table (1.25×, 5×) and every level between are one entry in the free field below, which is
// why the row stays short. Labels read the table, not a formula: a formula once announced
// "2.0×" where the timeline pill showed "1.80×" and the render applied 1.8.
const ZOOM_PRESETS = ([2, 3, 4, 5] as const).map((depth) => ({
	value: ZOOM_DEPTH_SCALES[depth],
	label: `${ZOOM_DEPTH_SCALES[depth]}×`,
}));

/**
 * The zoom level as a row of presets plus a free field, the same pair as the speed control
 * below. A level is one click away instead of two (open the select, then pick): that is
 * My-Denia's change (#694), and so is everything that keeps rapid clicks and arrow steps in
 * order, below.
 *
 * The control speaks in scales, not depths: a preset and a typed level are the same kind of
 * value, and a typed level the table has (1.8, or 1.25 which is not in the row) is written as
 * its depth, so a document keeps naming its presets. Anything else is a `customScale`.
 */
export function ZoomLevelControl({
	region,
	tl,
	maxScale = MAX_ZOOM_SCALE,
}: {
	region: { id: string; depth: ZoomDepth; customScale?: number };
	tl: Pick<TimelineApi, "updateZoomDepth" | "updateZoomCustomScale">;
	/** The deepest level this region's clip takes before its recording blurs
	 *  (`zoomScaleLimit`). Deeper presets are not offered. */
	maxScale?: number;
}) {
	const ts = useScopedT("settings");
	const current = effectiveZoomScale(region);
	// Last level this instance asked for, and the generation of that request. Levels repeat,
	// so a set of levels cannot tell "our older 2.2 landed" from "the latest request is 2.2" or
	// from an undo that happens to land on 2.2. Each click/key gets a new gen. Every gen
	// belonging to this region epoch is removed from `pending` when it settles: a superseded
	// request must still drain, or `pending` stays non-empty and undo/redo can never overwrite
	// the request. Only the latest gen may change it.
	//
	// The row shows the request, not the document: its no-op guard compares against the value
	// it is given, and against a document still saying 1.8 while a 2.2 is in flight, stepping
	// back to 1.8 would be dropped as a re-press.
	const requestedRef = useRef(current);
	const [requested, setRequested] = useState(current);
	const genRef = useRef(0);
	const pendingRef = useRef(new Set<number>());
	const currentRef = useRef(current);
	currentRef.current = current;
	// "" means the field is idle and shows the live level as its placeholder.
	const [draft, setDraft] = useState("");

	// biome-ignore lint/correctness/useExhaustiveDependencies: region.id is the trigger, not a read — the body resets request state; the level is taken from the render's ref so a same-level other pill still clears the previous pill's pending gen.
	useEffect(() => {
		genRef.current += 1;
		pendingRef.current.clear();
		requestedRef.current = currentRef.current;
		setRequested(currentRef.current);
	}, [region.id]);

	useEffect(() => {
		if (pendingRef.current.size > 0) return;
		requestedRef.current = current;
		setRequested(current);
	}, [current]);

	const setScale = (scale: number) => {
		// Re-choosing the current level is not an edit: no save, no undo entry.
		if (scale === requestedRef.current) return;
		requestedRef.current = scale;
		setRequested(scale);
		const gen = ++genRef.current;
		pendingRef.current.add(gen);
		const level = zoomLevelFor(scale);
		const write =
			"depth" in level
				? tl.updateZoomDepth(region.id, level.depth)
				: tl.updateZoomCustomScale(region.id, level.customScale);
		// A refused write hands the level back to the document, so the same one can be retried.
		const settle = (ok: boolean) => {
			pendingRef.current.delete(gen);
			if (ok || gen !== genRef.current) return;
			requestedRef.current = currentRef.current;
			setRequested(currentRef.current);
		};
		void Promise.resolve(write).then(
			(ok) => settle(ok !== false),
			() => settle(false),
		);
	};

	const commitDraft = () => {
		const text = draft
			.trim()
			.replace(",", ".")
			.replace(/\s*[×x]$/i, "");
		setDraft("");
		// Empty or unparseable reverts to the live level rather than guessing at an intent.
		if (text === "" || !Number.isFinite(Number(text))) return;
		const scale = Math.round(Number(text) * 100) / 100;
		if (scale < MIN_ZOOM_SCALE || scale > maxScale) {
			toast.error(ts("zoom.customScaleRange", { min: MIN_ZOOM_SCALE, max: maxScale }));
			return;
		}
		setScale(scale);
	};

	const presets = ZOOM_PRESETS.filter((preset) => preset.value <= maxScale);
	const hasSelectedPreset = presets.some((preset) => preset.value === requested);

	return (
		<>
			{/* A level outside the row presses no button; the field beside it shows it. With no
			    preset within reach, the field alone remains. */}
			{paneStack(
				ts("zoom.level"),
				<div style={{ display: "flex", gap: 6, alignItems: "center" }}>
					{presets.length > 0 ? (
						<div style={{ flex: 1, minWidth: 0 }}>
							<ChoiceRow<number>
								label={ts("zoom.level")}
								options={presets}
								value={requested}
								onChange={setScale}
							/>
						</div>
					) : null}
					<input
						type="text"
						inputMode="decimal"
						aria-label={ts("zoom.customScale")}
						placeholder={hasSelectedPreset ? "" : `${requested}×`}
						value={draft}
						onChange={(e) => setDraft(e.target.value)}
						onBlur={commitDraft}
						// Enter blurs, and the blur handler commits: one path, so a keyboard commit
						// can't apply the same draft twice.
						onKeyDown={(e) => {
							if (e.key === "Enter") e.currentTarget.blur();
						}}
						className={shell.control}
						style={{ width: 56, textAlign: "right" }}
					/>
				</div>,
			)}
		</>
	);
}

// The speeds people actually reach for, one row of buttons: slow down, back to normal, and three
// steps up. Every other speed (the shared ladder's 0.25×, 3×, 5×, anything up to
// `MAX_PLAYBACK_SPEED`) is one entry in the free field below, which is why the row stays short.
const SPEED_PRESETS = [0.5, 1, 1.5, 2, 4];

/**
 * Preset select + free numeric field, the speed UX this editor already had translations for
 * (`settings.speed.customPlaybackSpeed` / `maxSpeedError`) but no longer any control for: the V4
 * shell replaced the panel that hosted it with a preset-only `<select>` capped at 3×, while the
 * underlying capability goes to `MAX_PLAYBACK_SPEED` (100×). Only the control was missing, so
 * this rewires it rather than adding anything new. `previewFrameSteppingHint` is deliberately
 * not rendered: it describes the legacy editor, while this preview caps at
 * `MAX_NATIVE_PLAYBACK_RATE` (16×) without frame-stepping or muting (see the note below).
 */
export function SpeedControl({
	region,
	tl,
}: {
	region: { id: string; speed: number };
	tl: Pick<TimelineApi, "updateSpeedValue">;
}) {
	const ts = useScopedT("settings");
	// "" means the field is idle and the select is showing the truth. A non-empty draft is
	// uncommitted text; it's cleared on commit so the placeholder tracks the live speed again.
	const [draft, setDraft] = useState("");

	const commitDraft = () => {
		const result = parseCustomPlaybackSpeedInput(draft);
		if (result.status === "valid") {
			void tl.updateSpeedValue(region.id, result.speed);
		} else if (result.status === "too-fast") {
			toast.error(ts("speed.maxSpeedError", { max: MAX_PLAYBACK_SPEED }));
		}
		// Anything else (empty, unparseable, below the floor) just reverts to the live value
		// rather than guessing at an intent.
		setDraft("");
	};

	return (
		<>
			{/* A speed outside the row presses no button; the field below shows it as its
			    placeholder. */}
			{paneStack(
				ts("speed.playbackSpeed"),
				<ChoiceRow<number>
					label={ts("speed.playbackSpeed")}
					options={SPEED_PRESETS.map((speed) => ({ value: speed, label: `${speed}×` }))}
					value={region.speed}
					onChange={(speed) => void tl.updateSpeedValue(region.id, speed)}
				/>,
			)}
			{paneRow(
				ts("speed.customPlaybackSpeed"),
				<input
					type="text"
					inputMode="decimal"
					placeholder={`${region.speed}×`}
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={commitDraft}
					// Enter blurs, and the blur handler commits — one path, so a keyboard commit
					// can't apply the same draft twice.
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
					}}
					className={shell.control}
					style={{ width: 84, textAlign: "right" }}
				/>,
			)}
			{/* No hint past 16×. There is nothing for the user to do about it and nothing that
			    changes in what they get: the export renders the true speed either way. The note
			    that used to sit here described the legacy editor's frame-stepped, silent preview,
			    which is not this one. */}
		</>
	);
}

// The sizes a text reaches for, in pixels at 1080 (`annotationScale.ts`): a caption-sized note,
// the default, a heading and a title. Anything else, down to 8 and up to 200, is typed in the
// field at the end of the row, the zoom level's pair.
const TEXT_SIZE_PRESETS = [24, 32, 48, 72];

/** The text size as a row of presets plus a free field, like the zoom level. */
export function AnnotationSizeControl({
	size,
	onChange,
}: {
	size: number;
	onChange: (size: number) => void;
}) {
	const ts = useScopedT("settings");
	// A size outside the row presses no button; the field beside it shows it.
	return paneStack(
		ts("annotation.size"),
		<div style={{ display: "flex", gap: 6, alignItems: "center" }}>
			<div style={{ flex: 1, minWidth: 0 }}>
				<ChoiceRow<number>
					label={ts("annotation.size")}
					options={TEXT_SIZE_PRESETS.map((value) => ({ value, label: String(value) }))}
					value={size}
					onChange={onChange}
				/>
			</div>
			<AnnotationSizeField label={ts("annotation.customSize")} size={size} onCommit={onChange} />
		</div>,
	);
}

/**
 * The text size as a free field, committed on blur like the speed and zoom fields and read into
 * `SETTING_BOUNDS.annotationFontSize`. It used to write every keystroke as typed, so an emptied
 * field stored a size of 0 and the text vanished.
 */
export function AnnotationSizeField({
	label,
	size,
	onCommit,
}: {
	label: string;
	size: number;
	onCommit: (size: number) => void;
}) {
	// "" means the field is idle and shows the live size as its placeholder.
	const [draft, setDraft] = useState("");
	/** The committed size a draft reads as, or null when it names none. */
	const sizeOf = (text: string) => {
		const typed = text.trim().replace(",", ".");
		// Empty or unparseable reverts to the live size rather than guessing at an intent.
		if (typed === "" || !Number.isFinite(Number(typed))) return null;
		return Math.round(clampToBound(Number(typed), "annotationFontSize"));
	};
	const commitDraft = () => {
		const next = sizeOf(draft);
		setDraft("");
		if (next !== null && next !== size) onCommit(next);
	};
	// A click on the timeline clears the selection on pointerdown, which unmounts this field
	// before its blur can fire. A size typed and never blurred is committed on the way out.
	const pendingRef = useRef({ draft, size, onCommit });
	pendingRef.current = { draft, size, onCommit };
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs once, on unmount; the ref carries the latest draft.
	useEffect(
		() => () => {
			const { draft: left, size: live, onCommit: commit } = pendingRef.current;
			const next = sizeOf(left);
			if (next !== null && next !== live) commit(next);
		},
		[],
	);
	return (
		<input
			type="text"
			inputMode="numeric"
			aria-label={label}
			placeholder={String(size)}
			value={draft}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commitDraft}
			// Enter blurs, and the blur handler commits: one path, so a keyboard commit can't
			// apply the same draft twice.
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
			}}
			className={shell.control}
			style={{ width: 56, textAlign: "right" }}
		/>
	);
}
