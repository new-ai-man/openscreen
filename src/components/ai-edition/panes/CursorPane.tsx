// Split out of RightPanes.tsx (third batch refactor).

import { MousePointerClick } from "lucide-react";
import { useMemo } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/ai-edition/store/editorSettings";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import { getAssetPath } from "@/lib/assetPath";
import {
	CURSOR_KIND_IDS,
	CURSOR_KINDS,
	CURSOR_THEMES,
	type CursorKind,
	DEFAULT_CURSOR_SPRITES,
	DEFAULT_CURSOR_THEME_ID,
	resolveCursorSprites,
	themePickerPreviewAssets,
} from "@/lib/cursor/cursorThemes";
import { SETTING_BOUNDS } from "@/lib/projectDefaults";
import { isNativeCompositorActive, setNativeParam } from "@/native";
import { useClickSound } from "../../../hooks/useClickSound";
import styles from "../NewEditorShell.module.css";
import { useRecordedCursorTypes } from "../recordedCursorTypes";
import { CLICK_BOUNCE_LEVELS, namedLevelRow, Pane, SliderCell, Toggle } from "./shared";

// ─── Cursor ───────────────────────────────────────────────────────

function safeAssetUrl(relativePath: string): string {
	try {
		return getAssetPath(relativePath);
	} catch {
		return `/${relativePath.replace(/^\/+/, "")}`;
	}
}

