// Split out of RightPanes.tsx (third batch refactor).

import { Camera } from "lucide-react";
import {
	type ReactNode,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { type WebcamBackgroundMode } from "@/components/video-editor/types";
import { useScopedT } from "@/contexts/I18nContext";
import { useExperimentalVirtualAvatar } from "@/hooks/useExperimentalVirtualAvatar";
import { layoutRuns, setLayoutPreset } from "@/lib/ai-edition/document/layout";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import { assetCameraSource, hasAnyClipWithCamera } from "@/lib/ai-edition/timeline/camera";
import { formatSec } from "@/lib/ai-edition/timeline/format";
import { resolveWebcamLayoutPreset, supportsWebcamReactiveZoom } from "@/lib/compositeLayout";
import {
	DEFAULT_WEBCAM_AVATAR,
	DEFAULT_WEBCAM_BEAUTY,
	DEFAULT_WEBCAM_ROUNDNESS,
	SETTING_BOUNDS,
	WEBCAM_ANCHOR_GRID,
	WEBCAM_SIZE_MAX,
	WEBCAM_SIZE_MIN,
	type WebcamAnchor,
	type WebcamMask,
	webcamAnchorFractions,
} from "@/lib/projectDefaults";
import { wallpaperStyle } from "@/lib/wallpaper";
import { isNativeCompositorActive, setNativeParam } from "@/native";
import {
	SEGMENTATION_HEIGHT,
	SEGMENTATION_WIDTH,
	segmentCameraFrame,
} from "@/native/compositorViewClient";
import { useCanSegmentCamera } from "../../../native/hooks/useSegmentationSupport";
import styles from "../NewEditorShell.module.css";
import { AvatarPackPicker } from "../v4/AvatarPackPicker";
import { LayoutPicker } from "../v4/LayoutPicker";
import { RecHelp } from "../v4/RecHelp";
import { useWallpaperFileInput, WallpaperPicker } from "./BackgroundPane";
import { ChoiceRow, namedLevelRow, Pane, SHADOW_LEVELS, SliderCell, Toggle } from "./shared";

// ─── Layout (webcam)──────────────────────────────────────────────

// Webcam size (% of frame width) that maps to the native compositor's default PiP webcam
// (fixture a_side = 320px @ 1920 ≈ 16.7%). `webcamSizePreset / this` = the native size scale
// (1 = fixture default), so the slider reads as a direct multiplier on the shipped webcam.
const NATIVE_WEBCAM_BASE_PCT = 16.7;

// The camera's two proportions. Its rounding is the slider under them, and each icon draws it.
const CAMERA_SHAPES = [
	{ value: "square", labelKey: "layout.shapes.square", x: 4, y: 4, w: 16, h: 16 },
	{ value: "rectangle", labelKey: "layout.shapes.original", x: 3, y: 6, w: 18, h: 12 },
] as const satisfies ReadonlyArray<{ value: WebcamMask } & Record<string, unknown>>;

const ANCHOR_KEYS: Record<WebcamAnchor, string> = {
	"top-left": "layout.anchors.topLeft",
	top: "layout.anchors.top",
	"top-right": "layout.anchors.topRight",
	left: "layout.anchors.left",
	right: "layout.anchors.right",
	"bottom-left": "layout.anchors.bottomLeft",
	bottom: "layout.anchors.bottom",
	"bottom-right": "layout.anchors.bottomRight",
};

/** The frame, with the camera where this anchor puts it (viewBox 0 0 32 22, as the presets). */
function anchorIcon(anchor: WebcamAnchor) {
	const [fx, fy] = webcamAnchorFractions(anchor);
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
				x={4 + fx * 16}
				y={4 + fy * 8}
				width="8"
				height="6"
				rx="1.5"
				fill="currentColor"
				stroke="none"
			/>
		</svg>
	);
}

// The camera-background control used to be gated on the platform: the mask is produced by the
// native compositor, and Linux carried the shader branch with nothing feeding it, so `fx.z`
// never left 0 there and the setting would have changed nothing. The Linux back-end now
// captures the frame and uploads the mask like the other two, so the gate had become a lie
// and is gone — all three platforms segment.
const CAMERA_BACKGROUND_MODES: Array<{
	value: "none" | "transparent" | "blur" | "custom";
	labelKey: string;
	icon: ReactNode;
}> = [
	{
		value: "none",
		labelKey: "layout.bgModes.none",
		icon: <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 3" />,
	},
	{
		value: "transparent",
		labelKey: "layout.bgModes.transparent",
		icon: (
			<>
				<circle cx="12" cy="8" r="4" />
				<path d="M6 20v-2a6 6 0 0 1 12 0v2" />
			</>
		),
	},
	{
		value: "blur",
		labelKey: "layout.bgModes.blur",
		icon: (
			<>
				<circle cx="12" cy="12" r="9" strokeDasharray="2 2" />
				<circle cx="12" cy="12" r="4" />
			</>
		),
	},
	{
		value: "custom",
		labelKey: "layout.bgModes.custom",
		icon: (
			<>
				<rect x="3" y="3" width="18" height="18" rx="2" />
				<circle cx="8.5" cy="8.5" r="1.5" />
				<path d="m21 15-5-5L5 21" />
			</>
		),
	},
];

