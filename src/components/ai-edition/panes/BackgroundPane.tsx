// Split out of RightPanes.tsx (third batch refactor).

import { ImagePlus } from "lucide-react";
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Tooltip } from "@/components/ui/tooltip";
import { WALLPAPER_MOTIONS, type WallpaperMotion } from "@/components/video-editor/types";
import { useScopedT } from "@/contexts/I18nContext";
import { DEFAULT_EDITOR_SETTINGS } from "@/lib/ai-edition/store/editorSettings";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import { gradientSeedColor, oneColorGradient } from "@/lib/gradientBuilder";
import {
	classifyWallpaper,
	resolveImageWallpaperUrl,
	WALLPAPER_PATHS,
	WALLPAPER_THUMB_PATHS,
} from "@/lib/wallpaper";
import { isNativeCompositorActive, setNativeParam } from "@/native";
import { wallpaperAcceptsMotion } from "@/native/sceneDescription";
import { ColorField } from "../ColorField";
import styles from "../NewEditorShell.module.css";
import { ChoiceRow, SliderCell } from "./shared";

// ─── Background (section of the Effects pane) ──────────────────────

// keep the gradient palette small and curated — every block renders
// in the picker and gets serialized to legacyEditor on save.
// Spans the same hues as COLOR_PALETTE below rather than leaning on the
// brand mint for half the grid — a wall of green reads as "we only
// have one color" rather than "pick a gradient."
const GRAD_PRESETS: readonly string[] = [
	"linear-gradient(135deg, #eaebed, #bcc0c6)",
	"linear-gradient(135deg, #3b82f6, #8b5cf6)",
	"linear-gradient(135deg, #8b5cf6, #ec4899)",
	"linear-gradient(135deg, #f97316, #ec4899)",
	"linear-gradient(135deg, #f59e0b, #f97316)",
	"linear-gradient(135deg, #10b981, #3b82f6)",
	"linear-gradient(135deg, #22c55e, #10b981)",
	"linear-gradient(135deg, #6b7280, #16171d)",
	"linear-gradient(135deg, #ec4899, #ef4444)",
	"linear-gradient(135deg, #3b82f6, #22c55e)",
	"linear-gradient(135deg, #8b5cf6, #3b82f6)",
	"linear-gradient(135deg, #f59e0b, #ef4444)",
	"linear-gradient(135deg, #16171d, #1e293b)",
	"linear-gradient(135deg, #34d399, #3b82f6)",
	"linear-gradient(135deg, #ef4444, #8b5cf6)",
	"linear-gradient(135deg, #bcc0c6, #eaebed)",
];

const COLOR_PALETTE: readonly string[] = [
	"#16171d",
	"#6b7280",
	"#bcc0c6",
	"#eaebed",
	"#ffffff",
	"#10b981",
	"#0ea371",
	"#34d399",
	"#f59e0b",
	"#ef4444",
	"#3b82f6",
	"#8b5cf6",
	"#ec4899",
	"#f97316",
	"#22c55e",
	"#1e293b",
];

// One source for the file dialog's filter AND the post-pick validation. They were separate
// before — the accept string was an inline copy of a constant living in a module whose
// extension fallback never got wired up, so the dialog offered files the handler then
// dropped on the floor.
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png"];
// `image/jpg` is not the registered type but real systems emit it, so accept it too.
const IMAGE_MIME_TYPES = ["image/jpeg", "image/jpg", "image/png"];
const IMAGE_ACCEPT = [...IMAGE_EXTENSIONS, ...IMAGE_MIME_TYPES].join(",");

/**
 * Whether a picked file is a background image we can use.
 *
 * A blank `type` falls back to the extension: the browser reports no MIME type for some
 * files and some locales on Windows, and a bare `file.type.startsWith("image/")` then
 * rejected perfectly good PNGs — silently, since the handler just returned. That is the
 * case "Allow PNG custom background uploads" fixed once already (its test named a real
 * one: `生成画像1.png`, arriving with no MIME type at all).
 *
 * An explicit non-image type is still a rejection. Only a blank one earns the fallback,
 * so `notes.txt` renamed to `notes.png` does not sneak through on its extension.
 */
