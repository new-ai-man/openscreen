import { useCallback, useEffect, useState } from "react";
import type { AvatarGlbModel } from "../lib/avatarGlbPreview";
import { isProceduralAvatarPack } from "../lib/avatarPacks";
import {
	avatarPoseAt,
	clampAvatarSize,
	drawAvatarBackdrop,
	drawAvatarFigure,
	getAvatarModel,
} from "../lib/avatarPreview";
import {
	getLinearGradientPoints,
	parseCssGradient,
	resolveLinearGradientAngle,
} from "../lib/exporter/gradientParser";
import { classifyWallpaper, resolveImageWallpaperUrl } from "../lib/wallpaper";
import {
	SEGMENTATION_HEIGHT,
	SEGMENTATION_WIDTH,
	segmentCameraFrame,
} from "../native/compositorViewClient";
import { getPlatform } from "../utils/platformUtils";

type CameraBackgroundConfig = {
	mode: "none" | "blur" | "custom";
	blur: number;
	wallpaper: string | null;
};

type CameraAvatarConfig = {
	enabled: boolean;
	packId: string;
	size: number;
};

const NO_BACKGROUND: CameraBackgroundConfig = { mode: "none", blur: 0.5, wallpaper: null };
const NO_AVATAR: CameraAvatarConfig = { enabled: false, packId: "procedural", size: 1 };
const wallpaperImages = new Map<string, Promise<HTMLImageElement | null>>();

function wallpaperImage(value: string): Promise<HTMLImageElement | null> {
	const existing = wallpaperImages.get(value);
	if (existing) return existing;
	const pending = new Promise<HTMLImageElement | null>((resolve) => {
		const piece = classifyWallpaper(value);
		if (piece.kind !== "image") {
			resolve(null);
			return;
		}
		let url: string;
		try {
			url = resolveImageWallpaperUrl(piece.path);
		} catch {
			resolve(null);
			return;
		}
		const image = new Image();
		image.onload = () => resolve(image);
		image.onerror = () => resolve(null);
		image.src = url;
	});
	wallpaperImages.set(value, pending);
	return pending;
}

function drawWallpaperCover(
	context: CanvasRenderingContext2D,
	image: HTMLImageElement,
	width: number,
	height: number,
): void {
	const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
	const drawWidth = image.naturalWidth * scale;
	const drawHeight = image.naturalHeight * scale;
	context.drawImage(
		image,
		(width - drawWidth) / 2,
		(height - drawHeight) / 2,
		drawWidth,
		drawHeight,
	);
}