function HelpLabel({ label, helpKey }: { label: string; helpKey: string }) {
	return (
		<span className={styles.label} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
			<span>{label}</span>
			<RecHelp title={label} helpKey={helpKey} />
		</span>
	);
}

function SectionLabelWithHelp({ label, helpKey }: { label: string; helpKey: string }) {
	return (
		<div className={styles.sectionLabel} style={{ display: "flex", alignItems: "center", gap: 6 }}>
			<span>{label}</span>
			<RecHelp title={label} helpKey={helpKey} />
		</div>
	);
}

export function LayoutPane() {
	const canSegmentCamera = useCanSegmentCamera();
	const experimentalVirtualAvatar = useExperimentalVirtualAvatar();
	const ts = useScopedT("settings");
	const tt = useScopedT("timeline");
	const { settings, set, setLive, commit, hasDocument } = useEditorSettings();
	const { pick: handlePickWebcamWallpaper, input: webcamWallpaperInput } = useWallpaperFileInput(
		(dataUrl) => set({ webcamWallpaper: dataUrl }),
	);
	const document = useProjectStore((s) => s.document);
	const currentTime = useProjectStore((s) => s.currentTimeSec);
	const saveDocument = useProjectStore((s) => s.saveDocument);
	const runs = useMemo(() => (document ? layoutRuns(document) : []), [document]);
	const hasLayoutChanges =
		Boolean(document?.layoutRegions?.length) ||
		runs.length > 1 ||
		Boolean(runs[0]?.member.legacyCamera);
	const lastPassage = runs.at(-1);
	const passage =
		runs.find((r) => currentTime >= r.start && currentTime < r.end) ??
		(lastPassage && currentTime >= lastPassage.end ? lastPassage : undefined);
	// A project can hold clips with no camera attached at all (plain imports or a
	// recording made without a webcam). Keep the saved camera preference for later, but
	// make the disabled control describe whether this project has any camera at all.
	//
	// The preset is global while the camera is per clip, so a MIXED project shows the
	// saved preset here while the playhead may sit over a camera-less clip — the
	// preview and the scene answer `hasCamera` per clip, this panel answers it for the
	// project. Deliberately `hasAnyClipWithCamera` (is a camera attached?) and not
	// `assetCameraSource` (attached AND visible): a hidden camera keeps its saved preset
	// on display, because this panel is the surface you would use to un-hide it.
	//
	// Memoised because the pane subscribes to the whole document, and `setLive` during a
	// slider drag replaces it every frame — this scan is O(clips x assets).
	const hasAnyCamera = useMemo(
		() => (document ? hasAnyClipWithCamera(document.assets, document.timeline.clips) : false),
		[document],
	);
	const effectiveLayoutPreset = resolveWebcamLayoutPreset(
		hasLayoutChanges && passage ? passage.member.preset : settings.webcamLayoutPreset,
		hasAnyCamera,
	);
	const passageHasCamera =
		!hasLayoutChanges || !passage
			? hasAnyCamera
			: Boolean(
					document?.timeline.clips.some(
						(clip) =>
							clip.timelineEndSec > passage.start &&
							clip.timelineStartSec < passage.end &&
							document.assets.some(
								(asset) =>
									asset.id === clip.assetId &&
									asset.cameraTrack?.visible &&
									asset.cameraTrack.sourcePath,
							),
					),
				);

	// Synchro initiale : cf. NativeCompositorOverlay (`pushAllNativeParams`).
	// the mask shape picker only makes sense for Picture-in-Picture.
	// Dual-frame (side-by-side) and vertical-stack (top/bottom) weld the camera
	// to the screen as one block — the mask is rectangular and sized off the
	// screen capture — so we hide those controls when the preset isn't PiP.
	const isPip = effectiveLayoutPreset === "picture-in-picture";
	// Same reason for "Shrink on zoom": shrinking the camera mid-zoom would tear a
	// hole in the block, so the block layouts force it off (see
	// `supportsWebcamReactiveZoom`) and the toggle is dropped rather than shown
	// as a control that does nothing.
	const supportsReactiveZoom = supportsWebcamReactiveZoom(effectiveLayoutPreset);
	const layoutControlsDisabled = !hasDocument || !hasAnyCamera;
	// The controls go dead and the preset reads "No Webcam", but the saved preference is
	// still on disk. Say so, otherwise the only signal the user gets is their setting
	// apparently having been thrown away.
	const helpText = hasDocument && !hasAnyCamera ? ts("layout.helpNoWebcam") : ts("layout.help");
	// The first camera on the timeline, as a URL the thumbnail can load. `assetCameraSource`
	// rather than the raw track, for the same reason every other camera consumer uses it.
	const cameraSrc = useMemo(() => {
		if (!document) return null;
		for (const clip of document.timeline.clips) {
			const { path } = assetCameraSource(document.assets.find((a) => a.id === clip.assetId));
			if (path) return /^(https?|blob|data):/.test(path) ? path : toFileUrl(path);
		}
		return null;
	}, [document]);
	const webcamCrop = settings.webcamCropRegion;
	// Read straight off the pan, not back out of the rect. The rect cannot answer at 100%
	// zoom — it is the whole frame, so its offset is 0 whatever the user chose — and it gave
	// a drifting answer on the way there, because the offset gets squeezed toward the near
	// edge as the window grows while the picture itself does not move.
	const cropPan = settings.webcamCropPan;
	/** Rect from zoom and pan. `pan * (1 - size)` cannot leave the frame, so nothing clamps. */
	const cropRegionFor = (size: number, pan: { x: number; y: number }) => ({
		x: pan.x * (1 - size),
		y: pan.y * (1 - size),
		width: size,
		height: size,
	});
	const setCropFrame = (size: number, pan: { x: number; y: number }) => {
		// One patch for both, so a half-written pair can never reach disk.
		setLive({ webcamCropPan: pan, webcamCropRegion: cropRegionFor(size, pan) });
	};
	return (
		<Pane title={ts("layout.title")} icon={<Camera size={16} />} helpText={helpText}>
			<div className={styles.sectionLabel}>
				{ts("layout.preset")}
				<span className={styles.sectionLabelValue}>{tt(`layouts.${effectiveLayoutPreset}`)}</span>
			</div>
			<div className={styles.label} style={{ marginBottom: 8 }}>
				{!hasLayoutChanges
					? tt("layouts.wholeVideo")
					: passage &&
						tt("layouts.fromUntil", {
							start: formatSec(passage.start),
							end: formatSec(passage.end),
						})}
			</div>
			<LayoutPicker
				iconOnly
				label={ts("layout.preset")}
				value={effectiveLayoutPreset}
				hasCamera={passageHasCamera}
				disabled={!hasDocument || (hasLayoutChanges && !passage)}
				onSelect={(preset) => {
					if (!document) return;
					if (hasLayoutChanges) {
						if (!passage) return;
						void saveDocument(setLayoutPreset(document, passage.ids[0], preset), { history: true });
					} else void set({ webcamLayoutPreset: preset });
				}}
			/>
			{hasLayoutChanges && !passageHasCamera ? (
				<p className={styles.label}>{tt("layouts.noCamera")}</p>
			) : null}
			<div className={styles.sectionLabel} style={{ marginTop: 16 }}>
				{tt("layouts.sharedSettings")}
			</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("layout.mirrorWebcam")}</span>
				<Toggle
					checked={settings.webcamMirrored}
					disabled={layoutControlsDisabled}
					onChange={(v) => {
						void set({ webcamMirrored: v });
						if (isNativeCompositorActive()) {
							setNativeParam("webcamMirror", v);
						}
					}}
				/>
			</div>
			{supportsReactiveZoom ? (
				<div className={styles.paneRow}>
					<span className={styles.label}>{ts("layout.reactiveWebcam")}</span>
					<Toggle
						checked={settings.webcamReactiveZoom}
						ariaLabel={ts("layout.reactiveWebcam")}
						tooltip={ts("layout.reactiveWebcamTip")}
						disabled={layoutControlsDisabled}
						onChange={(v) => void set({ webcamReactiveZoom: v })}
					/>
				</div>
			) : null}
			<div className={styles.sectionLabel}>{ts("layout.webcamBeauty")}</div>
			<div className={styles.paneRow}>
				<HelpLabel label={ts("layout.webcamBeauty")} helpKey="beauty" />
				<Toggle
					checked={settings.webcamBeauty.enabled}
					disabled={layoutControlsDisabled}
					onChange={(v) => void set({ webcamBeauty: { enabled: v } })}
				/>
			</div>
			{settings.webcamBeauty.enabled ? (
				<div className={styles.sliderGrid}>
					<SliderCell
						label={ts("layout.webcamBeautySmooth")}
						value={Math.round(settings.webcamBeauty.smooth * 100)}
						min={0}
						max={100}
						defaultValue={Math.round(DEFAULT_WEBCAM_BEAUTY.smooth * 100)}
						suffix="%"
						disabled={layoutControlsDisabled}
						onChange={(next) => setLive({ webcamBeauty: { smooth: next / 100 } })}
						onCommit={() => void commit()}
					/>
					<SliderCell
						label={ts("layout.webcamBeautyBrighten")}
						value={Math.round(settings.webcamBeauty.brighten * 100)}
						min={0}
						max={100}
						defaultValue={Math.round(DEFAULT_WEBCAM_BEAUTY.brighten * 100)}
						suffix="%"
						disabled={layoutControlsDisabled}
						onChange={(next) => setLive({ webcamBeauty: { brighten: next / 100 } })}
						onCommit={() => void commit()}
					/>
					<SliderCell
						label={ts("layout.webcamBeautyTone")}
						value={Math.round(settings.webcamBeauty.tone * 100)}
						min={0}
						max={100}
						defaultValue={Math.round(DEFAULT_WEBCAM_BEAUTY.tone * 100)}
						suffix="%"
						disabled={layoutControlsDisabled}
						onChange={(next) => setLive({ webcamBeauty: { tone: next / 100 } })}
						onCommit={() => void commit()}
					/>
					<SliderCell
						label={ts("layout.webcamBeautySlim")}
						value={Math.round(settings.webcamBeauty.slim * 100)}
						min={0}
						max={100}
						defaultValue={Math.round(DEFAULT_WEBCAM_BEAUTY.slim * 100)}
						suffix="%"
						disabled={layoutControlsDisabled}
						onChange={(next) => setLive({ webcamBeauty: { slim: next / 100 } })}
						onCommit={() => void commit()}
					/>
					<SliderCell
						label={ts("layout.webcamBeautyClarity")}
						value={Math.round(settings.webcamBeauty.clarity * 100)}
						min={0}
						max={100}
						defaultValue={Math.round(DEFAULT_WEBCAM_BEAUTY.clarity * 100)}
						suffix="%"
						disabled={layoutControlsDisabled}
						onChange={(next) => setLive({ webcamBeauty: { clarity: next / 100 } })}
						onCommit={() => void commit()}
					/>
				</div>
			) : null}
			{experimentalVirtualAvatar ? (
				<>
					<div className={styles.sectionLabel}>{ts("layout.webcamAvatar")}</div>
					<div className={styles.paneRow}>
						<HelpLabel label={ts("layout.webcamAvatar")} helpKey="cameraAvatar" />
						<Toggle
							checked={settings.webcamAvatar.enabled}
							disabled={layoutControlsDisabled}
							onChange={(v) => {
								void set({ webcamAvatar: { enabled: v } });
								if (isNativeCompositorActive()) setNativeParam("webcamAvatarEnabled", v);
							}}
						/>
					</div>
					{settings.webcamAvatar.enabled ? (
						<div className={styles.sliderGrid}>
							<SliderCell
								label={ts("layout.webcamAvatarSize")}
								helpKey="cameraAvatarSize"
								helpTitle={ts("layout.webcamAvatarSize")}
								value={Math.round(settings.webcamAvatar.size * 100)}
								min={Math.round(SETTING_BOUNDS.webcamAvatarSize[0] * 100)}
								max={Math.round(SETTING_BOUNDS.webcamAvatarSize[1] * 100)}
								defaultValue={Math.round(DEFAULT_WEBCAM_AVATAR.size * 100)}
								suffix="%"
								disabled={layoutControlsDisabled}
								onChange={(next) => {
									setLive({ webcamAvatar: { size: next / 100 } });
									if (isNativeCompositorActive()) setNativeParam("webcamAvatarSize", next / 100);
								}}
								onCommit={() => void commit()}
							/>
						</div>
					) : null}
					{settings.webcamAvatar.enabled ? (
						<>
							<div className={styles.paneRow} style={{ paddingBottom: 4 }}>
								<HelpLabel label={ts("layout.webcamAvatarPack")} helpKey="cameraAvatarPack" />
							</div>
							<AvatarPackPicker
								value={settings.webcamAvatar.packId}
								disabled={layoutControlsDisabled}
								onChange={(packId) => void set({ webcamAvatar: { packId } })}
							/>
						</>
					) : null}
				</>
			) : null}
			{isPip ? (
				<>
					{/* A cutout camera has no bubble, so no shadow to tune. */}
					{settings.webcamBackgroundMode !== "transparent"
						? namedLevelRow(
								ts("effects.shadow"),
								SHADOW_LEVELS.map((level) => ({ value: level.value, label: ts(level.labelKey) })),
								settings.webcamShadowIntensity,
								layoutControlsDisabled,
								(webcamShadowIntensity) => void set({ webcamShadowIntensity }),
							)
						: null}
					<SectionLabelWithHelp label={ts("layout.webcamShape")} helpKey="cameraShape" />
					<div style={{ padding: "0 var(--sp-4) 12px" }}>
						<ChoiceRow<WebcamMask>
							label={ts("layout.webcamShape")}
							display="both"
							tiles
							options={CAMERA_SHAPES.map((shape) => ({
								value: shape.value,
								label: ts(shape.labelKey),
								icon: (
									<svg
										viewBox="0 0 24 24"
										width={22}
										height={22}
										fill="none"
										stroke="currentColor"
										strokeWidth="2"
										aria-hidden="true"
									>
										<rect
											x={shape.x}
											y={shape.y}
											width={shape.w}
											height={shape.h}
											rx={(settings.webcamRoundness * Math.min(shape.w, shape.h)) / 2}
										/>
									</svg>
								),
							}))}
							value={settings.webcamMaskShape}
							disabled={layoutControlsDisabled}
							onChange={(shape) => {
								// An untouched roundness follows the shape to its own default; a tuned one stays.
								const untouched =
									settings.webcamRoundness === DEFAULT_WEBCAM_ROUNDNESS[settings.webcamMaskShape];
								void set({
									webcamMaskShape: shape,
									...(untouched ? { webcamRoundness: DEFAULT_WEBCAM_ROUNDNESS[shape] } : {}),
								});
								if (isNativeCompositorActive()) {
									setNativeParam("webcamShape", shape);
								}
							}}
						/>
					</div>
					<div className={styles.sliderGrid}>
						<SliderCell
							full
							label={ts("effects.roundness")}
							helpKey="cameraRoundness"
							helpTitle={ts("effects.roundness")}
							value={Math.round(settings.webcamRoundness * 100)}
							min={0}
							max={100}
							defaultValue={Math.round(DEFAULT_WEBCAM_ROUNDNESS[settings.webcamMaskShape] * 100)}
							suffix="%"
							disabled={layoutControlsDisabled}
							onChange={(next) => setLive({ webcamRoundness: next / 100 })}
							onCommit={() => void commit()}
						/>
						<SliderCell
							full
							label={ts("layout.webcamSize")}
							value={settings.webcamSizePreset}
							min={WEBCAM_SIZE_MIN}
							max={WEBCAM_SIZE_MAX}
							defaultValue={DEFAULT_EDITOR_SETTINGS.webcamSizePreset}
							step={1}
							suffix="%"
							disabled={layoutControlsDisabled}
							onChange={(next) => {
								setLive({ webcamSizePreset: next });
								if (isNativeCompositorActive()) {
									setNativeParam("webcamSize", next / NATIVE_WEBCAM_BASE_PCT);
								}
							}}
							onCommit={() => void commit()}
						/>
					</div>
					<div className={styles.sectionLabel}>{ts("layout.webcamPosition")}</div>
					<div style={{ padding: "0 var(--sp-4) 12px" }}>
						<ChoiceRow<WebcamAnchor>
							label={ts("layout.webcamPosition")}
							columns={3}
							options={WEBCAM_ANCHOR_GRID.flat().map((anchor) =>
								anchor === null
									? null
									: { value: anchor, label: ts(ANCHOR_KEYS[anchor]), icon: anchorIcon(anchor) },
							)}
							value={settings.webcamAnchor}
							disabled={layoutControlsDisabled}
							onChange={(anchor) => void set({ webcamAnchor: anchor })}
						/>
					</div>
				</>
			) : null}
			{/* Le seul contrôle de l'éditeur dont l'effet dépend d'un binaire optionnel : sans la
			    bibliothèque ONNX Runtime, le compositeur dessine la webcam telle quelle et le réglage
			    ne fait rien. On demande donc à la machine plutôt que de deviner depuis la plateforme —
			    `process.platform` se trompait dans les deux sens : il cachait le contrôle sur des
			    builds Linux capables de segmenter, et le montrait sur les Macs Intel, pour lesquels
			    l'amont ne publie aucun binaire ONNX. */}
			{canSegmentCamera ? (
				<>
					<SectionLabelWithHelp label={ts("layout.webcamBackground")} helpKey="cameraBackground" />
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
							gap: 8,
							padding: "0 var(--sp-4) 12px",
						}}
					>
						{CAMERA_BACKGROUND_MODES.map((mode) => {
							const isActive = settings.webcamBackgroundMode === mode.value;
							return (
								<button
									type="button"
									key={mode.value}
									className={`${styles.cursorCell} ${isActive ? styles.isActive : ""}`}
									style={{
										flexDirection: "column",
										gap: 4,
										padding: "8px 4px",
										display: "flex",
										alignItems: "center",
										minWidth: 0,
									}}
									disabled={layoutControlsDisabled}
									onClick={() => {
										void set({ webcamBackgroundMode: mode.value });
									}}
								>
									<svg
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										strokeWidth="2"
										width={22}
										height={22}
									>
										{mode.icon}
									</svg>
									<span style={{ font: "500 12px/1 var(--font-body)" }}>{ts(mode.labelKey)}</span>
								</button>
							);
						})}
					</div>
					{settings.webcamBackgroundMode === "blur" ? (
						<div className={styles.sliderGrid}>
							<SliderCell
								label={ts("layout.webcamBlurIntensity")}
								helpKey="cameraBackgroundBlur"
								helpTitle={ts("layout.webcamBlurIntensity")}
								value={Math.round(settings.webcamBlurIntensity * 100)}
								min={0}
								max={100}
								defaultValue={Math.round(DEFAULT_EDITOR_SETTINGS.webcamBlurIntensity * 100)}
								suffix="%"
								disabled={layoutControlsDisabled}
								onChange={(next) => setLive({ webcamBlurIntensity: next / 100 })}
								onCommit={() => void commit()}
							/>
						</div>
					) : null}
					{settings.webcamBackgroundMode === "custom" ? (
						<div style={{ padding: "0 var(--sp-4) 12px" }}>
							<WallpaperPicker
								value={settings.webcamWallpaper}
								hasDocument={hasDocument && !layoutControlsDisabled}
								onChange={(url) => void set({ webcamWallpaper: url })}
								onLiveChange={(url) => setLive({ webcamWallpaper: url })}
								onCommit={commit}
								updateNativeBackground={false}
								onPickFile={handlePickWebcamWallpaper}
							/>
							{webcamWallpaperInput}
						</div>
					) : null}
				</>
			) : null}
			<div className={styles.sectionLabel}>{ts("layout.webcamFraming")}</div>
			<WebcamFraming
				label={ts("layout.webcamFraming")}
				src={cameraSrc}
				crop={webcamCrop}
				pan={cropPan}
				background={
					canSegmentCamera && settings.webcamBackgroundMode !== "none"
						? {
								mode: settings.webcamBackgroundMode,
								blurIntensity: settings.webcamBlurIntensity,
								wallpaper: settings.webcamWallpaper,
							}
						: null
				}
				disabled={layoutControlsDisabled}
				hint={ts("layout.webcamFramingDrag")}
				onFrameLive={setCropFrame}
				onCommit={() => void commit()}
			/>
		</Pane>
	);
}