export function isSupportedBackgroundImage(type: string, fileName: string): boolean {
	const mime = type.trim().toLowerCase();
	if (mime) {
		return IMAGE_MIME_TYPES.includes(mime);
	}
	const name = fileName.trim().toLowerCase();
	return IMAGE_EXTENSIONS.some((extension) => name.endsWith(extension));
}

/**
 * The "upload custom wallpaper" concern: a hidden `<input type=file>` plus the reader
 * that turns the pick into a `data:` URL.
 *
 * A hook rather than part of `WallpaperPicker` because WHERE the input may be mounted is
 * the caller's problem. `BackgroundSection` renders the picker inside a Popover, and
 * opening the OS file dialog takes focus, which closes the Popover — an input mounted
 * inside it would unmount mid-pick and drop the file. That caller mounts `input` outside
 * the Popover; inline callers mount it next to the picker.
 */
export function useWallpaperFileInput(onPicked: (dataUrl: string) => void): {
	pick: () => void;
	input: ReactNode;
} {
	const ts = useScopedT("settings");
	const ref = useRef<HTMLInputElement | null>(null);

	const handleFileSelected = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		if (!isSupportedBackgroundImage(file.type, file.name)) {
			toast.error(ts("background.unsupportedImage"));
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const dataUrl = typeof reader.result === "string" ? reader.result : "";
			if (!dataUrl) {
				toast.error(ts("background.imageReadFailed"));
				return;
			}
			onPicked(dataUrl);
		};
		reader.onerror = () => toast.error(ts("background.imageReadFailed"));
		reader.readAsDataURL(file);
	};

	return {
		pick: () => ref.current?.click(),
		input: (
			<input
				ref={ref}
				type="file"
				accept={IMAGE_ACCEPT}
				style={{ display: "none" }}
				onChange={handleFileSelected}
			/>
		),
	};
}

const WALLPAPER_MOTION_LABEL_KEYS: Record<WallpaperMotion, string> = {
	none: "background.motionNone",
	drift: "background.motionDrift",
	aurora: "background.motionAurora",
	waves: "background.motionWaves",
};

// Wallpaper picker — image / solid color / gradient tabs.
//
// Wallpapers round-trip through the legacyEditor envelope exactly as they did
// in the v2 editor: gradient strings stay as-is, colors as `#hex`, and image
// paths are restricted to `/wallpapers/...` or the user's own data: URLs from
// the upload custom flow.
export function BackgroundSection() {
	const ts = useScopedT("settings");
	const { settings, set, setLive, commit, hasDocument } = useEditorSettings();
	const { pick: handlePickFile, input: fileInput } = useWallpaperFileInput((dataUrl) =>
		set({ wallpaper: dataUrl }),
	);

	return (
		<>
			<div className={styles.sectionLabel}>{ts("background.title")}</div>
			{/* Inline, the way Screen Studio sets it: the choice sits on the pane at a glance
			    instead of behind a trigger. Small swatches, eight to a row, are what keep it
			    from pushing the rest of the pane below the fold. */}
			<WallpaperPicker
				value={settings.wallpaper}
				hasDocument={hasDocument}
				onChange={(url) => void set({ wallpaper: url })}
				onLiveChange={(url) => setLive({ wallpaper: url })}
				onCommit={commit}
				onPickFile={handlePickFile}
			/>
			{fileInput}
			{/* Only a gradient or an image can move, so the row comes with one instead of sitting
			    greyed out under a solid colour. The stored choice is kept and comes back with the
			    next wallpaper that moves. */}
			{wallpaperAcceptsMotion(settings.wallpaper) ? (
				<div className={`${styles.field} ${styles.fieldStack}`}>
					<span className={styles.fieldLabel}>{ts("background.motion")}</span>
					<ChoiceRow<WallpaperMotion>
						label={ts("background.motion")}
						options={WALLPAPER_MOTIONS.map((motion) => ({
							value: motion,
							label: ts(WALLPAPER_MOTION_LABEL_KEYS[motion]),
						}))}
						value={settings.wallpaperMotion}
						disabled={!hasDocument}
						onChange={(motion) => void set({ wallpaperMotion: motion })}
					/>
				</div>
			) : null}
			{/* Reads in the order it acts: pick a background, then blur it. Lived under
			    "Effects" while that was a separate facet, which is how a control named
			    "Blur BG" ended up in the tab that doesn't say background. */}
			<div className={styles.sliderGrid}>
				<SliderCell
					label={ts("effects.blurBg")}
					value={settings.backgroundBlur * 100}
					min={0}
					max={100}
					defaultValue={DEFAULT_EDITOR_SETTINGS.backgroundBlur * 100}
					suffix="%"
					disabled={!hasDocument}
					onChange={(v) => {
						setLive({ backgroundBlur: v / 100 });
						if (isNativeCompositorActive()) {
							setNativeParam("backgroundBlur", v / 100);
						}
					}}
					onCommit={() => void commit()}
				/>
			</div>
		</>
	);
}

