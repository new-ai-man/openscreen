// Selected-timeline-element inspector: zoom, speed, annotation, trim, shader.

import {
	ArrowUpRight,
	Clock,
	FileText,
	ImageIcon,
	Layout as LayoutIcon,
	MapPin,
	Plus,
	Scissors,
	Spotlight,
	Trash2,
	Type,
	Undo2,
	ZoomIn,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
	DEFAULT_MAGNIFIER_DATA,
	DEFAULT_SPOTLIGHT_DATA,
	FIXED_ROTATION_3D_PRESETS,
	MAX_MAGNIFIER_ZOOM,
	MAX_ZOOM_SCALE,
	MIN_MAGNIFIER_ZOOM,
	MOVING_ROTATION_3D_PRESETS,
	type Rotation3DPreset,
} from "@/components/video-editor/types";
import { useScopedT } from "@/contexts/I18nContext";
import { setTextPlate, type TextPlate, textPlateOf } from "@/lib/ai-edition/annotations/background";
import { editBoxGeometry } from "@/lib/ai-edition/annotations/boxGeometry";
import {
	magnifierCenterAt,
	magnifierPathKeyframes,
	magnifierTimeFraction,
	removeMagnifierKeyframe,
	upsertMagnifierKeyframe,
} from "@/lib/ai-edition/annotations/magnifier";
import {
	convertAnnotationKind,
	fitTextBox,
	toFrameSpace,
} from "@/lib/ai-edition/annotations/placement";
import {
	fitCircleBox,
	footagePhysicalAspect,
	type PrivacyShape,
	redactionAmounts,
	redactionStrengthPercent,
} from "@/lib/ai-edition/annotations/privacyEffects";
import {
	type AnnotationTextAnimation,
	TEXT_ANIMATION_VALUES,
} from "@/lib/ai-edition/annotations/textAnimation";
import { defaultLayoutPreset } from "@/lib/ai-edition/document/layout";
import { resolveAspectRatioValue } from "@/lib/ai-edition/document/outputFormat";
import type { AxcutAnnotationRegion } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { rafCoalesce } from "@/lib/ai-edition/store/rafCoalesce";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
import { coalescedTrimGroups } from "@/lib/ai-edition/timeline/trim-mapping";
import { annotationFootageRect, zoomScaleLimit } from "@/native/sceneDescription";
import { ColorField } from "../../ColorField";
import shell from "../../NewEditorShell.module.css";
import { ChoiceRow, SliderCell } from "../../RightPanes";
import { useRecordingsHaveCursor, zoomRecordingPaths } from "../../recordedCursorTypes";
import { TextColorField } from "../../TextColorField";
import { LAYOUT_BASE_ID } from "../LayoutLane";
import { LayoutPicker } from "../LayoutPicker";
import { MosaicIcon } from "../MosaicIcon";

import {
	type AnnotationKind,
	AnnotationSizeControl,
	ARROW_DIRECTIONS,
	type ArrowDirectionKind,
	BLUR_DEFAULTS,
	CAMERA_ICONS,
	SpeedControl,
	ZoomLevelControl,
} from "./controls";
import { PrivacyEffectControls } from "./PrivacyEffectControls";
import { PANE_BUTTON, paneHeader, paneRow, paneStack } from "./primitives";
import { ShaderEffectPane } from "./ShaderEffectPane";

type TimelineApi = ReturnType<typeof useTimeline>;

const MIN_ANNOTATION_SPAN_SEC = 0.05;

function formatNumericField(value: number): string {
	if (!Number.isFinite(value)) return "0";
	return String(Math.round(value * 100) / 100);
}

/** Compact numeric field for the inspector: keeps a draft while typing and commits once on
 *  blur/Enter, so each edit is one history step instead of one per keystroke. */
function NumericField({
	label,
	value,
	min,
	max,
	suffix,
	onCommit,
}: {
	label: string;
	value: number;
	min: number;
	max: number;
	suffix?: string;
	onCommit: (value: number) => void;
}) {
	const [draft, setDraft] = useState(() => formatNumericField(value));
	useEffect(() => {
		setDraft(formatNumericField(value));
	}, [value]);
	const commit = () => {
		const parsed = Number(draft.trim().replace(",", "."));
		if (!Number.isFinite(parsed)) {
			setDraft(formatNumericField(value));
			return;
		}
		const next = Math.min(max, Math.max(min, parsed));
		setDraft(formatNumericField(next));
		if (Math.abs(next - value) > 0.001) onCommit(next);
	};
	return (
		<label
			style={{
				display: "flex",
				flexDirection: "column",
				gap: 4,
				minWidth: 0,
				fontSize: 11,
				color: "var(--muted)",
			}}
		>
			<span>{label}</span>
			<div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
				<input
					type="text"
					inputMode="decimal"
					aria-label={label}
					value={draft}
					onChange={(e) => setDraft(e.target.value)}
					onFocus={(e) => e.currentTarget.select()}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							e.currentTarget.blur();
						}
					}}
					className={shell.control}
					style={{
						width: "100%",
						minWidth: 0,
						height: 30,
						padding: "0 6px",
						textAlign: "right",
						fontVariantNumeric: "tabular-nums",
					}}
				/>
				{suffix ? (
					<span style={{ flex: "none", minWidth: suffix === "s" ? 8 : 12 }}>{suffix}</span>
				) : null}
			</div>
		</label>
	);
}