export function CursorPane() {
	const ts = useScopedT("settings");
	const { settings, set, setLive, commit, hasDocument } = useEditorSettings();

	// Push cursor settings into the native compositor (initial + on view activation); the
	// handlers below push diffs live. Sizes are sent as direct scales (1 = fixture default).
	// Synchro initiale : cf. NativeCompositorOverlay (`pushAllNativeParams`).

	// Built-in "Default" plus each bundled theme, previewed by its main arrow only: the sprite the
	// compositor draws, centred on its art. The default's SVG drew its arrow in the lower-right
	// corner of an empty square, off the centre of its cell.
	const cursorThemeOptions = useMemo(
		() =>
			[null, ...CURSOR_THEMES].map((theme) => ({
				id: theme?.id ?? DEFAULT_CURSOR_THEME_ID,
				name: theme?.name ?? ts("cursor.themeDefault"),
				previewUrl: safeAssetUrl(
					themePickerPreviewAssets(theme).arrow || DEFAULT_CURSOR_SPRITES.arrow.assetPath,
				),
			})),
		[ts],
	);

	// What the preview draws for each state: the theme's art, the built-in art where it has none.
	const cursorSprites = useMemo(
		() => resolveCursorSprites(settings.cursorTheme),
		[settings.cursorTheme],
	);
	const recordedTypes = useRecordedCursorTypes();
	const clickSound = useClickSound();
	// Each kind the video shows, pictured by the first of its states it shows.
	const recordedKinds = CURSOR_KIND_IDS.flatMap((kind) => {
		const type = CURSOR_KINDS[kind].find((state) => recordedTypes?.has(state));
		return type ? [{ kind, type }] : [];
	});
	const cursorKindLabels: Record<CursorKind, string> = {
		pointer: ts("cursor.typePointer"),
		text: ts("cursor.typeText"),
		grab: ts("cursor.typeGrab"),
		resize: ts("cursor.typeResize"),
		busy: ts("cursor.typeBusy"),
		crosshair: ts("cursor.typeCrosshair"),
		"not-allowed": ts("cursor.typeNotAllowed"),
		help: ts("cursor.typeHelp"),
		"up-arrow": ts("cursor.typeUpArrow"),
	};

	return (
		<Pane
			title={ts("cursor.title")}
			icon={<MousePointerClick size={16} />}
			helpText={ts("cursor.help")}
		>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("cursor.show")}</span>
				<Toggle
					ariaLabel={ts("cursor.show")}
					checked={settings.cursorShow}
					disabled={!hasDocument}
					onChange={(v) => {
						void set({ cursor: { show: v } });
						if (isNativeCompositorActive()) {
							setNativeParam("cursorShow", v);
						}
					}}
				/>
			</div>
			<div className={styles.paneRow}>
				<span className={styles.label}>{ts("cursor.autoHide")}</span>
				<Toggle
					ariaLabel={ts("cursor.autoHide")}
					tooltip={ts("cursor.autoHideTip")}
					checked={settings.cursorAutoHide}
					disabled={!hasDocument || !settings.cursorShow}
					onChange={(v) => {
						void set({ cursorAutoHide: v });
						if (isNativeCompositorActive()) {
							setNativeParam("cursorAutoHide", v);
						}
					}}
				/>
			</div>
			{/* One option is not a choice: the picker shows once a pack ships beside the
			    default art (see CURSOR_THEMES). */}
			{cursorThemeOptions.length > 1 ? (
				<>
					<div className={styles.sectionLabel}>{ts("cursor.theme")}</div>
					<div className={styles.cursorGrid}>
						{cursorThemeOptions.map((option) => {
							const isActive = settings.cursorTheme === option.id;
							return (
								<Tooltip key={option.id} content={option.name}>
									<button
										type="button"
										className={`${styles.cursorCell} ${isActive ? styles.isActive : ""}`}
										aria-label={option.name}
										aria-pressed={isActive}
										disabled={!hasDocument}
										onClick={() => void set({ cursor: { theme: option.id } })}
									>
										<img
											src={option.previewUrl}
											alt=""
											className={styles.cursorSprite}
											draggable={false}
										/>
									</button>
								</Tooltip>
							);
						})}
					</div>
				</>
			) : null}
			{/* A hidden cursor has nothing to model or redraw, so these rows are not offered then. */}
			{settings.cursorShow ? (
				<>
					<div className={`${styles.paneRow} ${styles.paneRowTight}`}>
						<span className={styles.label}>{ts("cursor.model3d")}</span>
						<Toggle
							ariaLabel={ts("cursor.model3d")}
							tooltip={ts("cursor.model3dTip")}
							checked={settings.cursor.model3d}
							disabled={!hasDocument}
							onChange={(v) => {
								void set({ cursor: { model3d: v } });
								if (isNativeCompositorActive()) {
									setNativeParam("cursorModel3d", v);
								}
							}}
						/>
					</div>
					{recordedKinds.length > 0 ? (
						<>
							<div className={styles.sectionLabel}>{ts("cursor.types")}</div>
							{/* The cursors the video shows, each drawn as recorded (lit) or as the arrow
							    (dimmed). The arrow's own cell is not a control: it is what the others
							    become. Space and Enter toggle the focused cell and stop there: the
							    editor's shortcuts on `window` would also play the video. */}
							<div
								role="group"
								aria-label={ts("cursor.types")}
								className={styles.cursorGrid}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") e.nativeEvent.stopPropagation();
								}}
							>
								<span
									role="img"
									aria-label={ts("cursor.typeArrow")}
									title={ts("cursor.typeArrow")}
									className={`${styles.cursorCell} ${styles.isActive} ${styles.cursorCellFixed}`}
								>
									<img
										src={safeAssetUrl(cursorSprites.arrow.assetPath)}
										alt=""
										className={styles.cursorSprite}
										draggable={false}
									/>
								</span>
								{recordedKinds.map(({ kind, type }) => {
									const shown = !settings.cursor.asArrow.includes(kind);
									const label = cursorKindLabels[kind];
									return (
										<Tooltip
											key={kind}
											content={shown ? label : ts("cursor.typeAsArrow", { type: label })}
										>
											<button
												type="button"
												className={`${styles.cursorCell} ${shown ? styles.isActive : styles.cursorCellOff}`}
												aria-label={label}
												aria-pressed={shown}
												disabled={!hasDocument}
												onClick={() =>
													void set({
														cursor: {
															asArrow: CURSOR_KIND_IDS.filter((k) =>
																k === kind ? shown : settings.cursor.asArrow.includes(k),
															),
														},
													})
												}
											>
												<img
													src={safeAssetUrl(cursorSprites[type].assetPath)}
													alt=""
													className={styles.cursorSprite}
													draggable={false}
												/>
											</button>
										</Tooltip>
									);
								})}
							</div>
						</>
					) : null}
				</>
			) : null}
			<div className={styles.sliderGrid}>
				{/* A slider, not named steps: "a bit bigger" is a size between two of them.
				    `SETTING_BOUNDS` keeps both ends sane. */}
				<SliderCell
					label={ts("cursor.size")}
					value={settings.cursor.size}
					min={SETTING_BOUNDS.cursorSize[0]}
					max={SETTING_BOUNDS.cursorSize[1]}
					step={0.05}
					defaultValue={DEFAULT_EDITOR_SETTINGS.cursor.size}
					disabled={!hasDocument}
					onChange={(v) => {
						setLive({ cursor: { size: v } });
						if (isNativeCompositorActive()) setNativeParam("cursorSize", v);
					}}
					onCommit={() => void commit()}
				/>
				<SliderCell
					label={ts("cursor.smoothing")}
					value={settings.cursor.smoothing * 100}
					min={0}
					max={100}
					defaultValue={DEFAULT_EDITOR_SETTINGS.cursor.smoothing * 100}
					suffix="%"
					disabled={!hasDocument}
					onChange={(v) => {
						setLive({ cursor: { smoothing: v / 100 } });
						if (isNativeCompositorActive()) {
							setNativeParam("cursorSmoothing", v / 100);
						}
					}}
					onCommit={() => void commit()}
				/>
				<SliderCell
					label={ts("cursor.motionBlur")}
					value={settings.cursor.motionBlur * 100}
					min={0}
					max={100}
					defaultValue={DEFAULT_EDITOR_SETTINGS.cursor.motionBlur * 100}
					suffix="%"
					disabled={!hasDocument}
					onChange={(v) => {
						setLive({ cursor: { motionBlur: v / 100 } });
						if (isNativeCompositorActive()) {
							setNativeParam("cursorMotionBlur", v / 100);
						}
					}}
					onCommit={() => void commit()}
				/>
			</div>
			{namedLevelRow(
				ts("cursor.clickBounce"),
				CLICK_BOUNCE_LEVELS.map((level) => ({ value: level.value, label: ts(level.labelKey) })),
				settings.cursor.clickBounce,
				!hasDocument,
				(clickBounce) => {
					void set({ cursor: { clickBounce } });
					if (isNativeCompositorActive()) setNativeParam("cursorClickBounce", clickBounce);
				},
			)}
			{/* What the screen does on the click the bounce animates, so right under it. A hidden
			    cursor has nothing to click with, so the row is not offered then. */}
			{settings.cursorShow ? (
				<div className={styles.paneRow}>
					<span className={styles.label}>{ts("cursor.clickImpact")}</span>
					<Toggle
						ariaLabel={ts("cursor.clickImpact")}
						tooltip={ts("cursor.clickImpactTip")}
						checked={settings.cursor.clickImpact}
						disabled={!hasDocument}
						onChange={(v) => void set({ cursor: { clickImpact: v } })}
					/>
				</div>
			) : null}
			{/* The same clicks, heard. Offered only once the take is known to contain some. It is a
			    setting rather than a track on the timeline: the hits are placed by the same
			    projection the click zoom uses, so they follow every edit instead of going stale. */}
			{settings.cursorShow && clickSound.hasClicks ? (
				<>
					<div className={styles.paneRow}>
						<span className={styles.label}>{ts("cursor.clickSound")}</span>
						<Toggle
							ariaLabel={ts("cursor.clickSound")}
							tooltip={ts("cursor.clickSoundTip")}
							checked={settings.cursor.clickSound}
							disabled={!hasDocument}
							onChange={(v) => {
								void set({ cursor: { clickSound: v } });
								// Read the cues and stage the samples on the way in, so the first
								// export asked for after this is not a race with a background read.
								if (v) void clickSound.prepare();
							}}
						/>
					</div>
					{/* How loud. Offered only once there is a sound to turn down, and bounded by the
					    same table the mixer reads, so the slider cannot ask for a level the export
					    would flatten. */}
					{settings.cursor.clickSound ? (
						<div className={styles.sliderGrid}>
							<SliderCell
								label={ts("cursor.clickSoundVolume")}
								value={settings.cursor.clickSoundGainDb}
								min={SETTING_BOUNDS.cursorClickSoundGainDb[0]}
								max={SETTING_BOUNDS.cursorClickSoundGainDb[1]}
								step={0.5}
								decimals={1}
								suffix=" dB"
								defaultValue={DEFAULT_EDITOR_SETTINGS.cursor.clickSoundGainDb}
								disabled={!hasDocument}
								onChange={(clickSoundGainDb) => setLive({ cursor: { clickSoundGainDb } })}
								onCommit={() => void commit()}
							/>
						</div>
					) : null}
				</>
			) : null}
		</Pane>
	);
}
