import { Copy, Pencil, Scissors, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BLUR_DEFAULTS } from "@/components/ai-edition/v4/inspector/controls";
import {
	DEFAULT_FIGURE_DATA,
	DEFAULT_MAGNIFIER_DATA,
	DEFAULT_SPOTLIGHT_DATA,
	ZOOM_DEPTH_SCALES,
} from "@/components/video-editor/types";
import { useScopedT } from "@/contexts/I18nContext";
import {
	redactionAmounts,
	redactionStrengthPercent,
} from "@/lib/ai-edition/annotations/privacyEffects";
import { replaceCaptionCueText } from "@/lib/ai-edition/captions/cueText";
import { defaultLayoutPreset, layoutRuns } from "@/lib/ai-edition/document/layout";
import type { AxcutAnnotationRegion, AxcutClip } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useCaptions } from "@/lib/ai-edition/store/useCaptions";
import type { useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import { LAYOUT_BASE_ID } from "./LayoutLane";
import quickStyles from "./TimelineQuickMenu.module.css";

export type QuickRegionKind =
	| "zoom"
	| "speed"
	| "trim"
	| "annotation"
	| "cameraFullscreen"
	| "shaderEffect";

export type QuickMenuTarget =
	| { kind: "clip"; id: string; canSplit: boolean }
	| { kind: "layout"; id: string }
	| { kind: "audio"; id: string }
	| { kind: "caption"; id: string }
	| { kind: "region"; regionKind: QuickRegionKind; id: string };

const TEXT_SIZE_PRESETS: number[] = [24, 32, 48, 72];

const LAYOUT_PRESETS = [
	"picture-in-picture",
	"dual-frame",
	"vertical-stack",
	"camera-only",
	"no-webcam",
] as const;

const ZOOM_DEPTH_PRESETS = [2, 3, 4, 5] as const;
const SPEED_PRESETS = [0.5, 1, 1.5, 2, 4] as const;
const CAPTION_SIZE_PRESETS = [36, 48, 64, 80] as const;
const CAPTION_BG_PRESETS = [0.35, 0.55, 0.75, 0.9] as const;
const FIGURE_STROKE_PRESETS = [2, 4, 8, 12] as const;
const SPOTLIGHT_PERCENT_PRESETS = [40, 65, 85] as const;
const MAGNIFIER_PRESETS = [1.5, 2.2, 3, 4] as const;
const REDACTION_PERCENT_PRESETS = [25, 50, 75, 100] as const;
const AUDIO_GAIN_PRESETS = [-12, -6, 0, 6] as const;

function Chips<T extends string | number>({
	label,
	options,
	value,
	format,
	onPick,
	columns,
}: {
	label: string;
	options: readonly T[];
	value: T | null;
	format: (value: T) => string;
	onPick: (value: T) => void;
	columns?: boolean;
}) {
	return (
		<div className={quickStyles.section}>
			<div className={quickStyles.sectionLabel}>{label}</div>
			<div className={columns ? quickStyles.chipGrid : quickStyles.chipRow}>
				{options.map((option) => (
					<button
						key={String(option)}
						type="button"
						className={quickStyles.chip}
						aria-pressed={value === option}
						onClick={() => onPick(option)}
					>
						{format(option)}
					</button>
				))}
			</div>
		</div>
	);
}

function annotationTitle(
	region: AxcutAnnotationRegion | undefined,
	labels: {
		annotation: string;
		blur: string;
		spotlight: string;
		magnifier: string;
		image: string;
		text: string;
	},
): string {
	if (!region) return labels.annotation;
	switch (region.type) {
		case "blur":
			return labels.blur;
		case "spotlight":
			return labels.spotlight;
		case "magnifier":
			return labels.magnifier;
		case "image":
			return labels.image;
		case "text":
			return region.content?.trim() || region.textContent?.trim() || labels.text;
		default:
			return labels.annotation;
	}
}

function QuickTextEditor({
	label,
	placeholder,
	initialValue,
	commitOnEnter = false,
	onLiveChange,
	onCommit,
}: {
	label: string;
	placeholder?: string;
	initialValue: string;
	commitOnEnter?: boolean;
	onLiveChange?: (value: string) => void;
	onCommit: (value: string) => void;
}) {
	const [value, setValue] = useState(initialValue);
	const valueRef = useRef(initialValue);
	const dirtyRef = useRef(false);
	const liveRef = useRef(onLiveChange);
	const commitRef = useRef(onCommit);
	liveRef.current = onLiveChange;
	commitRef.current = onCommit;

	const flush = () => {
		if (!dirtyRef.current) return;
		dirtyRef.current = false;
		commitRef.current(valueRef.current);
	};
	const flushRef = useRef(flush);
	flushRef.current = flush;
	useEffect(() => () => flushRef.current(), []);

	return (
		<div className={quickStyles.section}>
			<label className={quickStyles.sectionLabel}>
				{label}
				<textarea
					data-menu-autofocus=""
					className={quickStyles.textInput}
					value={value}
					rows={2}
					placeholder={placeholder}
					onChange={(event) => {
						const next = event.target.value;
						valueRef.current = next;
						dirtyRef.current = true;
						setValue(next);
						liveRef.current?.(next);
					}}
					onBlur={flush}
					onKeyDown={(event) => {
						if (event.key !== "Enter") return;
						const submit = commitOnEnter ? !event.shiftKey : event.metaKey || event.ctrlKey;
						if (!submit) return;
						event.preventDefault();
						flush();
						event.currentTarget.blur();
					}}
				/>
			</label>
		</div>
	);
}

export function TimelineQuickMenu({
	x,
	y,
	target,
	tl,
	basePreset,
	onClose,
	onEditClip,
	onOpenInspector,
	onSelectCaption,
}: {
	x: number;
	y: number;
	target: QuickMenuTarget;
	tl: ReturnType<typeof useTimeline>;
	basePreset: "picture-in-picture" | "dual-frame" | "vertical-stack" | "camera-only" | "no-webcam";
	onClose: () => void;
	onEditClip: (clip: AxcutClip) => void;
	onOpenInspector?: () => void;
	onSelectCaption?: (id: string | null) => void;
}) {
	const t = useScopedT("timeline");
	const ts = useScopedT("settings");
	const tc = useScopedT("common");
	const captions = useCaptions();
	const saveDocument = useProjectStore((s) => s.saveDocument);
	const [liveGain, setLiveGain] = useState<number | null>(null);

	const commitCaptionText = async (cueId: string, raw: string) => {
		const cue = captions.cues.find((item) => item.id === cueId);
		if (!cue) return;
		const next = raw.replace(/\r\n/g, "\n").trim();
		if (!next || next === cue.text.trim()) return;
		const doc = useProjectStore.getState().document;
		if (!doc) return;
		try {
			const updated = replaceCaptionCueText(doc, captions.settings, captions.cues, cueId, next);
			if (updated !== doc) {
				await saveDocument(updated, { history: true, historyBase: doc });
			}
		} catch (error) {
			console.error("Failed to update caption text", error);
		}
	};

	const focusTarget = () => {
		switch (target.kind) {
			case "clip":
				tl.selectClip(target.id);
				break;
			case "layout":
				tl.selectRegion("layout", target.id);
				break;
			case "audio":
				tl.selectAudioTrack(target.id);
				break;
			case "caption":
				onSelectCaption?.(target.id);
				break;
			case "region":
				tl.selectRegion(target.regionKind, target.id);
				break;
		}
	};
	const openMoreSettings = () => {
		focusTarget();
		onOpenInspector?.();
	};

	let title = "";
	let items: ContextMenuItem[] = [];
	let content: React.ReactNode = null;

	if (target.kind === "clip") {
		const clip = tl.clips.find((item) => item.id === target.id);
		if (!clip) return null;
		const asset = tl.assets.find((item) => item.id === clip.assetId);
		title = asset?.label || t("tracks.video");
		items = [
			{
				label: t("menu.splitAtPlayhead"),
				icon: <Scissors size={14} />,
				disabled: !target.canSplit,
				onSelect: () => {
					void tl.splitClipAtPlayhead(clip.id).then((ok) => {
						if (!ok) {
							// Sonner toast is not imported in this module; the menu still closes and
							// the split helper already guards invalid playhead positions. Keep the
							// menu quiet here rather than pull a notification dependency into it.
						}
					});
				},
			},
			{
				label: t("menu.duplicateClip"),
				icon: <Copy size={14} />,
				onSelect: () => void tl.duplicateClip(clip.id),
			},
			{
				label: t("toolbar.editInOutPoints"),
				icon: <Pencil size={14} />,
				onSelect: () => onEditClip(clip),
			},
			{ type: "separator" },
			{
				label: t("toolbar.deleteClip"),
				icon: <Trash2 size={14} />,
				danger: true,
				onSelect: () => void tl.removeClip(clip.id),
			},
		];
	} else if (target.kind === "layout") {
		const doc = useProjectStore.getState().document;
		const fallback = doc ? defaultLayoutPreset(doc) : basePreset;
		const runs = tl.layoutSegments;
		const run = runs.find((item) => item.ids.includes(target.id));
		const current = run?.member.preset ?? (target.id === LAYOUT_BASE_ID ? fallback : basePreset);
		title = t("layouts.title");
		if (run) {
			items = [
				{
					label: t("layouts.removeChange"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("layout", run.ids[0]),
				},
			];
		}
		content = (
			<Chips
				label={t("layouts.title")}
				options={LAYOUT_PRESETS}
				value={current}
				format={(preset) => t(`layouts.${preset}`)}
				columns
				onPick={(preset) => {
					const focusAt = run ? run.start + 0.001 : 0;
					const apply = run
						? tl.setLayoutPreset(run.ids[0], preset)
						: tl.addLayoutChange(preset, 0);
					void apply.then(() => {
						const nextDoc = useProjectStore.getState().document;
						if (!nextDoc) return;
						const nextRuns = layoutRuns(nextDoc);
						const next = nextRuns.find((r) => focusAt >= r.start && focusAt < r.end) ?? nextRuns[0];
						if (next) {
							tl.selectRegion("layout", next.ids[0]);
							onOpenInspector?.();
						}
					});
				}}
			/>
		);
	} else if (target.kind === "audio") {
		const track = tl.audioTracks.find((item) => item.id === target.id);
		if (!track) return null;
		const asset = tl.assets.find((item) => item.id === track.assetId);
		title = track.label || asset?.label || ts("audioTrack.defaultLabel");
		const gain = liveGain ?? track.gainDb;
		items = [
			{
				label: ts("audioTrack.remove"),
				icon: <Trash2 size={14} />,
				danger: true,
				onSelect: () => {
					setLiveGain(null);
					void tl.removeAudioTrack(track.id);
				},
			},
		];
		content = (
			<>
				<div className={quickStyles.section}>
					<div className={quickStyles.sectionLabel}>{ts("audio.outputGain")}</div>
					<div className={quickStyles.sliderRow}>
						<input
							type="range"
							className={quickStyles.slider}
							min={-60}
							max={12}
							step={1}
							value={gain}
							aria-label={ts("audio.outputGain")}
							onChange={(event) => setLiveGain(Number(event.target.value))}
							onPointerUp={() => {
								if (liveGain === null) return;
								void tl.setAudioTrackGain(track.id, liveGain);
								setLiveGain(null);
							}}
							onKeyUp={() => {
								if (liveGain === null) return;
								void tl.setAudioTrackGain(track.id, liveGain);
								setLiveGain(null);
							}}
							onBlur={() => {
								if (liveGain === null) return;
								void tl.setAudioTrackGain(track.id, liveGain);
								setLiveGain(null);
							}}
						/>
						<span className={quickStyles.value}>
							{gain === -60 ? "−∞" : `${gain > 0 ? "+" : ""}${gain} dB`}
						</span>
					</div>
				</div>
				<Chips
					label={ts("audioTrack.mute")}
					options={AUDIO_GAIN_PRESETS}
					value={AUDIO_GAIN_PRESETS.find((value) => value === track.gainDb) ?? null}
					format={(value) => `${value > 0 ? "+" : ""}${value} dB`}
					onPick={(value) => {
						setLiveGain(null);
						void tl.setAudioTrackGain(track.id, value);
					}}
				/>
				<div className={quickStyles.section}>
					<button
						type="button"
						className={quickStyles.wideChip}
						aria-pressed={track.muted}
						onClick={() => void tl.updateAudioTrack(track.id, { muted: !track.muted })}
					>
						{ts("audioTrack.mute")}
					</button>
				</div>
			</>
		);
	} else if (target.kind === "caption") {
		const cue = captions.cues.find((item) => item.id === target.id);
		if (!cue) return null;
		title = t("tracks.caption");
		const settings = captions.settings;
		content = (
			<>
				<QuickTextEditor
					key={`caption:${cue.id}`}
					label={ts("captions.text")}
					initialValue={cue.text}
					commitOnEnter
					onCommit={(value) => void commitCaptionText(cue.id, value)}
				/>
				<Chips
					label={ts("captions.fontSize")}
					options={CAPTION_SIZE_PRESETS}
					value={CAPTION_SIZE_PRESETS.find((value) => value === settings.fontSize) ?? null}
					format={(value) => String(value)}
					onPick={(value) => void captions.set({ fontSize: value })}
				/>
				<Chips
					label={ts("captions.backgroundOpacity")}
					options={CAPTION_BG_PRESETS}
					value={
						CAPTION_BG_PRESETS.find(
							(value) => Math.abs(value - settings.backgroundOpacity) < 0.02,
						) ?? null
					}
					format={(value) => `${Math.round(value * 100)}%`}
					onPick={(value) => void captions.set({ backgroundOpacity: value })}
				/>
				<div className={quickStyles.section}>
					<div className={quickStyles.sectionLabel}>{ts("captions.background")}</div>
					<button
						type="button"
						className={quickStyles.wideChip}
						aria-pressed={settings.backgroundEnabled}
						onClick={() => void captions.set({ backgroundEnabled: !settings.backgroundEnabled })}
					>
						{ts("captions.showBackground")}
					</button>
				</div>
			</>
		);
	} else {
		const { regionKind, id } = target;
		if (regionKind === "zoom") {
			const region = tl.zoomRegions.find((item) => item.id === id);
			if (!region) return null;
			title = t("labels.zoom");
			items = [
				{
					label: tc("actions.delete"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("zoom", id),
				},
			];
			content = (
				<Chips
					label={t("labels.zoom")}
					options={ZOOM_DEPTH_PRESETS}
					value={ZOOM_DEPTH_PRESETS.find((depth) => depth === region.depth) ?? null}
					format={(depth) => `${ZOOM_DEPTH_SCALES[depth]}×`}
					onPick={(depth) => void tl.updateZoomDepth(id, depth)}
				/>
			);
		} else if (regionKind === "speed") {
			const region = tl.speedRegions.find((item) => item.id === id);
			if (!region) return null;
			title = t("labels.speed");
			items = [
				{
					label: ts("speed.deleteRegion"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("speed", id),
				},
			];
			content = (
				<Chips
					label={ts("speed.playbackSpeed")}
					options={SPEED_PRESETS}
					value={SPEED_PRESETS.find((value) => Math.abs(value - region.speed) < 0.001) ?? null}
					format={(value) => `${value}×`}
					onPick={(value) => void tl.updateSpeedValue(id, value)}
				/>
			);
		} else if (regionKind === "trim") {
			title = t("labels.trim");
			items = [
				{
					label: tc("actions.delete"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("trim", id),
				},
			];
		} else if (regionKind === "cameraFullscreen") {
			title = t("labels.cameraFullscreen");
			items = [
				{
					label: tc("actions.delete"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("cameraFullscreen", id),
				},
			];
		} else if (regionKind === "shaderEffect") {
			title = t("tracks.effect");
			items = [
				{
					label: tc("actions.delete"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("shaderEffect", id),
				},
			];
		} else {
			const region = tl.annotationRegions.find((item) => item.id === id);
			if (!region) return null;
			title = annotationTitle(region, {
				annotation: t("labels.annotationItem"),
				blur: t("toolbar.blurLabel"),
				spotlight: t("toolbar.spotlightLabel"),
				magnifier: t("toolbar.magnifierLabel"),
				image: t("labels.imageItem"),
				text: t("toolbar.newAnnotation"),
			});
			const preview = region.type === "blur" ? { ...BLUR_DEFAULTS, ...region.blurData } : null;
			items = [
				{
					label: ts("annotation.deleteAnnotation"),
					icon: <Trash2 size={14} />,
					danger: true,
					onSelect: () => void tl.removeRegion("annotation", id),
				},
			];
			if (region.type === "text") {
				const current = region.style?.fontSize ?? 32;
				content = (
					<>
						<QuickTextEditor
							key={`annotation:${id}`}
							label={ts("annotation.textContent")}
							placeholder={ts("annotation.textPlaceholder")}
							initialValue={region.content ?? region.textContent ?? ""}
							onLiveChange={(value) => tl.updateAnnotationLive(id, { content: value })}
							onCommit={() => void tl.commitAnnotationChange()}
						/>
						<Chips
							label={ts("annotation.size")}
							options={TEXT_SIZE_PRESETS}
							value={TEXT_SIZE_PRESETS.find((value) => value === current) ?? null}
							format={(value) => String(value)}
							onPick={(value) => {
								tl.updateAnnotationLive(id, {
									style: { ...region.style, fontSize: value },
								});
								void tl.commitAnnotationChange();
							}}
						/>
					</>
				);
			} else if (region.type === "figure") {
				const current = region.figureData?.strokeWidth ?? 4;
				content = (
					<Chips
						label={ts("annotation.strokeWidth", { width: current })}
						options={FIGURE_STROKE_PRESETS}
						value={FIGURE_STROKE_PRESETS.find((value) => value === current) ?? null}
						format={(value) => `${value}px`}
						onPick={(value) => {
							tl.updateAnnotationLive(id, {
								figureData: {
									...DEFAULT_FIGURE_DATA,
									...region.figureData,
									strokeWidth: value,
								},
							});
							void tl.commitAnnotationChange();
						}}
					/>
				);
			} else if (region.type === "blur" && preview) {
				const current = redactionStrengthPercent(preview);
				content = (
					<Chips
						label={ts("annotation.blurIntensity")}
						options={REDACTION_PERCENT_PRESETS}
						value={REDACTION_PERCENT_PRESETS.find((value) => value === current) ?? null}
						format={(value) => `${value}%`}
						onPick={(value) => {
							tl.updateAnnotationLive(id, {
								blurData: { ...preview, ...redactionAmounts(value) },
							});
							void tl.commitAnnotationChange();
						}}
					/>
				);
			} else if (region.type === "spotlight") {
				const spotlight = { ...DEFAULT_SPOTLIGHT_DATA, ...region.spotlightData };
				const current = Math.round(spotlight.intensity * 100);
				content = (
					<Chips
						label={ts("annotation.spotlightIntensity")}
						options={SPOTLIGHT_PERCENT_PRESETS}
						value={SPOTLIGHT_PERCENT_PRESETS.find((value) => value === current) ?? null}
						format={(value) => `${value}%`}
						onPick={(value) => {
							tl.updateAnnotationLive(id, {
								spotlightData: { ...spotlight, intensity: value / 100 },
							});
							void tl.commitAnnotationChange();
						}}
					/>
				);
			} else if (region.type === "magnifier") {
				const magnifier = { ...DEFAULT_MAGNIFIER_DATA, ...region.magnifierData };
				content = (
					<Chips
						label={ts("annotation.magnifierZoom")}
						options={MAGNIFIER_PRESETS}
						value={
							MAGNIFIER_PRESETS.find((value) => Math.abs(value - magnifier.zoom) < 0.01) ?? null
						}
						format={(value) => `${value}×`}
						onPick={(value) => {
							tl.updateAnnotationLive(id, {
								magnifierData: { ...magnifier, zoom: value },
							});
							void tl.commitAnnotationChange();
						}}
					/>
				);
			}
		}
	}

	const footer = (
		<button
			type="button"
			role="menuitem"
			className={quickStyles.moreButton}
			onClick={() => {
				openMoreSettings();
				onClose();
			}}
		>
			<SlidersHorizontal size={14} />
			<span>{ts("effects.moreSettings")}</span>
		</button>
	);

	return (
		<ContextMenu
			x={x}
			y={y}
			items={items}
			onClose={onClose}
			title={<span className={quickStyles.title}>{title}</span>}
			footer={footer}
			testId={
				target.kind === "clip"
					? "timeline-clip-menu"
					: `timeline-${target.kind === "region" ? target.regionKind : target.kind}-quick-menu`
			}
			className={quickStyles.menu}
		>
			{content}
		</ContextMenu>
	);
}
