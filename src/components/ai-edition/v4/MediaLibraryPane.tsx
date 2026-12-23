import {
	AudioLines,
	Check,
	Copy,
	Eye,
	Film,
	FolderOpen,
	Image as ImageIcon,
	Maximize2,
	Pause,
	Play,
	Plus,
	Search,
	Trash2,
	Volume2,
	VolumeX,
	X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { useScopedT } from "@/contexts/I18nContext";
import { PRESET_SOUNDS, PRESET_WALLPAPERS } from "@/lib/ai-edition/presetMedia";
import type { AxcutAsset } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { isStillAsset } from "@/lib/ai-edition/timeline/clip-parts";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
import { getAssetPath } from "@/lib/assetPath";
import { formatBytes } from "@/utils/formatBytes";
import { Pane } from "../panes/shared";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu";
import styles from "./MediaLibraryPane.module.css";
import { writeMediaDragData } from "./mediaDrag";

const EMPTY_ASSETS: AxcutAsset[] = [];
const EMPTY_AUDIO_TRACKS: Array<{ assetId: string }> = [];
const IMAGE_FILE_PATTERN = /\.(png|jpe?g|webp|gif|bmp|avif)(?:[?#].*)?$/i;
const AUDIO_BARS = Array.from({ length: 28 }, (_, index) => index);

type MediaCategory = "video" | "audio" | "image";
type MediaPreviewKind = MediaCategory;

type PreviewSelection = { source: "asset" | "preset"; id: string };

type PreviewMedia = {
	label: string;
	kind: MediaPreviewKind;
	src: string;
	meta?: string;
	durationSec?: number;
};

type MediaMenuState =
	| { kind: "asset"; x: number; y: number; targetId: string; ids: string[] }
	| { kind: "preset"; x: number; y: number; presetId: string };

const MEDIA_CATEGORIES: readonly MediaCategory[] = ["video", "audio", "image"];

function assetCategory(asset: Pick<AxcutAsset, "kind" | "originalPath">): MediaCategory {
	if (asset.kind === "audio") return "audio";
	return isStillAsset(asset) ? "image" : "video";
}

function basename(filePath: string): string {
	return filePath.split(/[\\/]/).pop() ?? filePath;
}

function assetLabel(asset: Pick<AxcutAsset, "label" | "originalPath">): string {
	return asset.label || basename(asset.originalPath);
}

function thumbUrl(relativePath: string): string | null {
	try {
		return getAssetPath(relativePath);
	} catch {
		return null;
	}
}

function MediaPreviewDialog({
	preview,
	addLabel,
	closeLabel,
	addDisabled,
	onAdd,
	onClose,
}: {
	preview: PreviewMedia;
	addLabel: string;
	closeLabel: string;
	addDisabled: boolean;
	onAdd: () => void;
	onClose: () => void;
}) {
	const ts = useScopedT("settings");
	const te = useScopedT("editor");
	const titleId = useId();
	const closeRef = useRef<HTMLButtonElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
	const hasPlayback = preview.kind !== "image";
	const [playing, setPlaying] = useState(false);
	const [currentTime, setCurrentTime] = useState(0);
	const [duration, setDuration] = useState(0);
	const [volume, setVolume] = useState(1);
	const [muted, setMuted] = useState(false);
	const [failed, setFailed] = useState(false);

	const effectiveDuration =
		Number.isFinite(duration) && duration > 0 ? duration : (preview.durationSec ?? 0);

	useEffect(() => {
		closeRef.current?.focus();
	}, []);

	useEffect(() => {
		setPlaying(false);
		setCurrentTime(0);
		setDuration(0);
		setVolume(1);
		setMuted(false);
		setFailed(false);
	}, [preview.src]);

	useEffect(() => {
		const media = mediaRef.current;
		if (!media) return;
		media.volume = volume;
		media.muted = muted;
	}, [muted, volume]);

	const togglePlay = useCallback(() => {
		const media = mediaRef.current;
		if (!media) return;
		if (media.paused || media.ended) {
			setPlaying(true);
			const playback = media.play();
			if (playback && typeof playback.catch === "function") {
				playback.catch(() => {
					setPlaying(false);
					setFailed(true);
				});
			}
		} else {
			media.pause();
			setPlaying(false);
		}
	}, []);

	const seekTo = useCallback((value: number) => {
		const media = mediaRef.current;
		if (!media) return;
		const next = Number.isFinite(value) ? Math.max(0, value) : 0;
		media.currentTime = next;
		setCurrentTime(next);
	}, []);

	const seekBy = useCallback(
		(delta: number) => {
			const media = mediaRef.current;
			if (!media) return;
			const limit =
				Number.isFinite(media.duration) && media.duration > 0
					? media.duration
					: (preview.durationSec ?? 0);
			const next = Math.max(0, media.currentTime + delta);
			seekTo(limit > 0 ? Math.min(next, limit) : next);
		},
		[preview.durationSec, seekTo],
	);

	const toggleMute = useCallback(() => {
		setMuted((value) => !value);
	}, []);

	const applyVolume = useCallback((value: number) => {
		const next = Math.max(0, Math.min(1, value));
		setVolume(next);
		setMuted(next === 0);
	}, []);

	const requestFullscreen = useCallback(() => {
		const target = preview.kind === "video" ? mediaRef.current : stageRef.current;
		if (!target || !("requestFullscreen" in target)) return;
		void target.requestFullscreen().catch(() => undefined);
	}, [preview.kind]);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				onClose();
				return;
			}
			if (!hasPlayback) return;
			const target = event.target as HTMLElement | null;
			const tag = target?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") {
				return;
			}
			if (event.code === "Space") {
				event.preventDefault();
				togglePlay();
			} else if (event.key === "ArrowLeft") {
				event.preventDefault();
				seekBy(-5);
			} else if (event.key === "ArrowRight") {
				event.preventDefault();
				seekBy(5);
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [hasPlayback, onClose, seekBy, togglePlay]);

	const mediaEvents = {
		onLoadedMetadata: (event: React.SyntheticEvent<HTMLMediaElement>) => {
			const value = event.currentTarget.duration;
			if (Number.isFinite(value) && value > 0) setDuration(value);
		},
		onDurationChange: (event: React.SyntheticEvent<HTMLMediaElement>) => {
			const value = event.currentTarget.duration;
			if (Number.isFinite(value) && value > 0) setDuration(value);
		},
		onTimeUpdate: (event: React.SyntheticEvent<HTMLMediaElement>) => {
			setCurrentTime(event.currentTarget.currentTime);
		},
		onPlay: () => setPlaying(true),
		onPause: () => setPlaying(false),
		onEnded: () => setPlaying(false),
		onError: () => {
			setFailed(true);
			setPlaying(false);
		},
	};

	if (typeof document === "undefined") return null;

	const playLabel = playing ? te("transport.pause") : te("transport.play");

	return createPortal(
		<div
			className={styles.previewOverlay}
			data-testid="media-preview-overlay"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div
				className={styles.previewDialog}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				data-testid="media-preview-dialog"
			>
				<div className={styles.previewHead}>
					<span id={titleId} className={styles.previewTitle}>
						{preview.label}
					</span>
					<button
						ref={closeRef}
						type="button"
						className={styles.previewClose}
						aria-label={closeLabel}
						onClick={onClose}
					>
						<X size={15} />
					</button>
				</div>
				<div ref={stageRef} className={styles.previewStage} data-kind={preview.kind}>
					{preview.kind === "audio" ? (
						<div className={styles.audioPreview}>
							<audio
								ref={(node) => {
									mediaRef.current = node;
								}}
								src={preview.src}
								preload="metadata"
								{...mediaEvents}
							/>
							<div className={styles.audioVisual} data-playing={playing || undefined}>
								{AUDIO_BARS.map((bar) => (
									<span
										key={`bar-${bar}`}
										className={styles.audioBar}
										style={{
											height: `${24 + ((bar * 17) % 42)}%`,
											animationDelay: `${(bar % 7) * -0.12}s`,
										}}
									/>
								))}
							</div>
							<button
								type="button"
								className={styles.audioBigPlay}
								aria-label={playLabel}
								onClick={togglePlay}
							>
								{playing ? (
									<Pause size={24} fill="currentColor" />
								) : (
									<Play size={24} fill="currentColor" />
								)}
							</button>
						</div>
					) : preview.kind === "image" ? (
						<img className={styles.previewImage} src={preview.src} alt={preview.label} />
					) : (
						<>
							<video
								ref={(node) => {
									mediaRef.current = node;
								}}
								className={styles.previewVideo}
								playsInline
								preload="metadata"
								src={preview.src}
								onClick={togglePlay}
								onDoubleClick={requestFullscreen}
								{...mediaEvents}
							/>
							{!playing && !failed ? (
								<button
									type="button"
									className={styles.videoBigPlay}
									aria-label={te("transport.play")}
									onClick={togglePlay}
								>
									<Play size={26} fill="currentColor" />
								</button>
							) : null}
						</>
					)}
					{failed ? (
						<div className={styles.previewError}>{ts("mediaLibrary.previewUnsupported")}</div>
					) : null}
				</div>
				{hasPlayback ? (
					<div className={styles.playerBar}>
						<button
							type="button"
							className={styles.playerBtn}
							aria-label={playLabel}
							onClick={togglePlay}
						>
							{playing ? (
								<Pause size={15} fill="currentColor" />
							) : (
								<Play size={15} fill="currentColor" />
							)}
						</button>
						<span className={styles.playerTime}>
							{formatSeconds(currentTime)} / {formatSeconds(effectiveDuration)}
						</span>
						<input
							type="range"
							className={styles.playerSeek}
							min={0}
							max={effectiveDuration || 0}
							step={0.01}
							value={effectiveDuration > 0 ? Math.min(currentTime, effectiveDuration) : 0}
							disabled={effectiveDuration <= 0}
							aria-label={ts("mediaLibrary.previewSeek")}
							onChange={(event) => seekTo(Number(event.target.value))}
						/>
						<button
							type="button"
							className={styles.playerBtn}
							aria-label={muted ? ts("mediaLibrary.previewUnmute") : ts("mediaLibrary.previewMute")}
							onClick={toggleMute}
						>
							{muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
						</button>
						<input
							type="range"
							className={styles.playerVolume}
							min={0}
							max={1}
							step={0.01}
							value={muted ? 0 : volume}
							aria-label={ts("mediaLibrary.previewVolume")}
							onChange={(event) => applyVolume(Number(event.target.value))}
						/>
						{preview.kind === "video" ? (
							<button
								type="button"
								className={styles.playerBtn}
								aria-label={ts("mediaLibrary.previewFullscreen")}
								onClick={requestFullscreen}
							>
								<Maximize2 size={15} />
							</button>
						) : null}
					</div>
				) : null}
				<div className={styles.previewFoot}>
					<span className={styles.previewMeta}>{preview.meta}</span>
					<button
						type="button"
						className={styles.previewAdd}
						disabled={addDisabled}
						onClick={onAdd}
					>
						<Plus size={14} />
						{addLabel}
					</button>
				</div>
			</div>
		</div>,
		document.body,
	);
}

function RemoveAssetsDialog({
	title,
	description,
	confirmLabel,
	cancelLabel,
	onConfirm,
	onCancel,
}: {
	title: string;
	description: string;
	confirmLabel: string;
	cancelLabel: string;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	const titleId = useId();
	const cancelRef = useRef<HTMLButtonElement>(null);

	useEffect(() => {
		cancelRef.current?.focus();
	}, []);

	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onCancel();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [onCancel]);

	if (typeof document === "undefined") return null;

	return createPortal(
		<div
			className={styles.previewOverlay}
			data-testid="media-remove-overlay"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onCancel();
			}}
		>
			<div
				className={styles.removeDialog}
				role="alertdialog"
				aria-modal="true"
				aria-labelledby={titleId}
			>
				<h3 id={titleId} className={styles.removeTitle}>
					{title}
				</h3>
				<p className={styles.removeDescription}>{description}</p>
				<div className={styles.removeActions}>
					<button ref={cancelRef} type="button" className={styles.removeCancel} onClick={onCancel}>
						{cancelLabel}
					</button>
					<button type="button" className={styles.removeConfirm} onClick={onConfirm}>
						{confirmLabel}
					</button>
				</div>
			</div>
		</div>,
		document.body,
	);
}

