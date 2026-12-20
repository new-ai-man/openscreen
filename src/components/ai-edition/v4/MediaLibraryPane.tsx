import { AudioLines, Film, FolderOpen, Image as ImageIcon, Plus, Search } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { PRESET_SOUNDS, PRESET_WALLPAPERS } from "@/lib/ai-edition/presetMedia";
import type { AxcutAsset } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { isStillAsset } from "@/lib/ai-edition/timeline/clip-parts";
import { formatSeconds } from "@/lib/ai-edition/timeline/format";
import { getAssetPath } from "@/lib/assetPath";
import { formatBytes } from "@/utils/formatBytes";
import { Pane } from "../panes/shared";
import styles from "./MediaLibraryPane.module.css";

const ASSET_MIME = "application/x-axcut-asset";
const EMPTY_ASSETS: AxcutAsset[] = [];
const EMPTY_AUDIO_TRACKS: Array<{ assetId: string }> = [];

type MediaCategory = "all" | "video" | "audio" | "image";

const MEDIA_CATEGORIES: readonly MediaCategory[] = ["all", "video", "audio", "image"];

function assetCategory(
	asset: Pick<AxcutAsset, "kind" | "originalPath">,
): Exclude<MediaCategory, "all"> {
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

export function MediaLibraryPane({
	onAddToTimeline,
}: {
	onAddToTimeline: (assetId: string) => Promise<void>;
}) {
	const ts = useScopedT("settings");
	const te = useScopedT("editor");
	const projectId = useProjectStore((s) => s.projectId);
	const assets = useProjectStore((s) => s.document?.assets ?? EMPTY_ASSETS);
	const audioTracks = useProjectStore((s) => s.document?.audioTracks ?? EMPTY_AUDIO_TRACKS);
	const addAsset = useProjectStore((s) => s.addAsset);
	const addAudioAsset = useProjectStore((s) => s.addAudioAsset);
	const [busy, setBusy] = useState(false);
	const [query, setQuery] = useState("");
	const [tab, setTab] = useState<"import" | "presets">("import");
	const [category, setCategory] = useState<MediaCategory>("all");

	const filteredAssets = useMemo(() => {
		const q = query.trim().toLowerCase();
		return assets.filter((asset) => {
			if (category !== "all" && assetCategory(asset) !== category) return false;
			if (!q) return true;
			return `${asset.label} ${asset.originalPath}`.toLowerCase().includes(q);
		});
	}, [assets, query, category]);

	const addAssetToTimeline = useCallback(
		async (asset: Pick<AxcutAsset, "id" | "label" | "originalPath" | "kind">) => {
			const label = assetLabel(asset);
			if (asset.kind === "audio" && audioTracks.some((track) => track.assetId === asset.id)) {
				toast.info(ts("mediaLibrary.alreadyOnTimeline", { label }));
				return;
			}
			try {
				await onAddToTimeline(asset.id);
				toast.success(te("mediaStage.addedToTimeline", { label }));
			} catch (error) {
				toast.error(te("mediaStage.couldNotAddAsset"), {
					description: error instanceof Error ? error.message : String(error),
				});
			}
		},
		[audioTracks, onAddToTimeline, te, ts],
	);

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
					toast.success(te("mediaStage.addedToTimeline", { label }));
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

	const startDrag = (event: React.DragEvent, assetId: string) => {
		event.dataTransfer.setData(ASSET_MIME, assetId);
		event.dataTransfer.effectAllowed = "copy";
	};

	const disabled = !projectId || busy;
	const showPresetImages = category === "all" || category === "image";
	const showPresetAudio = category === "all" || category === "audio";

	return (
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
							onClick={() => setTab(id)}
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
							onClick={() => setCategory(id)}
						>
							{ts(
								id === "all"
									? "mediaLibrary.tabAll"
									: id === "video"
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
							<header className={styles.sectionHead}>
								<h3>{ts("mediaLibrary.project")}</h3>
								<span className={styles.count}>{filteredAssets.length}</span>
							</header>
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
										return (
											<button
												key={asset.id}
												type="button"
												className={styles.assetCard}
												data-on-timeline={onTimeline || undefined}
												aria-label={label}
												draggable
												onDragStart={(event) => startDrag(event, asset.id)}
												onClick={() => void addAssetToTimeline(asset)}
											>
												<span className={styles.assetThumb} data-kind={isAudio ? "audio" : "video"}>
													{isAudio ? (
														<AudioLines size={22} />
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
								<header className={styles.sectionHead}>
									<h3>{ts("mediaLibrary.presetImages")}</h3>
								</header>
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
												onClick={() => void handlePreset(preset.id)}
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
								<header className={styles.sectionHead}>
									<h3>{ts("mediaLibrary.presetAudio")}</h3>
								</header>
								<div className={styles.soundList}>
									{PRESET_SOUNDS.map((preset) => {
										const label = ts(`mediaLibrary.${preset.label}`);
										return (
											<button
												key={preset.id}
												type="button"
												className={styles.soundBtn}
												disabled={disabled}
												aria-label={label}
												onClick={() => void handlePreset(preset.id)}
											>
												<span className={styles.soundIcon}>
													<AudioLines size={15} />
												</span>
												<span>{label}</span>
												<Plus size={14} className={styles.soundPlus} />
											</button>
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
	);
}