// keep the user's last data: URL after they switch tabs so the Image
// tab can keep showing it without immediately pushing it back through `set`.
function useMemoCustomWallpapers(current: string): string[] {
	const [cached, setCached] = useState<string[]>([]);
	const lastValue = useRef(current);
	useEffect(() => {
		if (current.startsWith("data:")) {
			setCached((prev) => {
				if (prev[0] === current) return prev;
				return [current, ...prev.filter((u) => u !== current)].slice(0, 6);
			});
		}
		lastValue.current = current;
	}, [current]);
	return cached;
}

/** The seed the one-colour gradient starts from when the wallpaper is not one of its own. */
const GRADIENT_SEED_FALLBACK = "#3b82f6";
const FULL_HEX = /^#[0-9a-f]{6}$/i;

/**
 * The free choice, folded behind the curated set: a "Custom" row under the swatches whose
 * picker holds the wheel, the hex value and the shared presets, like every other colour in
 * the inspector. Reachable in one click, never the first thing offered.
 */
function CustomBackgroundRow({
	label,
	value,
	swatch,
	hasDocument,
	onChange,
	onCommit,
}: {
	label: string;
	value: string;
	swatch?: string;
	hasDocument: boolean;
	onChange: (hex: string) => void;
	onCommit: () => void;
}) {
	const ts = useScopedT("settings");
	return (
		<div className={styles.paneRow}>
			<span className={styles.label}>{ts("background.custom")}</span>
			<ColorField
				label={label}
				value={value}
				swatch={swatch}
				disabled={!hasDocument}
				// Only a complete #rrggbb goes out. ColorField also emits "#abc" while the hex is
				// being typed; forwarding it wrote a value that came back normalised and replaced
				// the draft under the user's fingers.
				onChange={(hex) => {
					if (FULL_HEX.test(hex)) onChange(hex.toLowerCase());
				}}
				onCommit={onCommit}
			/>
		</div>
	);
}

function BackgroundColorTab({
	value,
	hasDocument,
	isSelected,
	onPick,
	onLive,
	onCommit,
	updateNative = true,
}: {
	value: string;
	hasDocument: boolean;
	isSelected: (v: string) => boolean;
	onPick: (next: string) => void;
	onLive: (next: string) => void;
	onCommit: () => void;
	updateNative?: boolean;
}) {
	const ts = useScopedT("settings");
	const pushNative = (color: string) => {
		if (updateNative && isNativeCompositorActive()) {
			setNativeParam("backgroundColor", color);
		}
	};
	const current = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
	return (
		<>
			<div className={styles.bgGrid} style={{ margin: "0 var(--sp-4) 12px" }}>
				{COLOR_PALETTE.map((c) => (
					<button
						type="button"
						key={c}
						className={`${styles.bgThumb} ${isSelected(c) ? styles.isActive : ""}`}
						style={{ background: c }}
						aria-label={ts("background.colorLabel", { color: c })}
						disabled={!hasDocument}
						onClick={() => {
							onPick(c);
							pushNative(c);
						}}
					/>
				))}
			</div>
			<CustomBackgroundRow
				label={ts("background.customColor")}
				value={current}
				hasDocument={hasDocument}
				onChange={onLive}
				onCommit={() => {
					onCommit();
					if (value.startsWith("#")) pushNative(value);
				}}
			/>
		</>
	);
}

