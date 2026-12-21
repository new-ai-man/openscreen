import { Check, ChevronDown, Ratio, SlidersHorizontal, Video, VideoOff } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import {
	collectNativeFormats,
	formatFillAvailability,
	isAutoFormatAvailable,
	pickOutputDims,
} from "@/lib/ai-edition/document/outputFormat";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useEditorSettings } from "@/lib/ai-edition/store/useEditorSettings";
import { hasAnyClipWithCamera } from "@/lib/ai-edition/timeline/camera";
import { ASPECT_RATIO_PRESETS, type AspectRatio } from "@/utils/aspectRatioUtils";
import styles from "./PreviewHeader.module.css";

interface PreviewHeaderProps {
	/** The shell-owned drag handle. The header is the stable surface behind it. */
	dockGrip: ReactNode;
	/** Open the composition inspector (background, frame, shadow, padding…). */
	onOpenComposition: () => void;
}

/**
 * The preview panel's title strip, laid out like the AI chat strip: the drag grip
 * plus the controls used most while framing a take. It sits above the canvas
 * instead of floating over it, so a loading or bright frame never hides the grip.
 */
export function PreviewHeader({ dockGrip, onOpenComposition }: PreviewHeaderProps) {
	const te = useScopedT("editor");
	const tr = useScopedT("settings");
	const tl = useScopedT("timeline");
	const { settings, set, hasDocument } = useEditorSettings();
	const document = useProjectStore((s) => s.document);
	const setDocument = useProjectStore((s) => s.setDocument);
	const saveDocument = useProjectStore((s) => s.saveDocument);
	const [ratioOpen, setRatioOpen] = useState(false);

	const nativeFormats = useMemo(() => (document ? collectNativeFormats(document) : []), [document]);
	const autoDims = useMemo(() => (document ? pickOutputDims(document, "auto") : null), [document]);
	const autoAvailable = useMemo(
		() => (document ? isAutoFormatAvailable(document) : true),
		[document],
	);
	const autoState = !autoAvailable
		? tr("effects.formatAutoMixed")
		: autoDims
			? `${autoDims.width}×${autoDims.height}`
			: null;
	const fillAvailability = useMemo(
		() => (document ? formatFillAvailability(document) : "none"),
		[document],
	);
	const fillActive = settings.formatFollowCursor === true && fillAvailability === "available";
	// Picking a new fixed format fills by default, matching the composition pane.
	const fillDefault = settings.formatFollowCursor === null ? { formatFollowCursor: true } : {};

	const hasCamera = useMemo(
		() => (document ? hasAnyClipWithCamera(document.assets, document.timeline.clips) : false),
		[document],
	);
	const cameraOn = useMemo(
		() => Boolean(document?.assets.some((asset) => asset.cameraTrack?.visible)),
		[document],
	);

	const ratioLabel =
		settings.aspectRatio === "auto"
			? tr("effects.formatAuto")
			: settings.aspectRatio === "native"
				? tr("effects.formatOriginal")
				: settings.aspectRatio;

	const chooseFormat = (aspectRatio: AspectRatio) => {
		setRatioOpen(false);
		void set(aspectRatio === "auto" ? { aspectRatio } : { aspectRatio, ...fillDefault });
	};

	const chooseFill = (follow: boolean) => {
		setRatioOpen(false);
		void set({ formatFollowCursor: follow });
	};

	const toggleCamera = () => {
		if (!document || !hasCamera) return;
		const nextVisible = !cameraOn;
		const next = {
			...document,
			assets: document.assets.map((asset) =>
				asset.cameraTrack
					? { ...asset, cameraTrack: { ...asset.cameraTrack, visible: nextVisible } }
					: asset,
			),
		};
		// Optimistic like useEditorSettings().set: the preview flips at once, and the save records
		// the document we started from so Ctrl+Z puts the camera back.
		setDocument(next, { history: false });
		void saveDocument(next, { history: true, historyBase: document });
	};

	return (
		<header className={styles.previewHeader} data-preview-header>
			<div className={styles.lead}>
				{dockGrip}
				<span className={styles.title}>{te("preview.videoPreview")}</span>
			</div>

			<div className={styles.controls}>
				<Popover open={ratioOpen} onOpenChange={setRatioOpen}>
					<PopoverTrigger asChild>
						<button
							type="button"
							className={styles.controlBtn}
							aria-label={`${tr("crop.ratio")}: ${ratioLabel}`}
							aria-haspopup="dialog"
							aria-expanded={ratioOpen}
							disabled={!hasDocument}
						>
							<Ratio size={15} aria-hidden="true" />
							<span className={`${styles.controlLabel} ${styles.ratioText}`}>{ratioLabel}</span>
							<ChevronDown size={13} className={styles.chevron} aria-hidden="true" />
						</button>
					</PopoverTrigger>
					<PopoverContent align="start" sideOffset={6}>
						<div className={styles.menuHeading}>
							<span>{tr("crop.ratio")}</span>
							<span className={styles.menuHeadingValue}>
								{settings.aspectRatio === "auto" && autoState ? autoState : ratioLabel}
							</span>
						</div>

						{autoAvailable || settings.aspectRatio === "auto" ? (
							<button
								type="button"
								className={`${styles.optionRow} ${settings.aspectRatio === "auto" ? styles.optionActive : ""}`}
								aria-pressed={settings.aspectRatio === "auto"}
								disabled={!autoAvailable || !hasDocument}
								onClick={() => chooseFormat("auto")}
							>
								<span>{tr("effects.formatAuto")}</span>
								{autoState ? <span className={styles.optionHint}>{autoState}</span> : null}
								{settings.aspectRatio === "auto" ? (
									<Check size={14} className={styles.check} aria-hidden="true" />
								) : null}
							</button>
						) : null}

						<div className={styles.ratioGrid} role="group" aria-label={tr("crop.ratio")}>
							{ASPECT_RATIO_PRESETS.map((ratio) => {
								const active = settings.aspectRatio === ratio;
								return (
									<button
										type="button"
										key={ratio}
										className={`${styles.optionBtn} ${active ? styles.optionActive : ""}`}
										aria-pressed={active}
										disabled={!hasDocument}
										onClick={() => chooseFormat(ratio)}
									>
										<span>{ratio}</span>
										{active ? <Check size={12} aria-hidden="true" /> : null}
									</button>
								);
							})}
						</div>

						{nativeFormats.length > 0 ? (
							<>
								<div className={styles.sectionLabel}>{tr("effects.formatOriginal")}</div>
								<div className={styles.nativeGrid}>
									{nativeFormats.map((format) => {
										const active = settings.aspectRatio === format.token;
										return (
											<button
												type="button"
												key={format.token}
												className={`${styles.optionBtn} ${styles.nativeBtn} ${active ? styles.optionActive : ""}`}
												aria-pressed={active}
												disabled={!hasDocument}
												onClick={() => chooseFormat(format.token as AspectRatio)}
											>
												<span>
													{format.token} · {format.width}×{format.height}
												</span>
												{active ? <Check size={12} aria-hidden="true" /> : null}
											</button>
										);
									})}
								</div>
							</>
						) : null}

						{fillAvailability === "available" ? (
							<>
								<div className={styles.sectionLabel}>{tr("effects.formatFill")}</div>
								<div
									className={styles.segmented}
									role="group"
									aria-label={tr("effects.formatFill")}
								>
									<button
										type="button"
										className={`${styles.segmentBtn} ${!fillActive ? styles.optionActive : ""}`}
										aria-pressed={!fillActive}
										disabled={!hasDocument}
										onClick={() => chooseFill(false)}
									>
										{tr("effects.formatFillFit")}
									</button>
									<button
										type="button"
										className={`${styles.segmentBtn} ${fillActive ? styles.optionActive : ""}`}
										aria-pressed={fillActive}
										disabled={!hasDocument}
										onClick={() => chooseFill(true)}
									>
										{tr("effects.formatFillFollow")}
									</button>
								</div>
							</>
						) : null}
					</PopoverContent>
				</Popover>

				<Tooltip content={hasCamera ? tl("tracks.camera") : tl("layouts.noCamera")} side="bottom">
					<button
						type="button"
						role="switch"
						className={`${styles.cameraSwitch} ${cameraOn ? styles.cameraOn : ""}`}
						aria-label={tl("tracks.camera")}
						aria-checked={hasCamera ? cameraOn : false}
						aria-disabled={!hasCamera || undefined}
						onClick={toggleCamera}
					>
						{cameraOn ? (
							<Video size={15} aria-hidden="true" />
						) : (
							<VideoOff size={15} aria-hidden="true" />
						)}
						<span className={styles.controlLabel}>{tl("tracks.camera")}</span>
					</button>
				</Tooltip>

				<Tooltip content={tr("effects.moreSettings")} side="bottom">
					<button
						type="button"
						className={styles.controlBtn}
						aria-label={tr("effects.moreSettings")}
						onClick={onOpenComposition}
					>
						<SlidersHorizontal size={15} aria-hidden="true" />
						<span className={styles.controlLabel}>{tr("effects.moreSettings")}</span>
					</button>
				</Tooltip>
			</div>
		</header>
	);
}