export function MediaLibraryPane({
	onAddToTimeline,
}: {
	onAddToTimeline: (assetId: string) => Promise<void>;
}) {
	const ts = useScopedT("settings");
	const te = useScopedT("editor");
	const tc = useScopedT("common");
	const projectId = useProjectStore((s) => s.projectId);
	const assets = useProjectStore((s) => s.document?.assets ?? EMPTY_ASSETS);
	const audioTracks = useProjectStore((s) => s.document?.audioTracks ?? EMPTY_AUDIO_TRACKS);
	const addAsset = useProjectStore((s) => s.addAsset);
	const addAudioAsset = useProjectStore((s) => s.addAudioAsset);
	const removeAsset = useProjectStore((s) => s.removeAsset);
	const [busy, setBusy] = useState(false);
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<"import" | "presets">("import");
	const [category, setCategory] = useState<MediaCategory>("video");
	const [previewSelection, setPreviewSelection] = useState<PreviewSelection | null>(null);
	const [playingAudio, setPlayingAudio] = useState<string | null>(null);
	const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(() => new Set());
	const [menu, setMenu] = useState<MediaMenuState | null>(null);
	const [removeTargets, setRemoveTargets] = useState<AxcutAsset[] | null>(null);
	const selectionAnchorRef = useRef<string | null>(null);
	const audioRef = useRef<HTMLAudioElement | null>(null);

	const closePreview = useCallback(() => setPreviewSelection(null), []);
	const closeMenu = useCallback(() => setMenu(null), []);
	const closeRemoveDialog = useCallback(() => setRemoveTargets(null), []);
	const stopAudioPreview = useCallback(() => {
		audioRef.current?.pause();
		audioRef.current = null;
		setPlayingAudio(null);
	}, []);
	const toggleAudioPreview = useCallback(
		(key: string, src: string | null) => {
			if (!src) return;
			if (playingAudio === key) {
				stopAudioPreview();
				return;
			}
			audioRef.current?.pause();
			const audio = new Audio(src);
			audioRef.current = audio;
			setPlayingAudio(key);
			const clear = () => {
				if (audioRef.current !== audio) return;
				audioRef.current = null;
				setPlayingAudio(null);
			};
			audio.addEventListener("ended", clear, { once: true });
			const playback = audio.play();
			if (playback && typeof playback.catch === "function") {
				playback.catch(clear);
			}
		},
		[playingAudio, stopAudioPreview],
	);
	useEffect(
		() => () => {
			audioRef.current?.pause();
			audioRef.current = null;
		},
		[],
	);

	const filteredAssets = useMemo(() => {
		const q = query.trim().toLowerCase();
		return assets.filter((asset) => {
			if (assetCategory(asset) !== category) return false;
			if (!q) return true;
			return `${asset.label} ${asset.originalPath}`.toLowerCase().includes(q);
		});
	}, [assets, query, category]);

	const addAssetToTimeline = useCallback(
		async (
			asset: Pick<AxcutAsset, "id" | "label" | "originalPath" | "kind">,
			options?: { silent?: boolean },
		): Promise<"added" | "skipped" | "error"> => {
			const label = assetLabel(asset);
			if (asset.kind === "audio" && audioTracks.some((track) => track.assetId === asset.id)) {
				if (!options?.silent) toast.info(ts("mediaLibrary.alreadyOnTimeline", { label }));
				return "skipped";
			}
			try {
				await onAddToTimeline(asset.id);
				if (!options?.silent) toast.success(te("mediaStage.addedToTimeline", { label }));
				return "added";
			} catch (error) {
				if (!options?.silent) {
					toast.error(te("mediaStage.couldNotAddAsset"), {
						description: error instanceof Error ? error.message : String(error),
					});
				}
				return "error";
			}
		},
		[audioTracks, onAddToTimeline, te, ts],
	);

	const addAssetsToTimeline = useCallback(
		async (list: AxcutAsset[]) => {
			if (list.length === 0) return;
			if (list.length === 1) {
				await addAssetToTimeline(list[0]);
				return;
			}
			let added = 0;
			let skipped = 0;
			let failed = 0;
			for (const asset of list) {
				const result = await addAssetToTimeline(asset, { silent: true });
				if (result === "added") added += 1;
				else if (result === "skipped") skipped += 1;
				else failed += 1;
			}
			if (added > 0) toast.success(ts("mediaLibrary.addedCount", { count: added }));
			if (skipped > 0) {
				toast.info(ts("mediaLibrary.alreadyOnTimelineCount", { count: skipped }));
			}
			if (failed > 0) toast.error(te("mediaStage.couldNotAddAsset"));
		},
		[addAssetToTimeline, te, ts],
	);

	const copyPaths = useCallback(
		async (paths: string[]) => {
			const text = paths.filter(Boolean).join("\n");
			if (!text) return;
			try {
				const bridge = window.electronAPI?.copyToClipboard;
				if (bridge) {
					await bridge(text);
				} else if (navigator.clipboard?.writeText) {
					await navigator.clipboard.writeText(text);
				} else {
					throw new Error("Clipboard unavailable");
				}
				toast.success(ts("mediaLibrary.copiedPath"));
			} catch (error) {
				toast.error(ts("mediaLibrary.copyFailed"), {
					description: error instanceof Error ? error.message : String(error),
				});
			}
		},
		[ts],
	);

	const revealAsset = useCallback(
		async (filePath: string) => {
			const reveal = window.electronAPI?.revealInFolder;
			if (!reveal) {
				toast.error(ts("mediaLibrary.couldNotReveal"));
				return;
			}
			try {
				await reveal(filePath);
			} catch (error) {
				toast.error(ts("mediaLibrary.couldNotReveal"), {
					description: error instanceof Error ? error.message : String(error),
				});
			}
		},
		[ts],
	);

	const confirmRemoveAssets = useCallback(async () => {
		const targets = removeTargets;
		setRemoveTargets(null);
		if (!targets || targets.length === 0) return;
		let removed = 0;
		for (const asset of targets) {
			try {
				await removeAsset(asset.id);
				removed += 1;
			} catch (error) {
				toast.error(ts("mediaLibrary.couldNotRemove"), {
					description: error instanceof Error ? error.message : String(error),
				});
			}
		}
		if (removed > 0) {
			setSelectedAssetIds(new Set());
			selectionAnchorRef.current = null;
			toast.success(
				targets.length === 1
					? ts("mediaLibrary.removedOne", { label: assetLabel(targets[0]) })
					: ts("mediaLibrary.removedCount", { count: removed }),
			);
		}
	}, [removeAsset, removeTargets, ts]);

	useEffect(() => {
		if (selectedAssetIds.size === 0) return;
		const next = new Set<string>();
		let changed = false;
		for (const id of selectedAssetIds) {
			const asset = assets.find((item) => item.id === id);
			if (asset && assetCategory(asset) === category) next.add(id);
			else changed = true;
		}
		if (changed) setSelectedAssetIds(next);
	}, [assets, category, selectedAssetIds]);

	const handleImport = useCallback(async () => {
		if (!projectId) {
			toast.error(te("mediaStage.openProjectFirst"));
			return;
		}
		const picker = window.electronAPI?.openMediaFilePicker;
		if (!picker) {
			toast.error("Media import is not available in this build");
			return;
		}
		setBusy(true);
		try {
			const result = await picker();
			if (!result || result.canceled) return;
			const files = result.files ?? [];
			if (!result.success || files.length === 0) {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: result.errors?.join("\n") || result.message || "No supported media files",
				});
				return;
			}
			let imported = 0;
			for (const file of files) {
				const name = file.name || basename(file.path);
				const asset =
					file.kind === "audio"
						? await addAudioAsset(file.path, name)
						: await addAsset(file.path, name);
				if (asset) imported += 1;
			}
			if (imported > 0) {
				toast.success(ts("mediaLibrary.importedCount", { count: imported }));
			}
			if (result.errors && result.errors.length > 0) {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: result.errors.join("\n"),
				});
			}
		} catch (error) {
			toast.error(te("mediaStage.couldNotAddAsset"), {
				description: error instanceof Error ? error.message : String(error),
			});
		} finally {
			setBusy(false);
		}
	}, [addAsset, addAudioAsset, projectId, te, ts]);

	const handlePreset = useCallback(
		async (presetId: string) => {
			if (!projectId) {
				toast.error(te("mediaStage.openProjectFirst"));
				return;
			}
			const preset =
				PRESET_WALLPAPERS.find((item) => item.id === presetId) ??
				PRESET_SOUNDS.find((item) => item.id === presetId);
			if (!preset) return;
			const importer = window.electronAPI?.importPresetMedia;
			if (!importer) {
				toast.error("Presets need the desktop app");
				return;
			}
			const label = ts(`mediaLibrary.${preset.label}`, { index: preset.index ?? "" });
			setBusy(true);
			try {
				const result = await importer(preset.id);
				if (!result?.success || !result.path) {
					if (!result?.canceled) {
						toast.error(te("mediaStage.couldNotAddAsset"), {
							description: result?.message,
						});
					}
					return;
				}
				const existing = assets.find((asset) => asset.originalPath === result.path);
				if (existing) {
					await addAssetToTimeline(existing);
					return;
				}
				if (preset.kind === "audio") {
					const created = await addAudioAsset(result.path, label);
					if (!created) {
						toast.error(te("mediaStage.couldNotAddAsset"));
						return;
					}
					await addAssetToTimeline(created);
					return;
				}
				const created = await addAsset(result.path, label);
				if (!created) {
					toast.error(te("mediaStage.couldNotAddAsset"));
					return;
				}
				await addAssetToTimeline(created);
			} catch (error) {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: error instanceof Error ? error.message : String(error),
				});
			} finally {
				setBusy(false);
			}
		},
		[addAsset, addAssetToTimeline, addAudioAsset, assets, projectId, te, ts],
	);

	const previewMedia = useMemo<PreviewMedia | null>(() => {
		if (!previewSelection) return null;
		if (previewSelection.source === "asset") {
			const asset = assets.find((item) => item.id === previewSelection.id);
			if (!asset) return null;
			const category = assetCategory(asset);
			const meta =
				asset.durationSec != null
					? formatSeconds(asset.durationSec)
					: asset.sizeBytes != null
						? formatBytes(asset.sizeBytes)
						: undefined;
			let src: string;
			try {
				src = toFileUrl(asset.originalPath);
			} catch {
				return null;
			}
			const kind: MediaPreviewKind =
				category === "audio"
					? "audio"
					: IMAGE_FILE_PATTERN.test(asset.originalPath)
						? "image"
						: "video";
			return { label: assetLabel(asset), kind, src, meta, durationSec: asset.durationSec };
		}
		const preset =
			PRESET_WALLPAPERS.find((item) => item.id === previewSelection.id) ??
			PRESET_SOUNDS.find((item) => item.id === previewSelection.id);
		if (!preset) return null;
		const src = thumbUrl(preset.path);
		if (!src) return null;
		const label = ts(`mediaLibrary.${preset.label}`, { index: preset.index ?? "" });
		return { label, kind: preset.kind, src };
	}, [assets, previewSelection, ts]);

	const handlePreviewAdd = useCallback(() => {
		if (!previewSelection) return;
		if (previewSelection.source === "asset") {
			const asset = assets.find((item) => item.id === previewSelection.id);
			if (asset) void addAssetToTimeline(asset);
			return;
		}
		void handlePreset(previewSelection.id);
	}, [addAssetToTimeline, assets, handlePreset, previewSelection]);

	const startAssetDrag = (event: React.DragEvent, asset: Pick<AxcutAsset, "id" | "kind">) => {
		writeMediaDragData(
			event.dataTransfer,
			{ source: "asset", assetId: asset.id },
			asset.kind === "audio" ? "audio" : "visual",
		);
	};

	const startPresetDrag = (
		event: React.DragEvent,
		preset: (typeof PRESET_WALLPAPERS)[number] | (typeof PRESET_SOUNDS)[number],
	) => {
		writeMediaDragData(event.dataTransfer, {
			source: "preset",
			presetId: preset.id,
			kind: preset.kind,
		});
	};

	const toggleAssetAudio = useCallback(
		(asset: Pick<AxcutAsset, "id" | "originalPath">) => {
			let src: string | null = null;
			try {
				src = toFileUrl(asset.originalPath);
			} catch {
				src = null;
			}
			toggleAudioPreview(`asset:${asset.id}`, src);
		},
		[toggleAudioPreview],
	);

	const handleAssetClick = (event: React.MouseEvent, asset: AxcutAsset, action: () => void) => {
		const multi = event.metaKey || event.ctrlKey;
		const anchorId = selectionAnchorRef.current;
		if (event.shiftKey && anchorId) {
			event.preventDefault();
			const ids = filteredAssets.map((item) => item.id);
			const start = ids.indexOf(anchorId);
			const end = ids.indexOf(asset.id);
			if (start >= 0 && end >= 0) {
				const [from, to] = start < end ? [start, end] : [end, start];
				setSelectedAssetIds(new Set(ids.slice(from, to + 1)));
				return;
			}
		}
		if (multi) {
			event.preventDefault();
			setSelectedAssetIds((previous) => {
				const next = new Set(previous);
				if (next.has(asset.id)) next.delete(asset.id);
				else next.add(asset.id);
				return next;
			});
			selectionAnchorRef.current = asset.id;
			return;
		}
		if (selectedAssetIds.size > 0) setSelectedAssetIds(new Set());
		selectionAnchorRef.current = asset.id;
		action();
	};

	const openAssetMenu = (event: React.MouseEvent, asset: AxcutAsset) => {
		event.preventDefault();
		event.stopPropagation();
		let ids: string[];
		if (selectedAssetIds.has(asset.id)) {
			ids = filteredAssets.filter((item) => selectedAssetIds.has(item.id)).map((item) => item.id);
			if (!ids.includes(asset.id)) ids = [...ids, asset.id];
		} else {
			ids = [asset.id];
			setSelectedAssetIds(new Set(ids));
			selectionAnchorRef.current = asset.id;
		}
		setMenu({ kind: "asset", x: event.clientX, y: event.clientY, targetId: asset.id, ids });
	};

	const openPresetMenu = (
		event: React.MouseEvent,
		preset: (typeof PRESET_WALLPAPERS)[number] | (typeof PRESET_SOUNDS)[number],
	) => {
		event.preventDefault();
		event.stopPropagation();
		setMenu({ kind: "preset", x: event.clientX, y: event.clientY, presetId: preset.id });
	};

	const disabled = !projectId || busy;
	const showPresetImages = category === "image";
	const showPresetAudio = category === "audio";

	let menuItems: ContextMenuItem[] = [];
	if (menu?.kind === "asset") {
		const targets = menu.ids
			.map((id) => assets.find((asset) => asset.id === id))
			.filter((asset): asset is AxcutAsset => Boolean(asset));
		const target = targets.find((asset) => asset.id === menu.targetId) ?? targets[0];
		if (target) {
			const isMulti = targets.length > 1;
			if (!isMulti) {
				if (target.kind === "audio") {
					const audioKey = `asset:${target.id}`;
					const isPlaying = playingAudio === audioKey;
					menuItems.push({
						label: isPlaying ? te("transport.pause") : te("transport.play"),
						icon: isPlaying ? <Pause size={14} /> : <Play size={14} />,
						onSelect: () => toggleAssetAudio(target),
					});
				} else {
					menuItems.push({
						label: ts("mediaLibrary.ctxPreview"),
						icon: <Eye size={14} />,
						onSelect: () => {
							stopAudioPreview();
							setPreviewSelection({ source: "asset", id: target.id });
						},
					});
				}
			}
			menuItems.push({
				label: isMulti
					? ts("mediaLibrary.ctxAddMany", { count: targets.length })
					: te("mediaStage.addToTimeline"),
				icon: <Plus size={14} />,
				disabled,
				onSelect: () => void addAssetsToTimeline(targets),
			});
			if (!isMulti) {
				menuItems.push(
					{ type: "separator" },
					{
						label: ts("mediaLibrary.ctxCopyPath"),
						icon: <Copy size={14} />,
						onSelect: () => void copyPaths([target.originalPath]),
					},
				);
				if (target.originalPath) {
					menuItems.push({
						label: ts("mediaLibrary.ctxShowInFolder"),
						icon: <FolderOpen size={14} />,
						onSelect: () => void revealAsset(target.originalPath),
					});
				}
				if (projectId) {
					menuItems.push(
						{ type: "separator" },
						{
							label: ts("mediaLibrary.ctxRemoveFromProject"),
							icon: <Trash2 size={14} />,
							danger: true,
							disabled: disabled || !removeAsset,
							onSelect: () => setRemoveTargets([target]),
						},
					);
				}
			} else {
				menuItems.push(
					{ type: "separator" },
					{
						label: ts("mediaLibrary.ctxCopyPaths", { count: targets.length }),
						icon: <Copy size={14} />,
						onSelect: () => void copyPaths(targets.map((asset) => asset.originalPath)),
					},
				);
				if (projectId) {
					menuItems.push({
						label: ts("mediaLibrary.ctxRemoveMany", { count: targets.length }),
						icon: <Trash2 size={14} />,
						danger: true,
						disabled: disabled || !removeAsset,
						onSelect: () => setRemoveTargets(targets),
					});
				}
			}
		}
	} else if (menu?.kind === "preset") {
		const preset =
			PRESET_WALLPAPERS.find((item) => item.id === menu.presetId) ??
			PRESET_SOUNDS.find((item) => item.id === menu.presetId);
		if (preset) {
			if (preset.kind === "audio") {
				const audioKey = `preset:${preset.id}`;
				const isPlaying = playingAudio === audioKey;
				menuItems.push({
					label: isPlaying ? te("transport.pause") : te("transport.play"),
					icon: isPlaying ? <Pause size={14} /> : <Play size={14} />,
					disabled,
					onSelect: () => toggleAudioPreview(audioKey, thumbUrl(preset.path)),
				});
			} else {
				menuItems.push({
					label: ts("mediaLibrary.ctxPreview"),
					icon: <Eye size={14} />,
					disabled,
					onSelect: () => {
						stopAudioPreview();
						setPreviewSelection({ source: "preset", id: preset.id });
					},
				});
			}
			menuItems.push({
				label: te("mediaStage.addToTimeline"),
				icon: <Plus size={14} />,
				disabled,
				onSelect: () => void handlePreset(preset.id),
			});
		}
	}

	return (
		<>
			<Pane
				title={ts("facets.media")}
				icon={<FolderOpen size={16} />}
				helpText={ts("facets.tips.media")}
				actions={
					<div className={styles.sourceSwitch} role="tablist">
						{(
							[
								["import", ts("mediaLibrary.tabImport")],
								["presets", ts("mediaLibrary.tabPresets")],
							] as const
						).map(([id, label]) => (
							<button
								key={id}
								type="button"
								role="tab"
								aria-selected={tab === id}
								className={tab === id ? styles.isActive : ""}
								onClick={() => {
									setTab(id);
									if (id === "presets" && category === "video") {
										setCategory("image");
									}
									setPreviewSelection(null);
									setSelectedAssetIds(new Set());
									selectionAnchorRef.current = null;
								}}
							>
								{label}
							</button>
						))}
					</div>
				}
			>
				<div className={styles.root}>
					<div className={styles.tabs} role="tablist">
						{MEDIA_CATEGORIES.map((id) => (
							<button
								key={id}
								type="button"
								role="tab"
								aria-selected={category === id}
								className={category === id ? styles.isActive : ""}
								onClick={() => {
									setCategory(id);
									setPreviewSelection(null);
									setSelectedAssetIds(new Set());
									selectionAnchorRef.current = null;
								}}
							>
								{ts(
									id === "video"
										? "mediaLibrary.tabVideo"
										: id === "audio"
											? "mediaLibrary.tabAudio"
											: "mediaLibrary.tabImage",
								)}
							</button>
						))}
					</div>

					{tab === "import" ? (
						<>
							<button
								type="button"
								className={styles.importBtn}
								disabled={disabled}
								onClick={() => void handleImport()}
							>
								<span className={styles.importIcon}>
									<Plus size={18} />
								</span>
								<span className={styles.importText}>
									<span className={styles.importTitle}>{te("mediaStage.importMedia")}</span>
									<span className={styles.importHint}>{ts("mediaLibrary.importHint")}</span>
								</span>
							</button>

							<label className={styles.searchBox}>
								<Search size={14} className={styles.searchIcon} />
								<input
									type="search"
									className={styles.searchInput}
									value={query}
									placeholder={te("mediaStage.searchPlaceholder")}
									onChange={(event) => setQuery(event.target.value)}
								/>
							</label>

							<section className={styles.section}>
								{filteredAssets.length === 0 ? (
									<p className={styles.empty}>
										{assets.length === 0 ? ts("mediaLibrary.empty") : ts("mediaLibrary.noResults")}
									</p>
								) : (
									<div className={styles.assetGrid}>
										{filteredAssets.map((asset) => {
											const label = assetLabel(asset);
											const isAudio = asset.kind === "audio";
											const onTimeline =
												isAudio && audioTracks.some((track) => track.assetId === asset.id);
											const audioKey = `asset:${asset.id}`;
											const isPlaying = isAudio && playingAudio === audioKey;
											const isSelected = selectedAssetIds.has(asset.id);
											const openPreview = () => {
												if (!isAudio) {
													stopAudioPreview();
													setPreviewSelection({ source: "asset", id: asset.id });
													return;
												}
												toggleAssetAudio(asset);
											};
											const cardContent = (
												<>
													<span
														className={styles.assetThumb}
														data-kind={isAudio ? "audio" : "video"}
													>
														{isAudio ? (
															isPlaying ? (
																<Pause size={22} />
															) : (
																<Play size={22} />
															)
														) : isStillAsset(asset) ? (
															<ImageIcon size={22} />
														) : (
															<Film size={22} />
														)}
													</span>
													<span className={styles.assetMeta}>
														<span className={styles.assetName}>{label}</span>
														<span className={styles.assetSub}>
															{asset.durationSec != null
																? formatSeconds(asset.durationSec)
																: asset.sizeBytes != null
																	? formatBytes(asset.sizeBytes)
																	: ts("mediaLibrary.presetImages")}
														</span>
													</span>
												</>
											);
											if (isAudio) {
												return (
													<div
														key={asset.id}
														className={`${styles.assetCard} ${styles.assetCardAudio}`}
														data-on-timeline={onTimeline || undefined}
														data-playing={isPlaying || undefined}
														data-selected={isSelected || undefined}
														draggable={!disabled}
														onDragStart={(event) => startAssetDrag(event, asset)}
														onContextMenu={(event) => openAssetMenu(event, asset)}
													>
														{isSelected ? (
															<span className={styles.assetSelectedMark} aria-hidden="true">
																<Check size={12} />
															</span>
														) : null}
														<button
															type="button"
															className={styles.assetMain}
															aria-label={label}
															title={isPlaying ? te("transport.pause") : te("transport.play")}
															onClick={(event) => handleAssetClick(event, asset, openPreview)}
														>
															{cardContent}
														</button>
														<button
															type="button"
															className={styles.assetAddBtn}
															aria-label={ts("mediaLibrary.add")}
															title={te("mediaStage.addToTimeline")}
															disabled={disabled}
															onClick={() => void addAssetToTimeline(asset)}
														>
															<Plus size={14} />
														</button>
													</div>
												);
											}
											return (
												<button
													key={asset.id}
													type="button"
													className={styles.assetCard}
													aria-label={label}
													data-selected={isSelected || undefined}
													draggable={!disabled}
													onDragStart={(event) => startAssetDrag(event, asset)}
													onContextMenu={(event) => openAssetMenu(event, asset)}
													onClick={(event) => handleAssetClick(event, asset, openPreview)}
												>
													{cardContent}
													{isSelected ? (
														<span className={styles.assetSelectedMark} aria-hidden="true">
															<Check size={12} />
														</span>
													) : null}
												</button>
											);
										})}
									</div>
								)}
							</section>
						</>
					) : (
						<>
							{showPresetImages ? (
								<section className={styles.section}>
									<div className={styles.presetGrid}>
										{PRESET_WALLPAPERS.map((preset) => {
											const url = thumbUrl(preset.thumbPath ?? preset.path);
											const label = ts("mediaLibrary.wallpaper", { index: preset.index ?? "" });
											return (
												<button
													key={preset.id}
													type="button"
													className={styles.presetTile}
													disabled={disabled}
													aria-label={label}
													draggable={!disabled}
													onDragStart={(event) => startPresetDrag(event, preset)}
													onContextMenu={(event) => openPresetMenu(event, preset)}
													onClick={() => {
														stopAudioPreview();
														setPreviewSelection({ source: "preset", id: preset.id });
													}}
												>
													{url ? (
														<img src={url} alt="" loading="lazy" draggable={false} />
													) : (
														<span className={styles.presetFallback} />
													)}
													<span className={styles.presetLabel}>{label}</span>
												</button>
											);
										})}
									</div>
								</section>
							) : null}

							{showPresetAudio ? (
								<section className={styles.section}>
									<div className={styles.soundList}>
										{PRESET_SOUNDS.map((preset) => {
											const label = ts(`mediaLibrary.${preset.label}`);
											const audioKey = `preset:${preset.id}`;
											const isPlaying = playingAudio === audioKey;
											return (
												<div
													key={preset.id}
													className={styles.soundRow}
													data-playing={isPlaying || undefined}
													draggable={!disabled}
													onDragStart={(event) => startPresetDrag(event, preset)}
													onContextMenu={(event) => openPresetMenu(event, preset)}
												>
													<button
														type="button"
														className={styles.soundPlayBtn}
														disabled={disabled}
														aria-label={label}
														title={isPlaying ? te("transport.pause") : te("transport.play")}
														onClick={() => toggleAudioPreview(audioKey, thumbUrl(preset.path))}
													>
														<span className={styles.soundIcon}>
															<AudioLines size={15} />
														</span>
														<span className={styles.soundLabel}>{label}</span>
														{isPlaying ? (
															<Pause size={13} className={styles.soundState} />
														) : (
															<Play size={13} className={styles.soundState} />
														)}
													</button>
													<button
														type="button"
														className={styles.soundAddBtn}
														disabled={disabled}
														aria-label={ts("mediaLibrary.add")}
														title={te("mediaStage.addToTimeline")}
														onClick={() => void handlePreset(preset.id)}
													>
														<Plus size={13} />
														<span>{ts("mediaLibrary.add")}</span>
													</button>
												</div>
											);
										})}
									</div>
								</section>
							) : null}

							{!showPresetImages && !showPresetAudio ? (
								<p className={styles.empty}>{ts("mediaLibrary.builtinEmpty")}</p>
							) : null}
						</>
					)}
				</div>
			</Pane>
			{previewMedia ? (
				<MediaPreviewDialog
					key={`${previewMedia.kind}:${previewMedia.src}`}
					preview={previewMedia}
					addLabel={te("mediaStage.addToTimeline")}
					closeLabel={te("mediaStage.close")}
					addDisabled={disabled}
					onAdd={handlePreviewAdd}
					onClose={closePreview}
				/>
			) : null}
			{menu && menuItems.length > 0 ? (
				<ContextMenu
					x={menu.x}
					y={menu.y}
					items={menuItems}
					testId="media-library-menu"
					onClose={closeMenu}
				/>
			) : null}
			{removeTargets ? (
				<RemoveAssetsDialog
					title={ts("mediaLibrary.removeConfirmTitle", { count: removeTargets.length })}
					description={ts("mediaLibrary.removeConfirmBody", {
						count: removeTargets.length,
					})}
					confirmLabel={ts("mediaLibrary.removeConfirmAction", {
						count: removeTargets.length,
					})}
					cancelLabel={tc("actions.cancel")}
					onConfirm={confirmRemoveAssets}
					onCancel={closeRemoveDialog}
				/>
			) : null}
		</>
	);
}