export interface WallpaperPickerProps {
	value: string;
	hasDocument: boolean;
	onChange: (val: string) => void;
	onLiveChange?: (val: string) => void;
	onCommit?: () => void;
	updateNativeBackground?: boolean;
	/** Opens the OS file dialog. The hidden `<input>` it clicks belongs to the caller
	 *  (see `useWallpaperFileInput`): where it may be mounted depends on the caller. */
	onPickFile: () => void;
}

export function WallpaperPicker({
	value,
	hasDocument,
	onChange,
	onLiveChange,
	onCommit,
	updateNativeBackground = true,
	onPickFile,
}: WallpaperPickerProps) {
	const ts = useScopedT("settings");
	// Opens on the tab of what is in use, and follows it when the wallpaper changes kind: the
	// pane can mount before the project's wallpaper arrives, and a seed taken once read the
	// default image, so a reopened project with a solid colour showed Image. Browsing a tab
	// changes no wallpaper, so it is never undone.
	const kind = classifyWallpaper(value).kind;
	const [tab, setTab] = useState<"image" | "color" | "gradient">(kind);
	const [shownKind, setShownKind] = useState(kind);
	if (kind !== shownKind) {
		setShownKind(kind);
		setTab(kind);
	}
	// A drag in the colour wheel previews live; the write happens when the picker closes.
	const live = onLiveChange ?? onChange;
	const commit = () => void onCommit?.();
	const customUrls = useMemoCustomWallpapers(value);
	// The colour the user picked, kept as picked: the gradient's first stop is that colour held
	// inside 35–85% lightness, so reading it back would move a dark pick under the user. It only
	// stands while the wallpaper is still the gradient it made; a preset or undo replaces it.
	const [picked, setPicked] = useState<string | null>(null);
	const seed =
		picked && oneColorGradient(picked) === value
			? picked
			: (gradientSeedColor(value) ?? GRADIENT_SEED_FALLBACK);

	const isSelected = (candidate: string) => value === candidate;
	const tabs = [
		{ id: "image", label: ts("background.image") },
		{ id: "gradient", label: ts("background.gradient") },
		{ id: "color", label: ts("background.color") },
	] as const;

	return (
		<>
			{/* role="tab" + aria-selected are what make the tablist mean anything: without
			    them a screen reader announces three plain buttons and never says which one
			    is current. Browsing a tab changes nothing; a swatch does. */}
			<div className={styles.paneTabs} role="tablist">
				{tabs.map(({ id, label }) => (
					<button
						key={id}
						type="button"
						role="tab"
						aria-selected={tab === id}
						className={tab === id ? styles.isActive : ""}
						onClick={() => setTab(id)}
					>
						{label}
					</button>
				))}
			</div>
			{tab === "image" ? (
				<div className={styles.bgGrid}>
					{/* First, so it is found without scrolling past the bundled set. */}
					<Tooltip content={ts("background.uploadCustom")}>
						<button
							type="button"
							className={`${styles.bgThumb} ${styles.bgAdd}`}
							aria-label={ts("background.uploadCustom")}
							disabled={!hasDocument}
							onClick={onPickFile}
						>
							<ImagePlus size={15} />
						</button>
					</Tooltip>
					{customUrls.map((url) => (
						<button
							type="button"
							key={`custom-${url.slice(-32)}`}
							className={`${styles.bgThumb} ${isSelected(url) ? styles.isActive : ""}`}
							style={{ background: `center/cover no-repeat url(${url})` }}
							aria-label={ts("background.customWallpaper")}
							disabled={!hasDocument}
							onClick={() => onChange(url)}
						/>
					))}
					{WALLPAPER_PATHS.map((path, i) => {
						const previewUrl = resolveImageWallpaperUrl(WALLPAPER_THUMB_PATHS[i]);
						return (
							<button
								type="button"
								key={path}
								className={`${styles.bgThumb} ${isSelected(path) ? styles.isActive : ""}`}
								style={{ background: `center/cover no-repeat url(${previewUrl})` }}
								aria-label={ts("background.imageLabel", { index: i + 1 })}
								disabled={!hasDocument}
								onClick={() => onChange(path)}
							/>
						);
					})}
				</div>
			) : tab === "color" ? (
				<BackgroundColorTab
					value={value}
					hasDocument={hasDocument}
					isSelected={isSelected}
					onPick={(color) => onChange(color)}
					onLive={live}
					onCommit={commit}
					updateNative={updateNativeBackground}
				/>
			) : (
				<>
					<div className={styles.bgGrid}>
						{GRAD_PRESETS.map((bg, i) => (
							<button
								type="button"
								key={bg}
								className={`${styles.bgThumb} ${isSelected(bg) ? styles.isActive : ""}`}
								style={{ background: bg }}
								aria-label={ts("background.gradientLabel", { index: i + 1 })}
								disabled={!hasDocument}
								onClick={() => onChange(bg)}
							/>
						))}
					</div>
					<CustomBackgroundRow
						label={ts("background.customGradient")}
						value={seed}
						swatch={oneColorGradient(seed)}
						hasDocument={hasDocument}
						onChange={(hex) => {
							setPicked(hex);
							live(oneColorGradient(hex));
						}}
						onCommit={commit}
					/>
				</>
			)}
		</>
	);
}