/** The tightest the frame gets: a third of the picture, 300% zoom, the old slider's end. */
const MIN_CROP_SIZE = 1 / 3;
const FRAME_CORNERS = ["nw", "ne", "sw", "se"] as const;
type FrameCorner = (typeof FRAME_CORNERS)[number];

/** The thumbnail's frame, cut out once: a subject mask to lay over the video, and a small copy
 *  of the frame for the blur mode to blur. `null` when this machine cannot segment. */
async function cutOutSubject(
	video: HTMLVideoElement,
): Promise<{ mask: string; backdrop: string } | null> {
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx || video.videoWidth === 0) return null;
	// Blurred, a small copy is as good as the full frame. It keeps the camera's shape.
	canvas.width = SEGMENTATION_WIDTH;
	canvas.height = Math.round((SEGMENTATION_WIDTH * video.videoHeight) / video.videoWidth);
	ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
	const backdrop = canvas.toDataURL("image/jpeg");
	// The model sees the whole frame squeezed to its input size, as the compositor feeds it.
	canvas.width = SEGMENTATION_WIDTH;
	canvas.height = SEGMENTATION_HEIGHT;
	ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
	const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	const mask = await segmentCameraFrame(new Uint8Array(pixels.buffer));
	if (!mask) return null;
	// Stretched back over the video by `mask-size: 100% 100%`, as the shader samples it.
	const alpha = ctx.createImageData(canvas.width, canvas.height);
	mask.forEach((value, i) => {
		alpha.data[i * 4 + 3] = value;
	});
	ctx.putImageData(alpha, 0, 0);
	return { mask: canvas.toDataURL(), backdrop };
}