export function SelectionPane({ tl, onClose }: { tl: TimelineApi; onClose: () => void }) {
	const ts = useScopedT("settings");
	const tt = useScopedT("timeline");
	const tc = useScopedT("common");
	const te = useScopedT("editor");
	// Read here rather than threading it through: the zoom pane is the only consumer, and the
	// toggle that writes it lives in the timeline toolbar, not on this component's path.
	const { settings } = useEditorSettings();
	const autoFocusAll = settings.autoFocusAll;
	const focusHintId = useId();
	const doc = useProjectStore((s) => s.document);
	const zoomId = tl.selection?.kind === "zoom" ? tl.selection.id : null;
	const zoomMaxScale = useMemo(
		() => (doc && zoomId ? zoomScaleLimit(doc, zoomId) : MAX_ZOOM_SCALE),
		[doc, zoomId],
	);
	// The recordings under the selected zoom, one per clip it covers (a region cut at a clip
	// junction is one fragment per clip), empty for a non-zoom selection.
	const zoomPaths = useMemo(
		() =>
			tl.selection?.kind === "zoom" ? zoomRecordingPaths(tl.zoomRegions, tl.selection.id, doc) : [],
		[doc, tl.selection, tl.zoomRegions],
	);
	// Every take under the zoom must carry a cursor track: the 3D Orbit follows the cursor of
	// whichever take plays, so one without a track would hold the camera still for its part of the
	// pill, and the camera is not offered there under Auto focus.
	const zoomHasCursor = useRecordingsHaveCursor(zoomPaths) === true;
	// Mise à jour en direct regroupée à une par frame. `updateAnnotationLive` remplace le document
	// dans le store, donc chaque appel fait reconstruire et re-sérialiser toute la scène avant de
	// la pousser au natif : c'est le juste prix une fois par image, mais un `<input type="color">`
	// émet un événement par pixel de glissement et saturait le thread. La référence garde la
	// dernière fonction du store sans recréer le coalesceur, dont l'état en attente doit survivre
	// aux rendus.
	const liveUpdateRef = useRef(tl.updateAnnotationLive);
	liveUpdateRef.current = tl.updateAnnotationLive;
	const liveUpdate = useMemo(
		() =>
			rafCoalesce((id: string, patch: Partial<AxcutAnnotationRegion>) =>
				liveUpdateRef.current(id, patch),
			),
		[],
	);
	/** Fin de geste : on applique la dernière valeur en attente AVANT d'enregistrer, sinon la
	 *  frame en vol serait perdue et le disque garderait l'avant-dernière couleur. */
	const commitAnnotation = () => {
		liveUpdate.flush();
		void tl.commitAnnotationChange();
	};
	// Largeur sur hauteur du cadre de sortie : ce sur quoi une boîte de texte est taillée.
	const frameAspect = useMemo(
		() => (doc ? resolveAspectRatioValue(doc, settings.aspectRatio) : 16 / 9),
		[doc, settings.aspectRatio],
	);
	/** Le footage sous l'annotation, lu au moment du geste : la scène entière le calcule. */
	const footageOf = (id: string) => {
		const current = useProjectStore.getState().document;
		return current ? annotationFootageRect(current, id) : null;
	};
	const footageAspectOf = (id: string) => footagePhysicalAspect(footageOf(id), frameAspect);
	/**
	 * Une édition du texte (mots, taille), la boîte retaillée sur le résultat, centre conservé.
	 * Un texte encore rangé sur le footage passe d'abord dans le cadre, comme à son premier
	 * déplacement dans l'aperçu : c'est là que sa boîte veut dire quelque chose.
	 */
	const textEdit = (
		region: AxcutAnnotationRegion,
		patch: Partial<AxcutAnnotationRegion>,
	): Partial<AxcutAnnotationRegion> => {
		const footage = region.space === "frame" ? null : footageOf(region.id);
		const toFrame = footage ? toFrameSpace(region, footage) : null;
		const next = { ...region, ...toFrame, ...patch };
		if (next.space !== "frame") return patch;
		return { ...toFrame, ...patch, ...fitTextBox(next, frameAspect) };
	};
	const selection = tl.selection;
	if (!selection) return null;

	const deleteAndClose = () => {
		void tl.removeRegion(selection.kind, selection.id);
		onClose();
	};

	// Le panneau découpe son contenu (coins arrondis + flou), donc un corps sans ascenseur perd
	// silencieusement ce qui dépasse — c'est ce qui arrivait au pane d'annotation, le plus haut de
	// tous, dès qu'on réduisait la fenêtre. L'en-tête reste fixe, le corps défile, comme les
	// panneaux de facette (cf. `.paneBody` de NewEditorShell).
	const bodyStyle: React.CSSProperties = {
		padding: "16px",
		display: "flex",
		flexDirection: "column",
		gap: 16,
		flex: "1 1 auto",
		minHeight: 0,
		overflowY: "auto",
		overflowX: "hidden",
		overscrollBehavior: "contain",
		scrollbarWidth: "thin",
		scrollbarColor: "var(--border) transparent",
	};

	if (selection.kind === "zoom") {
		const region = tl.zoomRegions.find((z) => z.id === selection.id);
		if (!region) return null;
		const cameraLabel = (preset: Rotation3DPreset | "off") =>
			ts(preset === "off" ? "zoom.camera.off" : `zoom.camera.preset.${preset}`);
		return (
			<div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
				{paneHeader(<ZoomIn size={16} />, tt("labels.zoom"), onClose, tc("actions.close"))}
				<div style={bodyStyle}>
					<ZoomLevelControl key={region.id} region={region} tl={tl} maxScale={zoomMaxScale} />
					<div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
						{paneStack(
							ts("zoom.camera.title"),
							// ONE control for the whole 3D camera: a fixed angle and a moving camera are
							// alternatives, not two settings to combine. Each tile draws what it does to
							// the screen, so the label names the one picked.
							<ChoiceRow<Rotation3DPreset | "off">
								label={ts("zoom.camera.title")}
								tiles
								options={[
									"off" as const,
									// The orbit follows the cursor under auto focus, so it needs one the compositor
									// can read: a recording made with the system cursor writes no cursor file, and
									// a hidden cursor drives nothing. Not offered then, rather than a camera that
									// silently holds still. Under manual focus the focus point poses it, cursor or
									// not. Still listed once picked, so the row can show it.
									...((zoomHasCursor && settings.cursorShow) ||
									(!autoFocusAll && (region.focusMode ?? "manual") === "manual") ||
									region.rotationPreset === "orbit"
										? MOVING_ROTATION_3D_PRESETS
										: []),
									...FIXED_ROTATION_3D_PRESETS,
								].map((preset) => ({
									value: preset,
									label: cameraLabel(preset),
									icon: (
										<svg
											viewBox="0 0 32 22"
											width={32}
											height={22}
											fill="none"
											stroke="currentColor"
											strokeWidth="1.75"
											strokeLinejoin="round"
											aria-hidden="true"
										>
											{CAMERA_ICONS[preset]}
										</svg>
									),
								}))}
								value={region.rotationPreset ?? "off"}
								// "off" is the absence of a preset — the schema field is optional and
								// `migrate.ts` drops it when falsy.
								onChange={(preset) =>
									void tl.updateZoomRotation(region.id, preset === "off" ? undefined : preset)
								}
							/>,
							cameraLabel(region.rotationPreset ?? "off"),
						)}
					</div>
					{paneStack(
						ts("zoom.focusMode.title"),
						// While the global toggle is on it OVERRIDES every region, so the control shows
						// the effective mode ("auto") and goes read-only rather than lying about a
						// per-region value that currently has no effect. The region's own `focusMode` is
						// never written by the toggle — that is what makes each zoom snap back to its
						// previous value the moment the toggle goes off.
						<ChoiceRow<"manual" | "auto">
							label={ts("zoom.focusMode.title")}
							options={[
								{ value: "manual", label: ts("zoom.focusMode.manual") },
								{ value: "auto", label: ts("zoom.focusMode.auto") },
							]}
							value={autoFocusAll ? "auto" : (region.focusMode ?? "manual")}
							disabled={autoFocusAll}
							describedBy={autoFocusAll ? focusHintId : undefined}
							onChange={(mode) => void tl.updateZoomFocusMode(region.id, mode)}
						/>,
					)}
					{paneStack(
						ts("zoom.cursor.title"),
						<ChoiceRow<"show" | "hide">
							label={ts("zoom.cursor.title")}
							options={[
								{ value: "show", label: ts("zoom.cursor.show") },
								{ value: "hide", label: ts("zoom.cursor.hide") },
							]}
							value={region.hideCursor ? "hide" : "show"}
							onChange={(v) => void tl.updateZoomHideCursor(region.id, v === "hide")}
						/>,
					)}
					{autoFocusAll || region.focusMode === "auto" ? (
						// Auto resamples the focus from cursor telemetry every frame, so there is no fixed
						// point to reset and no gimbal on the canvas (ZoomFocusOverlay bows out) — the
						// reset button would be a no-op. When the global toggle is what forced auto, say
						// where to turn it off.
						autoFocusAll ? (
							<p id={focusHintId} className={shell.hint}>
								{ts("zoom.focusMode.lockedDisclaimer")}
							</p>
						) : null
					) : (
						<button
							type="button"
							onClick={() => {
								tl.updateZoomFocusLive(region.id, { cx: 0.5, cy: 0.5 });
								void tl.commitZoomFocus();
							}}
							className={PANE_BUTTON}
						>
							{te("inspector.resetFocusPoint")}
						</button>
					)}
					<button type="button" onClick={deleteAndClose} className={PANE_BUTTON}>
						<Trash2 size={16} style={{ color: "var(--danger)" }} />
						{ts("zoom.deleteZoom")}
					</button>
				</div>
			</div>
		);
	}

	if (selection.kind === "speed") {
		const region = tl.speedRegions.find((s) => s.id === selection.id);
		if (!region) return null;
		return (
			<div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
				{paneHeader(<Clock size={16} />, tt("labels.speed"), onClose, tc("actions.close"))}
				<div style={bodyStyle}>
					<SpeedControl region={region} tl={tl} />
					<button type="button" onClick={deleteAndClose} className={PANE_BUTTON}>
						<Trash2 size={16} style={{ color: "var(--danger)" }} />
						{ts("speed.deleteRegion")}
					</button>
				</div>
			</div>
		);
	}

	if (selection.kind === "annotation") {
		const region = tl.annotationRegions.find((a) => a.id === selection.id);
		if (!region) return null;
		const plate = textPlateOf(region.style);
		const spotlight = { ...DEFAULT_SPOTLIGHT_DATA, ...region.spotlightData };
		const magnifier = { ...DEFAULT_MAGNIFIER_DATA, ...region.magnifierData };
		const magnifierKeyframes = magnifier.keyframes ?? [];
		const blur = { ...BLUR_DEFAULTS, ...region.blurData };
		const blurType = blur.type;
		const redactionStrength = redactionStrengthPercent(blur);
		const redactionDefault = redactionStrengthPercent({ ...BLUR_DEFAULTS, type: blurType });
		const shapeAspectOf = (id: string) => {
			if (
				(region.type === "spotlight" || region.type === "magnifier") &&
				region.space === "frame"
			) {
				return frameAspect;
			}
			return footageAspectOf(id);
		};
		const startSec = region.startMs / 1000;
		const endSec = region.endMs / 1000;
		const isBoxedEffect =
			region.type === "blur" || region.type === "spotlight" || region.type === "magnifier";
		const isCircleEffect =
			(region.type === "spotlight" && spotlight.shape === "circle") ||
			(region.type === "magnifier" && magnifier.shape === "circle") ||
			(region.type === "blur" && blur.shape === "circle");
		const circleAspect = isCircleEffect ? shapeAspectOf(region.id) : null;
		const updateSpan = (field: "start" | "end" | "duration", next: number) => {
			let start = startSec;
			let end = endSec;
			if (field === "start") start = next;
			else if (field === "end") end = next;
			else end = start + next;
			const safeStart = Math.max(0, start);
			const safeEnd = Math.max(safeStart + MIN_ANNOTATION_SPAN_SEC, end);
			void tl.updateAnnotationSpan(
				region.id,
				Math.round(safeStart * 1000),
				Math.round(safeEnd * 1000),
			);
		};
		const updateGeometry = (field: "x" | "y" | "width" | "height", next: number) => {
			const box = editBoxGeometry(
				{ position: region.position, size: region.size },
				field,
				next,
				circleAspect,
			);
			tl.updateAnnotationLive(region.id, box);
			void tl.commitAnnotationChange();
		};
		const startMagnifierMotion = () => {
			tl.updateAnnotationLive(region.id, {
				magnifierData: {
					...magnifier,
					keyframes: magnifierPathKeyframes(magnifier, {
						position: region.position,
						size: region.size,
					}),
				},
			});
			void tl.commitAnnotationChange();
		};
		const addMagnifierKeyframe = () => {
			const now = useProjectStore.getState().currentTimeSec;
			const safeEnd = Math.max(startSec, endSec - MIN_ANNOTATION_SPAN_SEC);
			const atSec = Math.min(Math.max(now, startSec), safeEnd);
			if (Math.abs(atSec - now) > 0.0005) tl.setCurrentTime(atSec);
			const center = magnifierCenterAt(
				magnifier,
				{ position: region.position, size: region.size },
				atSec,
				startSec,
				endSec,
			);
			const keyframes = upsertMagnifierKeyframe(
				magnifier,
				magnifierTimeFraction(atSec, startSec, endSec),
				center.x,
				center.y,
			);
			tl.updateAnnotationLive(region.id, {
				magnifierData: { ...magnifier, keyframes },
			});
			void tl.commitAnnotationChange();
		};
		return (
			<div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
				{paneHeader(
					<FileText size={16} />,
					tt("labels.annotationItem"),
					onClose,
					tc("actions.close"),
				)}
				<div style={bodyStyle}>
					{/* Type switch. Only text annotations could ever be created, so image, arrow and
					    blur were unreachable even though the compositor renders all four and every
					    label here already shipped translated. Converting keeps the span and box, so
					    a mistake costs one more click rather than redrawing the region. */}
					{paneStack(
						ts("annotation.type"),
						<ChoiceRow<AnnotationKind>
							label={ts("annotation.type")}
							display="both"
							tiles
							options={[
								{ value: "text", label: ts("annotation.typeText"), icon: <Type size={16} /> },
								{
									value: "image",
									label: ts("annotation.typeImage"),
									icon: <ImageIcon size={16} />,
								},
								{
									value: "figure",
									label: ts("annotation.typeArrow"),
									icon: <ArrowUpRight size={16} />,
								},
								{
									value: "blur",
									label: ts("annotation.typeBlur"),
									icon: <MosaicIcon size={16} />,
								},
								{
									value: "spotlight",
									label: ts("annotation.typeSpotlight"),
									icon: <Spotlight size={16} />,
								},
								{
									value: "magnifier",
									label: ts("annotation.typeMagnifier"),
									icon: <ZoomIn size={16} />,
								},
							]}
							value={region.type}
							onChange={(kind) => {
								tl.updateAnnotationLive(
									region.id,
									convertAnnotationKind(region, kind, {
										footage: footageOf(region.id),
										frameAspect,
									}),
								);
								void tl.commitAnnotationChange();
							}}
						/>,
					)}
					{paneStack(
						ts("annotation.timing"),
						<div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
							<div
								style={{
									display: "grid",
									gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
									gap: 8,
								}}
							>
								<NumericField
									label={ts("annotation.startTime")}
									value={startSec}
									min={0}
									max={Math.max(0, endSec - MIN_ANNOTATION_SPAN_SEC)}
									suffix="s"
									onCommit={(next) => updateSpan("start", next)}
								/>
								<NumericField
									label={ts("annotation.endTime")}
									value={endSec}
									min={startSec + MIN_ANNOTATION_SPAN_SEC}
									max={99999}
									suffix="s"
									onCommit={(next) => updateSpan("end", next)}
								/>
								<NumericField
									label={ts("annotation.duration")}
									value={Math.max(0, endSec - startSec)}
									min={MIN_ANNOTATION_SPAN_SEC}
									max={99999}
									suffix="s"
									onCommit={(next) => updateSpan("duration", next)}
								/>
							</div>
							<p className={shell.hint} style={{ margin: 0 }}>
								{ts("annotation.timingHint")}
							</p>
						</div>,
					)}
					{isBoxedEffect
						? paneStack(
								ts("annotation.positionSize"),
								<div
									style={{
										display: "grid",
										gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
										gap: 8,
									}}
								>
									<NumericField
										label="X"
										value={region.position.x}
										min={0}
										max={100}
										suffix="%"
										onCommit={(next) => updateGeometry("x", next)}
									/>
									<NumericField
										label="Y"
										value={region.position.y}
										min={0}
										max={100}
										suffix="%"
										onCommit={(next) => updateGeometry("y", next)}
									/>
									<NumericField
										label={ts("annotation.width")}
										value={region.size.width}
										min={1}
										max={100}
										suffix="%"
										onCommit={(next) => updateGeometry("width", next)}
									/>
									<NumericField
										label={ts("annotation.height")}
										value={region.size.height}
										min={1}
										max={100}
										suffix="%"
										onCommit={(next) => updateGeometry("height", next)}
									/>
								</div>,
							)
						: null}
					{region.type === "text" ? (
						<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
							<span style={{ fontSize: 13, color: "var(--fg-2)", fontWeight: 500 }}>
								{ts("annotation.textContent")}
							</span>
							<textarea
								value={region.content ?? ""}
								placeholder={ts("annotation.textPlaceholder")}
								onChange={(e) =>
									tl.updateAnnotationLive(region.id, textEdit(region, { content: e.target.value }))
								}
								onBlur={commitAnnotation}
								rows={2}
								className={shell.control}
							/>
						</div>
					) : null}
					{region.type === "image" ? (
						<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
							{/* Read as a data URL, which is what the renderer expects: `content` holds
							    "Separate storage for image data URL" (types.ts) and both the preview
							    overlay and the compositor read it from there. */}
							<label className={PANE_BUTTON} htmlFor={`ann-img-${region.id}`}>
								{ts("annotation.uploadImage")}
							</label>
							<input
								id={`ann-img-${region.id}`}
								type="file"
								accept="image/jpeg,image/png,image/gif,image/webp"
								style={{ display: "none" }}
								onChange={(e) => {
									const file = e.target.files?.[0];
									if (!file) return;
									if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) {
										toast.error(ts("annotation.imageFormatsOnly"));
										return;
									}
									const reader = new FileReader();
									reader.onload = () => {
										tl.updateAnnotationLive(region.id, { content: String(reader.result) });
										void tl.commitAnnotationChange();
										toast.success(ts("annotation.imageUploadSuccess"));
									};
									reader.readAsDataURL(file);
								}}
							/>
						</div>
					) : null}
					{region.type === "figure" ? (
						<>
							{paneStack(
								ts("annotation.arrowDirection"),
								<ChoiceRow<ArrowDirectionKind>
									label={ts("annotation.arrowDirection")}
									options={ARROW_DIRECTIONS.map(({ value, glyph, Icon }) => ({
										value,
										label: glyph,
										icon: <Icon size={16} />,
									}))}
									value={region.figureData?.arrowDirection ?? "right"}
									onChange={(arrowDirection) => {
										tl.updateAnnotationLive(region.id, {
											figureData: {
												...(region.figureData ?? { color: "#34B27B", strokeWidth: 4 }),
												arrowDirection,
											},
										});
										void tl.commitAnnotationChange();
									}}
								/>,
							)}
							{paneRow(
								ts("annotation.arrowColor"),
								<ColorField
									label={ts("annotation.arrowColor")}
									value={region.figureData?.color ?? "#34B27B"}
									onChange={(next) =>
										liveUpdate(region.id, {
											figureData: {
												...(region.figureData ?? { arrowDirection: "right", strokeWidth: 4 }),
												color: next,
											},
										})
									}
									onCommit={commitAnnotation}
								/>,
							)}
							<SliderCell
								label={ts("annotation.strokeWidth", {
									width: region.figureData?.strokeWidth ?? 4,
								})}
								value={region.figureData?.strokeWidth ?? 4}
								min={1}
								max={20}
								// The schema's default (`figureDataSchema`), the width every new arrow starts at.
								defaultValue={4}
								onChange={(next) =>
									tl.updateAnnotationLive(region.id, {
										figureData: {
											...(region.figureData ?? { arrowDirection: "right", color: "#34B27B" }),
											strokeWidth: next,
										},
									})
								}
								onCommit={() => void tl.commitAnnotationChange()}
								// Le libellé i18n interpole déjà « : 11px » ; sans ça on lisait « 11px11 ».
								showValue={false}
							/>
						</>
					) : null}
					{region.type === "spotlight" ? (
						<PrivacyEffectControls<PrivacyShape>
							shapeLabel={ts("annotation.spotlightShape")}
							shape={spotlight.shape}
							shapeOptions={[
								{ value: "rectangle", label: ts("annotation.blurShapeRectangle") },
								{ value: "oval", label: ts("annotation.blurShapeOval") },
								{ value: "circle", label: ts("annotation.blurShapeCircle") },
							]}
							onShapeChange={(shape) => {
								const patch: Partial<AxcutAnnotationRegion> = {
									spotlightData: { ...spotlight, shape },
								};
								if (shape === "circle") {
									Object.assign(
										patch,
										fitCircleBox(
											{ position: region.position, size: region.size },
											shapeAspectOf(region.id),
										),
									);
								}
								tl.updateAnnotationLive(region.id, patch);
								void tl.commitAnnotationChange();
							}}
							strengthLabel={ts("annotation.spotlightIntensity")}
							strength={Math.round(spotlight.intensity * 100)}
							strengthDefault={65}
							onStrengthChange={(next) =>
								tl.updateAnnotationLive(region.id, {
									spotlightData: { ...spotlight, intensity: next / 100 },
								})
							}
							onStrengthCommit={() => void tl.commitAnnotationChange()}
						>
							<SliderCell
								label={ts("annotation.spotlightBoost")}
								value={Math.round((spotlight.boost ?? 0) * 100)}
								min={0}
								max={100}
								suffix="%"
								defaultValue={22}
								onChange={(next) =>
									tl.updateAnnotationLive(region.id, {
										spotlightData: { ...spotlight, boost: next / 100 },
									})
								}
								onCommit={() => void tl.commitAnnotationChange()}
							/>
							<SliderCell
								label={ts("annotation.spotlightFeather")}
								value={Math.round(spotlight.feather * 100)}
								min={0}
								max={50}
								suffix="%"
								defaultValue={30}
								onChange={(next) =>
									tl.updateAnnotationLive(region.id, {
										spotlightData: { ...spotlight, feather: next / 100 },
									})
								}
								onCommit={() => void tl.commitAnnotationChange()}
							/>
						</PrivacyEffectControls>
					) : null}
					{region.type === "magnifier" ? (
						<>
							{paneStack(
								ts("annotation.magnifierShape"),
								<ChoiceRow<"circle" | "rectangle">
									label={ts("annotation.magnifierShape")}
									options={[
										{ value: "circle", label: ts("annotation.blurShapeCircle") },
										{ value: "rectangle", label: ts("annotation.blurShapeRectangle") },
									]}
									value={magnifier.shape}
									onChange={(shape) => {
										const patch: Partial<AxcutAnnotationRegion> = {
											magnifierData: { ...magnifier, shape },
										};
										if (shape === "circle") {
											Object.assign(
												patch,
												fitCircleBox(
													{ position: region.position, size: region.size },
													shapeAspectOf(region.id),
												),
											);
										}
										tl.updateAnnotationLive(region.id, patch);
										void tl.commitAnnotationChange();
									}}
								/>,
							)}
							<SliderCell
								label={ts("annotation.magnifierZoom")}
								value={Math.round(magnifier.zoom * 100)}
								min={Math.round(MIN_MAGNIFIER_ZOOM * 100)}
								max={Math.round(MAX_MAGNIFIER_ZOOM * 100)}
								step={5}
								suffix="%"
								defaultValue={Math.round(DEFAULT_MAGNIFIER_DATA.zoom * 100)}
								onChange={(next) =>
									tl.updateAnnotationLive(region.id, {
										magnifierData: { ...magnifier, zoom: next / 100 },
									})
								}
								onCommit={() => void tl.commitAnnotationChange()}
							/>
							{paneStack(
								ts("annotation.magnifierBorder"),
								<ChoiceRow<"none" | "thin" | "strong">
									label={ts("annotation.magnifierBorder")}
									options={[
										{ value: "none", label: ts("annotation.magnifierBorderNone") },
										{ value: "thin", label: ts("annotation.magnifierBorderThin") },
										{ value: "strong", label: ts("annotation.magnifierBorderStrong") },
									]}
									value={magnifier.border}
									onChange={(border) => {
										tl.updateAnnotationLive(region.id, {
											magnifierData: { ...magnifier, border },
										});
										void tl.commitAnnotationChange();
									}}
								/>,
							)}
							{paneStack(
								ts("annotation.magnifierPath"),
								<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
									<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
										{magnifierKeyframes.length === 0 ? (
											<button
												type="button"
												className={`${shell.btn} ${shell.btnPrimary}`}
												style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
												onClick={startMagnifierMotion}
											>
												<MapPin size={13} />
												{ts("annotation.startPath")}
											</button>
										) : (
											<>
												<button
													type="button"
													className={PANE_BUTTON}
													style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
													onClick={addMagnifierKeyframe}
												>
													<Plus size={13} />
													{ts("annotation.magnifierAddKeyframe")}
												</button>
												<button
													type="button"
													className={PANE_BUTTON}
													onClick={() => {
														tl.updateAnnotationLive(region.id, {
															magnifierData: { ...magnifier, keyframes: [] },
														});
														void tl.commitAnnotationChange();
													}}
												>
													{ts("annotation.magnifierClearPath")}
												</button>
											</>
										)}
									</div>
									<p className={shell.hint} style={{ margin: 0 }}>
										{ts(
											magnifierKeyframes.length === 0
												? "annotation.magnifierPathHint"
												: "annotation.magnifierActiveHint",
										)}
									</p>
									{magnifierKeyframes.length > 0 ? (
										<div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
											{magnifierKeyframes.map((keyframe, index) => {
												const atSec =
													region.startMs / 1000 +
													(keyframe.t * (region.endMs - region.startMs)) / 1000;
												return (
													<div
														key={`${keyframe.t}-${index}`}
														style={{ display: "flex", alignItems: "center", gap: 4 }}
													>
														<button
															type="button"
															className={PANE_BUTTON}
															style={{
																flex: 1,
																display: "inline-flex",
																alignItems: "center",
																gap: 6,
																justifyContent: "flex-start",
															}}
															onClick={() => tl.setCurrentTime(atSec)}
														>
															<MapPin size={12} />
															{ts("annotation.magnifierKeyframe", {
																time: formatSeconds(atSec),
																percent: Math.round(keyframe.t * 100),
															})}
														</button>
														<button
															type="button"
															className={PANE_BUTTON}
															aria-label={ts("annotation.magnifierRemoveKeyframe")}
															onClick={() => {
																tl.updateAnnotationLive(region.id, {
																	magnifierData: {
																		...magnifier,
																		keyframes: removeMagnifierKeyframe(magnifier, index),
																	},
																});
																void tl.commitAnnotationChange();
															}}
														>
															<Trash2 size={12} />
														</button>
													</div>
												);
											})}
										</div>
									) : null}
								</div>,
							)}
						</>
					) : null}
					{region.type === "blur" ? (
						<>
							{paneStack(
								ts("annotation.blurType"),
								<ChoiceRow<"blur" | "mosaic">
									label={ts("annotation.blurType")}
									options={[
										{ value: "blur", label: ts("annotation.blurTypeBlur") },
										{ value: "mosaic", label: ts("annotation.blurTypeMosaic") },
									]}
									value={blurType}
									onChange={(type) => {
										tl.updateAnnotationLive(region.id, {
											blurData: {
												...blur,
												...redactionAmounts(redactionStrengthPercent(blur)),
												type,
											},
										});
										void tl.commitAnnotationChange();
									}}
								/>,
							)}
							<PrivacyEffectControls<NonNullable<AxcutAnnotationRegion["blurData"]>["shape"]>
								shapeLabel={ts("annotation.blurShape")}
								shape={blur.shape}
								shapeOptions={[
									{ value: "rectangle", label: ts("annotation.blurShapeRectangle") },
									{ value: "oval", label: ts("annotation.blurShapeOval") },
									{ value: "circle", label: ts("annotation.blurShapeCircle") },
									// Le tracé libre n'est plus proposé à la création : sa saisie était cassée et
									// le rendu ne couvrait que la boîte englobante. Un outil de confidentialité
									// à moitié fiable vaut moins que pas d'outil, parce qu'on lui fait confiance.
									// Le choix reste visible pour une annotation qui l'utilise déjà, avec la
									// phrase qui dit ce que le rendu en fait — plutôt que de le faire disparaître
									// d'un projet existant.
									...(blur.shape === "freehand"
										? [{ value: "freehand" as const, label: ts("annotation.blurShapeFreehand") }]
										: []),
								]}
								onShapeChange={(shape) => {
									const patch: Partial<AxcutAnnotationRegion> = {
										blurData: { ...blur, shape },
									};
									if (shape === "circle") {
										Object.assign(
											patch,
											fitCircleBox(
												{ position: region.position, size: region.size },
												shapeAspectOf(region.id),
											),
										);
									}
									tl.updateAnnotationLive(region.id, patch);
									void tl.commitAnnotationChange();
								}}
								strengthLabel={ts("annotation.blurIntensity")}
								strength={redactionStrength}
								strengthDefault={redactionDefault}
								onStrengthChange={(next) =>
									tl.updateAnnotationLive(region.id, {
										blurData: { ...blur, ...redactionAmounts(next) },
									})
								}
								onStrengthCommit={() => void tl.commitAnnotationChange()}
							>
								{blur.shape === "freehand" ? (
									// Say it rather than let the user discover it: the compositor masks the
									// bounding box for a freehand shape, deliberately over-covering instead
									// of leaving anything the user marked private visible in the export.
									<p className={shell.hint}>{te("inspector.freehandRendersAsBox")}</p>
								) : null}
							</PrivacyEffectControls>
						</>
					) : null}
					{region.type === "text" ? (
						// Le nombre vaut « pixels à 1080 » (cf. annotationScale.ts) : aperçu et rendu le
						// multiplient tous deux par la hauteur du cadre, donc il veut dire la même chose
						// des deux côtés. La boîte suit : elle reste taillée sur le texte.
						<AnnotationSizeControl
							size={region.style?.fontSize ?? 32}
							onChange={(fontSize) => {
								tl.updateAnnotationLive(
									region.id,
									textEdit(region, { style: { ...region.style, fontSize } }),
								);
								commitAnnotation();
							}}
						/>
					) : null}
					{region.type === "text"
						? paneStack(
								ts("annotation.background"),
								// Trois plaques nommées : la plaque porte seule l'état allumé/éteint, et en
								// choisir une ajuste un texte qui y deviendrait illisible. Une couleur libre
								// d'un projet plus ancien reste montrée tant qu'elle est là, comme le tracé
								// libre du flou.
								<ChoiceRow<TextPlate | "custom">
									label={ts("annotation.background")}
									// Quatre libellés ne tiennent pas sur une rangée : « Personnalisé » était rogné.
									columns={plate === "custom" ? 2 : undefined}
									options={[
										{ value: "none", label: ts("textPlate.none") },
										{ value: "dark", label: ts("textPlate.dark") },
										{ value: "light", label: ts("textPlate.light") },
										...(plate === "custom"
											? [{ value: "custom" as const, label: ts("textPlate.custom") }]
											: []),
									]}
									value={plate}
									onChange={(next) => {
										if (next === "custom") return;
										tl.updateAnnotationLive(region.id, {
											style: setTextPlate(region.style, next),
										});
										void tl.commitAnnotationChange();
									}}
								/>,
							)
						: null}
					{region.type === "text"
						? paneStack(
								ts("annotation.color"),
								<TextColorField
									label={ts("annotation.color")}
									value={region.style?.color ?? "#ffffff"}
									plate={region.style?.backgroundColor ?? "transparent"}
									onChange={(next) =>
										liveUpdate(region.id, {
											style: { ...region.style, color: next },
										})
									}
									onCommit={commitAnnotation}
								/>,
							)
						: null}
					{region.type === "text"
						? paneStack(
								ts("textAnimation.title"),
								// Les sept animations existaient : nommées dans le schéma, traduites dans les
								// treize langues, transportées jusqu'au compositeur — et injouables, faute de
								// ce sélecteur. Trois par rangée : « Typewriter » et ses traductions tiennent.
								<ChoiceRow<AnnotationTextAnimation>
									label={ts("textAnimation.selectAnimation")}
									columns={3}
									options={TEXT_ANIMATION_VALUES.map((value) => ({
										value,
										label: ts(`textAnimation.${value === "slide-left" ? "slideLeft" : value}`),
									}))}
									value={region.style?.textAnimation ?? "none"}
									onChange={(textAnimation) => {
										tl.updateAnnotationLive(region.id, {
											style: { ...region.style, textAnimation },
										});
										void tl.commitAnnotationChange();
									}}
								/>,
							)
						: null}
					<button type="button" onClick={deleteAndClose} className={PANE_BUTTON}>
						<Trash2 size={16} style={{ color: "var(--danger)" }} />
						{ts("annotation.deleteAnnotation")}
					</button>
				</div>
			</div>
		);
	}

	if (selection.kind === "shaderEffect") {
		const region = tl.shaderEffectRanges.find((r) => r.id === selection.id);
		const effect = region ? tl.shaderEffects.find((e) => e.id === region.effectId) : undefined;
		if (!region || !effect) return null;
		return (
			<ShaderEffectPane
				key={region.id}
				tl={tl}
				region={region}
				effect={effect}
				onClose={onClose}
				onDelete={deleteAndClose}
				bodyStyle={bodyStyle}
			/>
		);
	}

	if (selection.kind === "layout") {
		const index = tl.layoutSegments.findIndex((r) => r.ids.includes(selection.id));
		const run = tl.layoutSegments[index];
		const isBase = !run && selection.id === LAYOUT_BASE_ID;
		if (!run && !isBase) return null;
		const total = tl.clips.reduce((max, clip) => Math.max(max, clip.timelineEndSec), 0);
		const start = run ? run.start : 0;
		const end = run ? run.end : total;
		const preset = run ? run.member.preset : defaultLayoutPreset(doc ?? { legacyEditor: null });
		const hasCamera = tl.clips.some(
			(clip) =>
				clip.timelineEndSec > start &&
				clip.timelineStartSec < end &&
				tl.assets.some(
					(asset) =>
						asset.id === clip.assetId && asset.cameraTrack?.visible && asset.cameraTrack.sourcePath,
				),
		);
		return (
			<div>
				{paneHeader(<LayoutIcon size={15} />, tt("layouts.title"), onClose, tc("actions.close"))}
				<div style={bodyStyle}>
					<div>
						{tt("layouts.fromUntil", {
							start: formatSeconds(start),
							end: formatSeconds(end),
						})}
					</div>
					<LayoutPicker
						value={preset}
						hasCamera={hasCamera}
						onSelect={(next) => {
							if (run) void tl.setLayoutPreset(run.ids[0], next);
							else void tl.addLayoutChange(next, 0);
						}}
					/>
					{!hasCamera && preset !== "no-webcam" ? <p>{tt("layouts.noCamera")}</p> : null}
					{run && index > 0 ? (
						<button type="button" onClick={deleteAndClose} className={PANE_BUTTON}>
							<Trash2 size={14} />
							{tt("layouts.removeChange")}
						</button>
					) : null}
				</div>
			</div>
		);
	}

	// trim — a trim ventilated across a clip boundary is 2+ DSL rows that render
	// as one coalesced pill (see V4Timeline's trimPills), so the DURATION shown has to be
	// the group's, not the clicked row's. Deleting no longer needs the same expansion here:
	// `removeRegion` drops the whole pill for every kind (`dropTrimPillsByIds`), which is
	// what this pane used to have to arrange for itself.
	const trimGroup = coalescedTrimGroups(tl.trimRanges, tl.clips).find((g) =>
		g.ids.includes(selection.id),
	);
	if (!trimGroup) return null;
	const durationSec = Math.max(0, trimGroup.end - trimGroup.start);
	const deleteTrimGroup = () => {
		void tl.removeRegion("trim", selection.id);
		onClose();
	};
	return (
		<div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
			{paneHeader(<Scissors size={16} />, tt("labels.trim"), onClose, tc("actions.close"))}
			<div style={bodyStyle}>
				<p className={shell.hint}>
					{te("inspector.trimHiddenDuration", { duration: durationSec.toFixed(1) })}
				</p>
				{/* Deleting the trim restores the footage, so it reads as an undo, not a delete. */}
				<button type="button" onClick={deleteTrimGroup} className={PANE_BUTTON}>
					<Undo2 size={16} />
					{te("inspector.restoreDeleteTrim")}
				</button>
			</div>
		</div>
	);
}

/** Every action of the selection pane, delete included: the red icon says it destroys; a red
 *  slab outshouted every setting above it. */