// No `TrimTarget`. A cut used to name the thing it belonged to — an asset and a clip —
// which is how a cut authored from the voiceover lane came to be anchored on an audio
// FRAGMENT, where it removed precisely nothing while the word turned red (issue #560).
// A cut names a stretch of the RAW ruler; which clips carry it is worked out at the write
// site, from the clips actually under it.

// ─── Transcript ────────────────────────────────────────────────────
// Aggregated transcript view: one contentEditable region per clip on the
// timeline, in timeline order. Each word is rendered as a `<span
// data-word-id>` inside the editable div. Words inside any `trimRange`
// anchored to the clip are styled red+strikethrough and show a bin icon
// on hover (removing the skip restores them). User actions:
//
//   - Click on a word    → seek (timeline.playhead)
//   - Backspace / Delete → convert selection (or caret-adjacent word)
//                          into a new trimRange (the document's
//                          `timeline.trimRanges[]`, NOT the transcript
//                          text). The deleted word stays in the DOM as
//                          red text — nothing destructive.
//
// `data-word-id` carries the CLIP-SCOPED `ClipWord.id`, never the bare `word.id`. A
// transcript belongs to an asset, so two clips over the same media project the same
// words twice, and silence tokens are numbered from 1 per clip — a bare word id names
// a moment in the media, not a thing on screen. Everything that points at a rendered
// word (React key, cue highlight, caret anchor, the DOM helpers at the bottom of this
// file) goes through `ClipWord.id`. Those helpers treat it as an opaque string, so they
// needed no change beyond the ids they are handed.
//
// Mirrors axcut's apps/web/src/components/CurrentTranscriptView.tsx.
/**
 * Which lane's speech the transcript is read from (issue #560).
 *
 * Shown only when there is a voiceover to switch TO. A one-sided switch is worse
 * than no switch: it asks a question about a lane the project does not have, and
 * every project that never imports audio would carry it forever.
 *
 * A control, not a filter. Everything downstream — word edits, trims, the agent's
 * grounding, captions — consumes the aggregate, so this changes what the whole tab
 * IS rather than hiding part of it.
 */
