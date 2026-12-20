import { useCallback, useEffect, useState } from "react";
import type { AvatarGlbModel } from "../lib/avatarGlbPreview";
import {
	DEFAULT_AVATAR_PACK,
	isProceduralAvatarPack,
	normalizeAvatarPackId,
} from "../lib/avatarPacks";
import {
	avatarPoseAt,
	clampAvatarSize,
	drawAvatarBackdrop,
	drawAvatarFigure,
	getAvatarModel,
} from "../lib/avatarPreview";
import { cameraBackgroundBlurRadius, refineSubjectMask } from "../lib/cameraBackground";
import { isProcessedCameraStream } from "../lib/cameraEffectsProcessor";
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
const NO_AVATAR: CameraAvatarConfig = { enabled: false, packId: DEFAULT_AVATAR_PACK, size: 1 };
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

function drawBlurredFrame(
	context: CanvasRenderingContext2D,
	video: HTMLVideoElement,
	width: number,
	height: number,
	intensity: number,
): void {
	const radius = cameraBackgroundBlurRadius(width, intensity);
	const margin = Math.ceil(radius * 3);
	const overscan = 1 + (margin * 2) / width;
	const drawWidth = width * overscan;
	const drawHeight = height * overscan;
	context.save();
	context.clearRect(0, 0, width, height);
	context.filter = `blur(${radius}px)`;
	context.drawImage(
		video,
		(width - drawWidth) / 2,
		(height - drawHeight) / 2,
		drawWidth,
		drawHeight,
	);
	context.restore();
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
						experimentalVirtualAvatarEnabled?: boolean;
				  }
				| null
				| undefined,
		) => {
			if (cancelled || !prefs) return;
			setAvatar({
				enabled: prefs.camAvatarEnabled === true && prefs.experimentalVirtualAvatarEnabled === true,
				packId: normalizeAvatarPackId(prefs.camAvatarPackId, DEFAULT_AVATAR_PACK),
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
		canvas.width = 1200;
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
		let timer: ReturnType<typeof setTimeout> | undefined;
		let videoFrameId = 0;
		let maskSmoothing: Float32Array | null = null;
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
		const processed = isProcessedCameraStream(stream);
		let drawing = false;
		let lastDrawAt = 0;
		const draw = async () => {
			if (drawing) return;
			drawing = true;
			lastDrawAt = performance.now();
			try {
				if (context && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
					canvas.height = Math.max(
						1,
						Math.round((canvas.width * video.videoHeight) / video.videoWidth),
					);
					const width = canvas.width;
					const height = canvas.height;
					if (processed) {
						// Live-processed stream already has beauty, background and avatar baked;
						// draw it as-is instead of re-running the old 2D pipeline.
						context.drawImage(video, 0, 0, width, height);
					} else if (avatar.enabled) {
						if (background.mode === "none") {
							drawAvatarBackdrop(context, width, height);
						} else if (background.mode === "blur") {
							drawBlurredFrame(context, video, width, height, background.blur);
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
						if (
							!processed &&
							background.mode !== "none" &&
							maskContext &&
							subjectContext &&
							blurredContext
						) {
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
								const refined = refineSubjectMask(mask, maskSmoothing);
								maskSmoothing = refined.state;
								const alpha = maskContext.createImageData(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
								for (let i = 0; i < refined.alpha.length; i += 1) {
									alpha.data[i * 4 + 3] = refined.alpha[i];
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
									drawBlurredFrame(blurredContext, video, width, height, background.blur);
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
						canvas.toDataURL("image/jpeg", 0.92),
						video.videoWidth / video.videoHeight,
					);
				}
			} catch (error) {
				console.warn("Could not update camera preview:", error);
			} finally {
				drawing = false;
				if (!cancelled) scheduleFrame();
			}
		};
		type FrameCallbackVideo = {
			requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
			cancelVideoFrameCallback?: (handle: number) => void;
		};
		const frameVideo = video as unknown as FrameCallbackVideo;
		// Deliver one preview frame per new camera frame. The old fixed 50 ms timer sampled a
		// 30 fps stream at 20 fps, beating against it and making the floating preview judder
		// even though the camera frames themselves were steady.
		const scheduleFrame = () => {
			if (cancelled) return;
			if (frameVideo.requestVideoFrameCallback) {
				videoFrameId = frameVideo.requestVideoFrameCallback(() => {
					void draw();
				});
				return;
			}
			timer = setTimeout(() => void draw(), 33);
		};
		void draw();
		// Safety net for the frame-callback path when the runtime never delivers a frame
		// callback: keep the preview live rather than freezing on its first frame.
		const watchdog = frameVideo.requestVideoFrameCallback
			? setInterval(() => {
					if (cancelled) return;
					if (performance.now() - lastDrawAt > 60) void draw();
				}, 33)
			: undefined;
		return () => {
			cancelled = true;
			if (watchdog) clearInterval(watchdog);
			if (timer) clearTimeout(timer);
			if (videoFrameId) frameVideo.cancelVideoFrameCallback?.(videoFrameId);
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