/** Où la webcam cadre, réglé à la main : une vignette de la caméra, le cadre gardé posé dessus.
 *  Le cadre EST le réglage : on le glisse pour choisir ce qu'il montre, on tire un coin pour
 *  zoomer, comme n'importe quel outil de recadrage. Il garde la forme de la caméra, que la
 *  forme choisie plus haut recoupe ensuite ; un coin ne change donc qu'une chose, la taille.
 *
 *  Le déplacement s'exprime en `pan` (0–1 par axe) et non en position du cadre, comme le reste
 *  du panneau (#412) : c'est ce qui garde le cadrage à travers un passage par 100 %. Les
 *  flèches déplacent de 5 %, + et − zooment de 10 %, et chaque pas enregistre ; les gestes
 *  écrivent en direct et enregistrent au relâchement, comme un curseur. */
function WebcamFraming({
	label,
	src,
	crop,
	pan,
	background,
	disabled,
	hint,
	onFrameLive,
	onCommit,
}: {
	label: string;
	src: string | null;
	crop: { x: number; y: number; width: number; height: number };
	pan: { x: number; y: number };
	/** The camera background to show on the thumbnail, `null` for the raw camera. */
	background: {
		mode: Exclude<WebcamBackgroundMode, "none">;
		blurIntensity: number;
		wallpaper: string;
	} | null;
	disabled: boolean;
	hint: string;
	onFrameLive: (size: number, pan: { x: number; y: number }) => void;
	onCommit: () => void;
}) {
	const boxRef = useRef<HTMLDivElement | null>(null);
	const videoRef = useRef<HTMLVideoElement | null>(null);
	// The source whose chosen frame is on screen, the one the cutout is taken from.
	const [seekedSrc, setSeekedSrc] = useState<string | null>(null);
	// Segmented once per source: the mask depends on the picture alone, so changing the mode,
	// the blur or the wallpaper afterwards is plain CSS over it. Nothing runs while the
	// background is "none".
	const [cutout, setCutout] = useState<{ src: string; mask: string; backdrop: string } | null>(
		null,
	);
	const wantsCutout = background !== null;
	useEffect(() => {
		const video = videoRef.current;
		if (!wantsCutout || !video || src === null || seekedSrc !== src) return;
		let current = true;
		cutOutSubject(video)
			.then((result) => {
				if (current && result) setCutout({ src, ...result });
			})
			.catch((err) => console.warn("[webcam-framing] segmentation failed:", err));
		return () => {
			current = false;
		};
	}, [wantsCutout, src, seekedSrc]);
	const shown = background && cutout?.src === src ? cutout : null;
	// The shader's blur radius (`blur_webcam_bg`) as a CSS deviation, at the scale of a typical
	// PiP bubble: the thumbnail cannot know the real one, so this is close, not exact.
	const blurPx = background ? (background.blurIntensity * 22 + 1.5) / 4 : 0;
	const gestureRef = useRef<
		| { kind: "move"; x: number; y: number; pan: { x: number; y: number } }
		| { kind: "resize"; anchor: { x: number; y: number }; corner: FrameCorner }
		| null
	>(null);
	// The camera's own shape, read from ITS metadata: tied to the source it was read from, so
	// another camera starts over at 16:9, and the picture stays hidden until its own shape is
	// known rather than showing a frame in the previous one's.
	const [metadata, setMetadata] = useState<{ src: string; aspect: number } | null>(null);
	const ready = src !== null && metadata?.src === src;
	const aspect = ready ? metadata.aspect : 16 / 9;
	const size = crop.width;
	const movable = !disabled && size < 0.999;
	const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

	/** A frame of `next` size at (x, y), kept inside the picture, written as size and pan. */
	const place = (next: number, x: number, y: number) => {
		const s = Math.min(1, Math.max(MIN_CROP_SIZE, next));
		const free = 1 - s;
		// At 100% there is no room to pan in, and the pan it had is what comes back.
		const nextPan =
			free < 0.001
				? pan
				: {
						x: clamp01(Math.min(free, Math.max(0, x)) / free),
						y: clamp01(Math.min(free, Math.max(0, y)) / free),
					};
		onFrameLive(s, nextPan);
	};
	/** Keyboard zoom keeps the pan, like the slider it replaces (#412): out to 100% and back in
	 *  returns the framing it started from, where zooming about the centre would reset it. */
	const zoomBy = (factor: number) =>
		onFrameLive(Math.min(1, Math.max(MIN_CROP_SIZE, size / factor)), pan);

	const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
		const gesture = gestureRef.current;
		const box = boxRef.current?.getBoundingClientRect();
		if (!gesture || !box || box.width === 0 || box.height === 0) return;
		if (gesture.kind === "move") {
			// The frame travels over (1 - size) of the picture, so a pixel of drag is worth more
			// pan the bigger the frame is.
			const free = 1 - size;
			onFrameLive(size, {
				x: clamp01(gesture.pan.x + (e.clientX - gesture.x) / (box.width * free)),
				y: clamp01(gesture.pan.y + (e.clientY - gesture.y) / (box.height * free)),
			});
			return;
		}
		// The opposite corner stays put and the frame keeps the camera's shape: its size is
		// the larger of the two distances from that corner to the pointer.
		const { anchor, corner } = gesture;
		const px = (e.clientX - box.left) / box.width;
		const py = (e.clientY - box.top) / box.height;
		const next = Math.min(
			1,
			Math.max(MIN_CROP_SIZE, Math.abs(px - anchor.x), Math.abs(py - anchor.y)),
		);
		place(
			next,
			corner.endsWith("w") ? anchor.x - next : anchor.x,
			corner.startsWith("n") ? anchor.y - next : anchor.y,
		);
	};
	const endGesture = () => {
		if (!gestureRef.current) return;
		gestureRef.current = null;
		onCommit();
	};

	return (
		<div className={styles.framing}>
			<div ref={boxRef} className={styles.framingBox} style={{ aspectRatio: aspect }}>
				{shown && background?.mode === "blur" ? (
					// Oversized by the blur's reach, so its faded edge falls outside the box.
					<div
						aria-hidden="true"
						style={{
							position: "absolute",
							inset: -2 * blurPx,
							background: `center / cover no-repeat url(${shown.backdrop})`,
							filter: `blur(${blurPx}px)`,
						}}
					/>
				) : shown && background?.mode === "custom" ? (
					<div
						aria-hidden="true"
						style={{ position: "absolute", inset: 0, ...wallpaperStyle(background.wallpaper) }}
					/>
				) : null}
				{src ? (
					<video
						ref={videoRef}
						className={styles.framingVideo}
						src={src}
						style={{
							visibility: ready ? "visible" : "hidden",
							...(shown ? { maskImage: `url(${shown.mask})`, maskSize: "100% 100%" } : {}),
						}}
						muted
						playsInline
						preload="metadata"
						aria-hidden="true"
						onLoadedMetadata={(e) => {
							const video = e.currentTarget;
							if (video.videoWidth > 0 && video.videoHeight > 0) {
								setMetadata({ src, aspect: video.videoWidth / video.videoHeight });
							}
							// A frame from the take rather than its first one, which is often black.
							video.currentTime = Math.min(1, (video.duration || 0) / 2);
						}}
						onSeeked={() => setSeekedSrc(src)}
					/>
				) : null}
				<div
					className={styles.framingCrop}
					data-movable={movable}
					role="slider"
					aria-label={label}
					aria-orientation="horizontal"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={Math.round(pan.x * 100)}
					aria-valuetext={`${Math.round(pan.x * 100)}%, ${Math.round(pan.y * 100)}%`}
					aria-disabled={disabled}
					aria-keyshortcuts="+ -"
					tabIndex={disabled ? -1 : 0}
					style={{
						left: `${crop.x * 100}%`,
						top: `${crop.y * 100}%`,
						width: `${size * 100}%`,
						height: `${crop.height * 100}%`,
					}}
					onPointerDown={(e) => {
						if (!movable) return;
						e.currentTarget.setPointerCapture?.(e.pointerId);
						gestureRef.current = { kind: "move", x: e.clientX, y: e.clientY, pan };
					}}
					onPointerMove={onPointerMove}
					onPointerUp={endGesture}
					onPointerCancel={endGesture}
					onKeyDown={(e) => {
						if (disabled) return;
						if (e.key === "+" || e.key === "=" || e.key === "-") {
							e.preventDefault();
							e.nativeEvent.stopPropagation();
							zoomBy(e.key === "-" ? 1 / 1.1 : 1.1);
							onCommit();
							return;
						}
						if (!movable) return;
						const step = 0.05;
						const delta =
							e.key === "ArrowLeft"
								? { x: -step, y: 0 }
								: e.key === "ArrowRight"
									? { x: step, y: 0 }
									: e.key === "ArrowUp"
										? { x: 0, y: -step }
										: e.key === "ArrowDown"
											? { x: 0, y: step }
											: null;
						if (!delta) return;
						// The editor shell seeks on the arrows, from WINDOW: keep them here.
						e.preventDefault();
						e.nativeEvent.stopPropagation();
						onFrameLive(size, { x: clamp01(pan.x + delta.x), y: clamp01(pan.y + delta.y) });
						onCommit();
					}}
				>
					{disabled
						? null
						: FRAME_CORNERS.map((corner) => (
								<span
									key={corner}
									className={styles.framingHandle}
									data-corner={corner}
									aria-hidden="true"
									onPointerDown={(e) => {
										// Not a move: the frame's own handler would start one.
										e.stopPropagation();
										e.currentTarget.setPointerCapture?.(e.pointerId);
										gestureRef.current = {
											kind: "resize",
											corner,
											anchor: {
												x: corner.endsWith("w") ? crop.x + size : crop.x,
												y: corner.startsWith("n") ? crop.y + crop.height : crop.y,
											},
										};
									}}
									onPointerMove={onPointerMove}
									onPointerUp={endGesture}
									onPointerCancel={endGesture}
								/>
							))}
				</div>
				<span className={styles.framingZoom}>{Math.round(100 / size)}%</span>
			</div>
			<p className={styles.framingHint}>{hint}</p>
		</div>
	);
}
