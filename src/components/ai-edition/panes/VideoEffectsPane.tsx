// Split out of RightPanes.tsx (third batch refactor).

import {
	AppWindow,
	Laptop,
	type LucideIcon,
	Monitor,
	Sliders,
	Smartphone,
	SquareDashed,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import {
	collectNativeFormats,
	formatFillAvailability,
	isAutoFormatAvailable,
	pickOutputDims,
} from "@/lib/ai-edition/document/outputFormat";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import {
	DEFAULT_WATERMARK,
	FRAME_THEMES,
	type FrameTheme,
	RECORDING_FRAMES,
	type RecordingFrame,
	type WatermarkStyle,
} from "@/lib/projectDefaults";
import { isNativeCompositorActive, setNativeParam } from "@/native";
import { ROUNDNESS_SLIDER_MAX_PX } from "@/native/paramUnits";
import { ASPECT_RATIO_PRESETS, type AspectRatio } from "@/utils/aspectRatioUtils";
import styles from "../NewEditorShell.module.css";
import { BackgroundSection } from "./BackgroundPane";
import { ChoiceRow, namedLevelRow, Pane, SHADOW_LEVELS, SliderCell, Toggle } from "./shared";

/**
 * The catalog key for a count, by CLDR plural category.
 *
 * `translate` interpolates and nothing else, so each form is its own key. Selecting by
 * category rather than by `count === 1` is what makes French say "0 clip" — and, more to the
 * point, what lets a locale carry more than two forms at all: Russian needs "клипа" for 2–4
 * and "клипов" for 5+, so mapping everything that is not `one` onto a single plural produced
 * "2 клипов", which is simply wrong rather than merely coarse.
 *
 * Falls back to `fitClipMany` for any category a locale has not authored, so adding a form is
 * a catalog change and never a code change. Arabic still needs its `two`, `few` and `many`
 * forms — it has six categories and I could not verify the grammar, so it is deliberately
 * left on the fallback rather than filled in with a guess.
 */
function pluralKey(locale: string, count: number): string {
	const category = new Intl.PluralRules(locale).select(count);
	return category === "one"
		? "effects.fitClipOne"
		: `effects.fitClip${category === "few" ? "Few" : "Many"}`;
}

// ─── Video Effects ─────────────────────────────────────────────────

const RECORDING_FRAME_LABEL_KEYS: Record<RecordingFrame, string> = {
	none: "effects.windowNone",
	window: "effects.frameWindow",
	laptop: "effects.frameLaptop",
	phone: "effects.framePhone",
	// "Screen" is what a user calls a desktop monitor; `monitor` is what the object is.
	monitor: "effects.frameScreen",
};

// "None" is dashed like the camera's "no background": the outline of something not drawn.
const RECORDING_FRAME_ICONS: Record<RecordingFrame, LucideIcon> = {
	none: SquareDashed,
	window: AppWindow,
	laptop: Laptop,
	phone: Smartphone,
	monitor: Monitor,
};

const FRAME_THEME_LABEL_KEYS: Record<FrameTheme, string> = {
	light: "effects.frameThemeLight",
	dark: "effects.frameThemeDark",
};

/**
 * One pane for everything that shapes the composition.
 *
 * Background and Effects used to be two facets, and four of Effects' five controls were
 * background controls in disguise: the blur blurs the background, the shadow falls ON the
 * background, and roundness and padding exist only to let it show through. So a user who
 * wanted no background at all opened "Background", found nothing but wallpapers, and filed
 * #84. The split had no seam to sit on — it just hid the answer in the tab that doesn't say
 * "background".
 *
 * Merged, the sections read as what they are: pick a background, decide how the recording
 * sits on it, then the one control that is about neither.
 */
export function VideoEffectsPane() {
	const ts = useScopedT("settings");
	const { settings, set, setLive, commit, hasDocument } = useEditorSettings();
	const document = useProjectStore((s) => s.document);

	// The footage's own shapes for the Original row, the one most clips are in first.
	const nativeFormats = useMemo(() => (document ? collectNativeFormats(document) : []), [document]);
	// What Auto resolves to right now, shown on its row: the one entry whose shape moves with
	// the project (padding, camera layout, crop) has to say where it currently stands.
	const autoDims = useMemo(() => (document ? pickOutputDims(document, "auto") : null), [document]);
	// Auto only frames a timeline of one composition. Mixed clips leave the choice to the user,
	// so the row is not offered at all; it only stays listed, dead and saying why, while it is
	// still the project's format, or the button would name an entry the menu does not have.
	const autoAvailable = useMemo(
		() => (document ? isAutoFormatAvailable(document) : true),
		[document],
	);
	// What Auto stands at, or why it cannot: shown beside the label while Auto is the format.
	const autoState = !autoAvailable
		? ts("effects.formatAutoMixed")
		: autoDims
			? `${autoDims.width}×${autoDims.height}`
			: null;
	const autoStateId = useId();
	const hasTiltedZoom = (document?.zoomRanges ?? []).some((z) => z.rotationPreset != null);
	const fillAvailability = useMemo(
		() => (document ? formatFillAvailability(document) : "none"),
		[document],
	);
	const fillActive = settings.formatFollowCursor === true && fillAvailability === "available";
	// Filling is the default for a format picked from now on; a project that already had one
	// keeps showing its recording whole until the user says otherwise.
	const fillDefault = settings.formatFollowCursor === null ? { formatFollowCursor: true } : {};
	// The padding a drag started from, held until its release: the Roundness row follows it and
	// not the live value. Added or dropped mid-drag, the row reflowed the pane under the pointer
	// dragging the slider: a clamped scroll on the way to 0, a scrollbar appearing on the way
	// out of it.
	const [scrubStartPadding, setScrubStartPadding] = useState<number | null>(null);
	const { locale } = useI18n();
	const clipCountLabel = (count: number) => ts(pluralKey(locale, count), { count });

	// Le rayon natif = rayon de base de la fixture (~24px @1920) × cette échelle. Diviser la
	// valeur px de l'UI par ce même rayon de base fait que le coin natif ≈ les px affichés
	// (au lieu de plafonner à ~24px comme avec /64).
	const NATIVE_SCREEN_BASE_RADIUS_PX = 24;
	// Sous un cadre, Roundness se lit en % de la course propre au cadre (cf. le slider).
	const framed = settings.frame !== "none";
	const roundnessScale = framed ? 100 / ROUNDNESS_SLIDER_MAX_PX : 1;
	// La synchro initiale de ces params vit dans NativeCompositorOverlay
	// (`pushAllNativeParams`) : l'inspecteur n'affiche qu'un panneau a la fois, donc
	// un effet de montage ici ne poussait rien tant que ce panneau precis n'avait pas
	// ete ouvert. Les handlers par controle ci-dessous poussent toujours leurs diffs.

	return (
		<Pane
			title={ts("effects.title")}
			icon={<Sliders size={16} />}
			// Two complete sentences, one per merged half, rather than a third string to
			// translate 13 times — both already exist in every locale and neither is a
			// fragment of the other, so joining them survives translation and RTL alike.
			helpText={`${ts("background.help")} ${ts("effects.help")}`}
		>
			<BackgroundSection />
			{/* #84, "how do I turn the background off", has no button of its own: Padding at 0
			    under Auto or an Original format frames the recording alone, and without a frame
			    the corners go square with it (see `roundnessFrac`). A "Fit" action did the same
			    in one click, but it rewrote four settings while naming none, and its menu
			    repeated the Original row. */}
			<div className={styles.sectionLabel}>{ts("effects.frame")}</div>
			{/* The output shape moved here from the timeline toolbar. It is the one setting the
			    other three depend on — padding, roundness and shadow only mean anything against
			    a known frame — and among Trim / Speed / Zoom / transport it read as a playback
			    control rather than as the shape of what gets exported. Its old placement was
			    incidental: it arrived inside 1f25410b, a commit about per-clip crop export and
			    a HUD redesign, and no decision record ever argued for it. */}
			<div className={`${styles.field} ${styles.fieldStack}`}>
				<span className={styles.fieldLabel}>
					{ts("effects.format")}
					{/* Auto is the one entry whose shape moves with the project (padding, camera
					    layout, crop), so while it is the format the label says where it stands. The
					    legacy `"native"` value presses no button: it only survives until the clip
					    dimensions are known, and until then there is no Original row either. */}
					{settings.aspectRatio === "auto" && autoState ? (
						<span id={autoStateId} className={styles.sectionLabelValue}>
							{autoState}
						</span>
					) : null}
				</span>
				<ChoiceRow<AspectRatio>
					label={ts("effects.format")}
					columns={4}
					options={[
						// Auto leads: it is the one entry that is a rule rather than a shape.
						...(autoAvailable || settings.aspectRatio === "auto"
							? [
									{
										value: "auto" as const,
										label: ts("effects.formatAuto"),
										disabled: !autoAvailable,
										title: autoState ? `${ts("effects.formatAuto")} · ${autoState}` : undefined,
									},
								]
							: []),
						...ASPECT_RATIO_PRESETS.map((ratio) => ({ value: ratio, label: ratio })),
					]}
					value={settings.aspectRatio}
					disabled={!hasDocument}
					describedBy={settings.aspectRatio === "auto" && !autoAvailable ? autoStateId : undefined}
					onChange={(aspectRatio) =>
						void set(aspectRatio === "auto" ? { aspectRatio } : { aspectRatio, ...fillDefault })
					}
				/>
				{/* The timeline's own shapes. Token first, then the pixel size: here a button names
				    an output FORMAT, so the ratio is the identity. */}
				{nativeFormats.length > 0 ? (
					<>
						<span className={styles.fieldLabel}>{ts("effects.formatOriginal")}</span>
						<ChoiceRow<AspectRatio>
							label={ts("effects.formatOriginal")}
							columns={Math.min(nativeFormats.length, 2)}
							options={nativeFormats.map((format) => {
								const label = `${format.token} · ${format.width}×${format.height}`;
								return {
									value: format.token,
									label,
									title:
										nativeFormats.length > 1
											? `${label} · ${clipCountLabel(format.clipCount)}`
											: undefined,
								};
							})}
							value={settings.aspectRatio}
							disabled={!hasDocument}
							onChange={(aspectRatio) => void set({ aspectRatio, ...fillDefault })}
						/>
					</>
				) : null}
			</div>
			{/* How a recording of another shape sits in a fixed format: whole, or filling it with a
			    window that follows the cursor. Only listed when the two shapes differ and the timeline
			    has a single rule it could follow. */}
			{fillAvailability === "available" ? (
				<div className={`${styles.field} ${styles.fieldStack}`}>
					<span className={styles.fieldLabel}>{ts("effects.formatFill")}</span>
					<ChoiceRow<"fit" | "follow">
						label={ts("effects.formatFill")}
						options={[
							{ value: "fit", label: ts("effects.formatFillFit") },
							{ value: "follow", label: ts("effects.formatFillFollow") },
						]}
						value={fillActive ? "follow" : "fit"}
						disabled={!hasDocument}
						onChange={(v) => void set({ formatFollowCursor: v === "follow" })}
					/>
				</div>
			) : null}
			{/* The frame drawn around the recording, and its theme. Rows of buttons like Format
			    above them, and for the same reason: each picks one project-wide look among a few.
			    With a frame on, Roundness rounds the footage within that frame's own range, the
			    body following concentric, and Shadow falls under the frame — both still move what
			    they name. */}
			<div className={`${styles.field} ${styles.fieldStack}`}>
				{/* The tiles only draw their frame, so the label names the current one. */}
				<span className={styles.fieldLabel}>
					{ts("effects.frameStyle")}
					<span className={styles.sectionLabelValue}>
						{ts(RECORDING_FRAME_LABEL_KEYS[settings.frame])}
					</span>
				</span>
				<ChoiceRow<RecordingFrame>
					label={ts("effects.frameStyle")}
					tiles
					options={RECORDING_FRAMES.map((frame) => {
						const Icon = RECORDING_FRAME_ICONS[frame];
						return {
							value: frame,
							label: ts(RECORDING_FRAME_LABEL_KEYS[frame]),
							icon: <Icon size={20} aria-hidden="true" />,
						};
					})}
					value={settings.frame}
					disabled={!hasDocument}
					onChange={(frame) => void set({ frame })}
				/>
			</div>
			{/* The theme rides WITH the frame: it only exists once there is a body to colour, so it
			    appears next to the frame it recolours rather than sitting there inert. */}
			{settings.frame !== "none" ? (
				<div className={`${styles.field} ${styles.fieldStack}`}>
					<span className={styles.fieldLabel}>{ts("effects.frameTheme")}</span>
					<ChoiceRow<FrameTheme>
						label={ts("effects.frameTheme")}
						options={FRAME_THEMES.map((frameTheme) => ({
							value: frameTheme,
							label: ts(FRAME_THEME_LABEL_KEYS[frameTheme]),
						}))}
						value={settings.frameTheme}
						disabled={!hasDocument}
						onChange={(frameTheme) => void set({ frameTheme })}
					/>
				</div>
			) : null}
			{namedLevelRow(
				ts("effects.shadow"),
				SHADOW_LEVELS.map((level) => ({ value: level.value, label: ts(level.labelKey) })),
				settings.shadowIntensity,
				!hasDocument,
				(shadowIntensity) => {
					void set({ shadowIntensity });
					if (isNativeCompositorActive()) setNativeParam("shadow", shadowIntensity);
				},
			)}
			<div className={styles.sliderGrid}>
				<SliderCell
					label={ts("effects.padding")}
					value={settings.padding}
					min={0}
					max={100}
					defaultValue={DEFAULT_EDITOR_SETTINGS.padding}
					suffix="%"
					disabled={!hasDocument}
					onChange={(v) => {
						setScrubStartPadding((start) => start ?? settings.padding);
						// Roundness is left as stored: at 0 the scene squares the corners, and the
						// value is back when the padding is (`buildSceneDescription`).
						setLive({ padding: v });
						if (isNativeCompositorActive()) {
							setNativeParam("padding", v / 100);
						}
					}}
					onCommit={() => {
						setScrubStartPadding(null);
						void commit();
					}}
				/>
				{/* At 0% padding the corners only go square without a frame (`roundnessFrac`): under
				    one, the frame meets the edges and the footage keeps the corners this sets. */}
				{(scrubStartPadding ?? settings.padding) > 0 || framed ? (
					<>
						{/* Under a frame the slider spans 0 → the most that frame wears well (the native
				    `frame_roundness_cap`), so its travel reads as a share of that range, not as
				    pixels it no longer draws. The stored value stays in pixels either way. */}
						<SliderCell
							label={ts("effects.roundness")}
							hint={framed ? ts("effects.roundnessFrameHelp") : undefined}
							value={settings.borderRadius * roundnessScale}
							min={0}
							max={ROUNDNESS_SLIDER_MAX_PX * roundnessScale}
							defaultValue={DEFAULT_EDITOR_SETTINGS.borderRadius * roundnessScale}
							step={framed ? 1 : 0.5}
							suffix={framed ? "%" : "px"}
							disabled={!hasDocument}
							onChange={(v) => {
								const px = v / roundnessScale;
								setLive({ borderRadius: px });
								if (isNativeCompositorActive()) {
									setNativeParam("roundness", px / NATIVE_SCREEN_BASE_RADIUS_PX);
								}
							}}
							onCommit={() => void commit()}
						/>
					</>
				) : null}
			</div>
			{/* Alone in its section, and correctly so: this blurs the RECORDING as it moves
			    (zooms, layout changes) — see `effects.motion_blur` driving the tap count in
			    frame_geometry.rs. It is the one control here that never touches the
			    background, so it does not belong under "Frame" either. */}
			<div className={styles.sectionLabel}>{ts("effects.motion")}</div>
			<div className={styles.sliderGrid}>
				<SliderCell
					label={ts("effects.motionBlur")}
					value={settings.motionBlurAmount * 100}
					min={0}
					max={100}
					defaultValue={DEFAULT_EDITOR_SETTINGS.motionBlurAmount * 100}
					suffix="%"
					disabled={!hasDocument}
					onChange={(v) => {
						setLive({ motionBlurAmount: v / 100 });
						if (isNativeCompositorActive()) {
							setNativeParam("motionBlur", v / 100);
						}
					}}
					onCommit={() => void commit()}
				/>
			</div>
			{/* Next to motion blur because it is the other blur of the RECORDING. It only ever
			    acts on a 3D-tilted zoom, so with none in the project it is not offered. */}
			{hasTiltedZoom ? (
				<div className={styles.paneRow}>
					<span className={styles.label}>{ts("effects.depthOfField")}</span>
					<Toggle
						checked={settings.depthOfField}
						ariaLabel={ts("effects.depthOfField")}
						tooltip={ts("effects.depthOfFieldTip")}
						disabled={!hasDocument}
						onChange={(v) => void set({ depthOfField: v })}
					/>
				</div>
			) : null}
			<div className={styles.sectionLabel}>{ts("effects.watermark")}</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("effects.watermark")}</span>
				<Toggle
					checked={settings.watermark.enabled}
					ariaLabel={ts("effects.watermark")}
					disabled={!hasDocument}
					onChange={(v) => void set({ watermark: { enabled: v } })}
				/>
			</div>
			{settings.watermark.enabled ? (
				<>
					<div className={styles.field}>
						<input
							type="text"
							value={settings.watermark.text}
							placeholder={ts("effects.watermarkText")}
							aria-label={ts("effects.watermarkText")}
							disabled={!hasDocument}
							onChange={(e) => setLive({ watermark: { text: e.target.value } })}
							onBlur={() => void commit()}
						/>
					</div>
					<div className={styles.field}>
						<select
							aria-label={ts("effects.watermarkStyle")}
							value={settings.watermark.style}
							disabled={!hasDocument}
							onChange={(e) => void set({ watermark: { style: e.target.value as WatermarkStyle } })}
						>
							<option value="classic">{ts("watermarkStyles.classic")}</option>
							<option value="subtle">{ts("watermarkStyles.subtle")}</option>
							<option value="badge">{ts("watermarkStyles.badge")}</option>
							<option value="accent">{ts("watermarkStyles.accent")}</option>
						</select>
					</div>
					<div className={styles.field}>
						<select
							aria-label={ts("effects.watermarkPosition")}
							value={settings.watermark.position}
							disabled={!hasDocument}
							onChange={(e) =>
								void set({
									watermark: {
										position: e.target.value as
											| "top-left"
											| "top-right"
											| "bottom-left"
											| "bottom-right",
									},
								})
							}
						>
							<option value="top-left">{ts("watermarkPositions.topLeft")}</option>
							<option value="top-right">{ts("watermarkPositions.topRight")}</option>
							<option value="bottom-left">{ts("watermarkPositions.bottomLeft")}</option>
							<option value="bottom-right">{ts("watermarkPositions.bottomRight")}</option>
						</select>
					</div>
					<div className={styles.sliderGrid}>
						<SliderCell
							label={ts("effects.watermarkOpacity")}
							value={Math.round(settings.watermark.opacity * 100)}
							min={0}
							max={100}
							defaultValue={Math.round(DEFAULT_WATERMARK.opacity * 100)}
							suffix="%"
							disabled={!hasDocument}
							onChange={(v) => setLive({ watermark: { opacity: v / 100 } })}
							onCommit={() => void commit()}
						/>
						<SliderCell
							label={ts("effects.watermarkScale")}
							value={Math.round(settings.watermark.scale * 100)}
							min={50}
							max={200}
							defaultValue={100}
							suffix="%"
							disabled={!hasDocument}
							onChange={(v) => setLive({ watermark: { scale: v / 100 } })}
							onCommit={() => void commit()}
						/>
					</div>
				</>
			) : null}
		</Pane>
	);
}