/** A small self-view from the recorder's stream; never acquires or stops the camera. */
export function useFloatingCameraPreview(
	stream: MediaStream | null,
	enabled: boolean,
	nativeCameraActive = false,
) {
	const supported = ["darwin", "win32", "linux"].includes(getPlatform());
	const [visible, setVisible] = useState(true);
	const [available, setAvailable] = useState(true);
	const [background, setBackground] = useState<CameraBackgroundConfig>(NO_BACKGROUND);
	const [avatar, setAvatar] = useState<CameraAvatarConfig>(NO_AVATAR);
	useEffect(() => window.electronAPI?.onCameraPreviewAvailability?.(setAvailable), []);

	useEffect(() => window.electronAPI?.onCameraPreviewHidden?.(() => setVisible(false)), []);

	useEffect(() => {
		let cancelled = false;
		const apply = (
			prefs:
				| {
						camBackgroundMode?: string;
						camBackgroundBlur?: number;
						camBackgroundWallpaper?: string | null;
						camAvatarEnabled?: boolean;
						camAvatarPackId?: string;
						camAvatarSize?: number;
				  }
				| null
				| undefined,
		) => {
			if (cancelled || !prefs) return;
			setAvatar({
				enabled: prefs.camAvatarEnabled === true,
				packId:
					typeof prefs.camAvatarPackId === "string" && prefs.camAvatarPackId
						? prefs.camAvatarPackId
						: "procedural",
				size: clampAvatarSize(prefs.camAvatarSize),
			});
			setBackground({
				mode:
					prefs.camBackgroundMode === "blur" || prefs.camBackgroundMode === "custom"
						? prefs.camBackgroundMode
						: "none",
				blur:
					typeof prefs.camBackgroundBlur === "number" && Number.isFinite(prefs.camBackgroundBlur)
						? Math.min(1, Math.max(0, prefs.camBackgroundBlur))
						: 0.5,
				wallpaper:
					typeof prefs.camBackgroundWallpaper === "string" && prefs.camBackgroundWallpaper
						? prefs.camBackgroundWallpaper
						: null,
			});
		};
		void window.electronAPI
			?.getRecordingPrefs?.()
			.then((prefs) => apply(prefs as Parameters<typeof apply>[0]))
			.catch(() => undefined);
		const unsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((prefs) =>
			apply(prefs as Parameters<typeof apply>[0]),
		);
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);

	useEffect(() => {
		if (!supported) return;
		void window.electronAPI
			?.configureCameraPreview?.(enabled, enabled && visible && (!!stream || nativeCameraActive))
			.catch((error: unknown) => console.warn("Could not configure camera preview:", error));
	}, [enabled, visible, stream, nativeCameraActive, supported]);

	useEffect(() => {
		if (!supported || !enabled || !visible || !available || !stream) return;
		const video = document.createElement("video");
		video.muted = true;
		video.playsInline = true;
		video.srcObject = stream;
		void video.play().catch(() => undefined);
		const canvas = document.createElement("canvas");
		// 800px wide gives a 450px-tall 16:9 frame, so the centre square crop covers a
		// 224px circle at 2x DPR (448px) without upscaling; 320px was 180px tall.
		canvas.width = 800;
		canvas.height = 450;
		const context = canvas.getContext("2d");
		const maskCanvas = document.createElement("canvas");
		maskCanvas.width = SEGMENTATION_WIDTH;
		maskCanvas.height = SEGMENTATION_HEIGHT;
		const maskContext = maskCanvas.getContext("2d", { willReadFrequently: true });
		const subjectCanvas = document.createElement("canvas");
		const subjectContext = subjectCanvas.getContext("2d");
		const blurredCanvas = document.createElement("canvas");
		const blurredContext = blurredCanvas.getContext("2d");
		let wallpaper: HTMLImageElement | null = null;
		let wallpaperRequested = false;
		let avatarModel: AvatarGlbModel | null = null;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout>;
		if (avatar.enabled && !isProceduralAvatarPack(avatar.packId)) {
			void getAvatarModel(avatar.packId).then((loaded) => {
				if (!cancelled) avatarModel = loaded;
			});
		}
		const paintCustomBackground = (width: number, height: number) => {
			if (!context) return;
			const paint = background.wallpaper ?? "";
			const piece = classifyWallpaper(paint);
			if (piece.kind === "color") {
				context.fillStyle = piece.value;
				context.fillRect(0, 0, width, height);
			} else if (piece.kind === "gradient") {
				const parsed = parseCssGradient(piece.value);
				if (parsed && parsed.type === "linear") {
					const angle = resolveLinearGradientAngle(parsed.descriptor);
					const points = getLinearGradientPoints(angle, width, height);
					const gradient = context.createLinearGradient(points.x0, points.y0, points.x1, points.y1);
					for (const stop of parsed.stops) {
						gradient.addColorStop(stop.offset, stop.color);
					}
					context.fillStyle = gradient;
				} else {
					context.fillStyle = "rgb(17, 24, 39)";
				}
				context.fillRect(0, 0, width, height);
			} else if (piece.kind === "image") {
				if (!wallpaperRequested) {
					wallpaperRequested = true;
					void wallpaperImage(paint).then((image) => {
						if (!cancelled) wallpaper = image;
					});
				}
				if (wallpaper) {
					drawWallpaperCover(context, wallpaper, width, height);
				} else {
					context.fillStyle = "rgb(17, 24, 39)";
					context.fillRect(0, 0, width, height);
				}
			} else {
				context.fillStyle = "rgb(17, 24, 39)";
				context.fillRect(0, 0, width, height);
			}
		};
		const draw = async () => {
			try {
				if (context && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
					canvas.height = Math.max(1, Math.round((800 * video.videoHeight) / video.videoWidth));
					const width = canvas.width;
					const height = canvas.height;
					if (avatar.enabled) {
						if (background.mode === "none") {
							drawAvatarBackdrop(context, width, height);
						} else if (background.mode === "blur") {
							context.save();
							context.filter = `blur(${background.blur * 60 + 6}px)`;
							context.drawImage(video, -width * 0.06, -height * 0.06, width * 1.12, height * 1.12);
							context.filter = "none";
							context.restore();
						} else {
							paintCustomBackground(width, height);
						}
						drawAvatarFigure(context, width, height, {
							packId: avatar.packId,
							model: avatarModel,
							size: avatar.size,
							pose: avatarPoseAt(performance.now()),
						});
					} else {
						context.drawImage(video, 0, 0, canvas.width, canvas.height);
						if (background.mode !== "none" && maskContext && subjectContext && blurredContext) {
							maskContext.drawImage(video, 0, 0, SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
							const pixels = maskContext.getImageData(
								0,
								0,
								SEGMENTATION_WIDTH,
								SEGMENTATION_HEIGHT,
							).data;
							const mask = await segmentCameraFrame(new Uint8Array(pixels.buffer)).catch(
								() => null,
							);
							if (mask && !cancelled) {
								const alpha = maskContext.createImageData(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
								for (let i = 0; i < mask.length; i += 1) {
									alpha.data[i * 4 + 3] = mask[i];
								}
								maskContext.putImageData(alpha, 0, 0);
								if (subjectCanvas.width !== width || subjectCanvas.height !== height) {
									subjectCanvas.width = width;
									subjectCanvas.height = height;
								}
								subjectContext.clearRect(0, 0, width, height);
								subjectContext.drawImage(video, 0, 0, width, height);
								subjectContext.globalCompositeOperation = "destination-in";
								subjectContext.drawImage(maskCanvas, 0, 0, width, height);
								subjectContext.globalCompositeOperation = "source-over";
								if (background.mode === "blur") {
									if (blurredCanvas.width !== width || blurredCanvas.height !== height) {
										blurredCanvas.width = width;
										blurredCanvas.height = height;
									}
									blurredContext.clearRect(0, 0, width, height);
									blurredContext.filter = `blur(${background.blur * 60 + 6}px)`;
									blurredContext.drawImage(
										video,
										-width * 0.06,
										-height * 0.06,
										width * 1.12,
										height * 1.12,
									);
									blurredContext.filter = "none";
									context.drawImage(blurredCanvas, 0, 0);
								} else {
									paintCustomBackground(width, height);
								}
								context.drawImage(subjectCanvas, 0, 0);
							}
						}
					}
					// Await delivery: a slow renderer must not build a queue of stale frames.
					await window.electronAPI?.sendCameraPreviewFrame?.(
						canvas.toDataURL("image/jpeg", 0.85),
						video.videoWidth / video.videoHeight,
					);
				}
			} catch (error) {
				console.warn("Could not update camera preview:", error);
			} finally {
				if (!cancelled) timer = setTimeout(() => void draw(), 100);
			}
		};
		void draw();
		return () => {
			cancelled = true;
			clearTimeout(timer);
			video.pause();
			video.srcObject = null;
		};
	}, [enabled, visible, available, stream, supported, background, avatar]);

	useEffect(
		() => () => {
			if (supported)
				void window.electronAPI?.configureCameraPreview?.(false, false).catch(() => undefined);
		},
		[supported],
	);

	const show = useCallback(() => setVisible(true), []);
	const toggle = useCallback(() => setVisible((value) => !value), []);
	return { supported, available, visible, show, toggle };
}
