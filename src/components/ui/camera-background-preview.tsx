import { type CSSProperties, useEffect, useRef } from "react";
import { cameraBackgroundBlurRadius, refineSubjectMask } from "../../lib/cameraBackground";
import { isProcessedCameraStream, processedCameraFrame } from "../../lib/cameraEffectsProcessor";
import { coverCropRect, previewCanvasSize } from "../../lib/cameraPreview";
import { wallpaperStyle } from "../../lib/wallpaper";
import {
	SEGMENTATION_HEIGHT,
	SEGMENTATION_WIDTH,
	segmentCameraFrame,
} from "../../native/compositorViewClient";
import styles from "./camera-background-preview.module.css";

export type CameraBackgroundMode = "none" | "blur" | "custom";

const MASK_INTERVAL_MS = 33;
const MAX_CANVAS_WIDTH = 1280;

/**
 * A camera self-view with the recording background applied. The raw stream is never
 * modified: an alpha mask from the same selfie-segmentation model the editor compositor
 * uses cuts the subject out of the video, and the chosen background sits behind it. That
 * makes the preview match what the project editor will apply to the recorded webcam
 * once the take is imported (the recording itself stays raw / non-destructive).
 *
 * Everything is composited on one canvas at the preview's own physical pixel size instead
 * of stacking DOM layers: the foreground stays at full resolution, the blurred backdrop is
 * computed from the live frame (not from a 256x144 snapshot stretched back up), and the
 * mask can refresh every frame without a data-URL round trip. A live-processed stream is
 * painted straight from the processor's RGB canvas at that same 1:1 size, cropped like the
 * CSS box (a square PiP keeps the full square source rather than stretching a 16:9 buffer).
 */
export function CameraBackgroundPreview({
	stream,
	mode,
	blurIntensity = 0.5,
	wallpaper,
	mirrored = true,
	className,
	videoStyle,
	style,
}: {
	stream: MediaStream;
	mode: CameraBackgroundMode;
	blurIntensity?: number;
	wallpaper?: string | null;
	mirrored?: boolean;
	className?: string;
	videoStyle?: CSSProperties;
	style?: CSSProperties;
}) {
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const videoStyleRef = useRef(videoStyle);
	videoStyleRef.current = videoStyle;
	const blurIntensityRef = useRef(blurIntensity);
	blurIntensityRef.current = blurIntensity;

	// A live-processed stream already carries the Oil-style beauty/background look: draw
	// the processor's RGB frame directly instead of running a second 2D approximation over
	// a captureStream round trip.
	const processed = isProcessedCameraStream(stream);
	const processedFrame = processed ? processedCameraFrame(stream) : null;

	useEffect(() => {
		if (!processedFrame) return;
		const canvas = canvasRef.current;
		if (!canvas) return;
		const output = canvas.getContext("2d");
		if (!output) return;
		let cancelled = false;
		const draw = () => {
			if (cancelled || !processedFrame.hasFrame()) return;
			const source = processedFrame.canvas;
			if (source.width <= 0 || source.height <= 0) return;
			const { width, height } = fitCanvasToBox(canvas);
			paintCover(output, source, source.width, source.height, width, height);
		};
		const unsubscribe = processedFrame.subscribe(draw);
		draw();
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [processedFrame]);

	useEffect(() => {
		if (processedFrame) return;
		const video = videoRef.current;
		const canvas = canvasRef.current;
		if (!video || !canvas) return;
		const activeMode: CameraBackgroundMode = processed ? "none" : mode;
		const output = canvas.getContext("2d");
		const input = makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT, true);
		const mask = makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
		if (!output || !input || !mask) return;
		const maskImage = mask.context.createImageData(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);

		let cancelled = false;
		let animationFrame = 0;
		let maskSmoothing: Float32Array | null = null;
		let maskReady = false;
		let maskBusy = false;
		let maskUnavailable = false;
		let lastMaskAt = 0;
		let foreground: Canvas2D | null = null;
		let backdrop: Canvas2D | null = null;

		video.srcObject = stream;
		const playing = video.play?.();
		if (playing && typeof playing.catch === "function") playing.catch(() => undefined);

		const requestMask = (now: number) => {
			if (
				activeMode === "none" ||
				maskBusy ||
				maskUnavailable ||
				now - lastMaskAt < MASK_INTERVAL_MS
			) {
				return;
			}
			if (video.readyState < 2 || video.videoWidth <= 0) return;
			lastMaskAt = now;
			maskBusy = true;
			input.context.drawImage(video, 0, 0, SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
			const pixels = input.context.getImageData(0, 0, SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT).data;
			segmentCameraFrame(new Uint8Array(pixels.buffer))
				.then((subjectMask) => {
					maskBusy = false;
					if (cancelled) return;
					if (!subjectMask || subjectMask.length !== SEGMENTATION_WIDTH * SEGMENTATION_HEIGHT) {
						maskUnavailable = true;
						return;
					}
					const refined = refineSubjectMask(subjectMask, maskSmoothing);
					maskSmoothing = refined.state;
					for (let i = 0; i < refined.alpha.length; i += 1) {
						maskImage.data[i * 4 + 3] = refined.alpha[i];
					}
					mask.context.putImageData(maskImage, 0, 0);
					maskReady = true;
				})
				.catch(() => {
					maskBusy = false;
					if (!cancelled) maskUnavailable = true;
				});
		};

		const draw = (now: number) => {
			if (cancelled) return;
			animationFrame = requestAnimationFrame(draw);
			if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;
			const { width, height } = fitCanvasToBox(canvas);
			const sourceWidth = video.videoWidth;
			const sourceHeight = video.videoHeight;
			const filter = processed ? undefined : videoStyleRef.current?.filter;
			const foregroundFilter = filter && filter !== "none" ? filter : "none";
			requestMask(now);

			// Until the first mask arrives — or where segmentation cannot run — show the raw
			// frame rather than a cutout with no subject in it.
			if (activeMode === "none" || !maskReady) {
				output.save();
				output.filter = foregroundFilter;
				output.clearRect(0, 0, width, height);
				paintCover(output, video, sourceWidth, sourceHeight, width, height);
				output.restore();
				return;
			}

			if (!foreground || foreground.canvas.width !== width || foreground.canvas.height !== height) {
				foreground = makeCanvas(width, height);
			}
			const layer = foreground;
			if (!layer) return;
			const fg = layer.context;
			fg.save();
			fg.clearRect(0, 0, width, height);
			fg.filter = foregroundFilter;
			paintCover(fg, video, sourceWidth, sourceHeight, width, height);
			fg.restore();
			fg.save();
			fg.globalCompositeOperation = "destination-in";
			fg.imageSmoothingEnabled = true;
			fg.imageSmoothingQuality = "high";
			const crop = coverCropRect(sourceWidth, sourceHeight, width, height);
			fg.drawImage(
				mask.canvas,
				(crop.sx * mask.canvas.width) / sourceWidth,
				(crop.sy * mask.canvas.height) / sourceHeight,
				(crop.sw * mask.canvas.width) / sourceWidth,
				(crop.sh * mask.canvas.height) / sourceHeight,
				0,
				0,
				width,
				height,
			);
			fg.restore();

			output.save();
			output.clearRect(0, 0, width, height);
			if (activeMode === "blur") {
				// Blur at half the preview width: the backdrop has no fine detail to keep, and
				// the smaller surface keeps a 60 fps canvas cheap.
				const backdropWidth = Math.max(160, Math.round(width / 2));
				const backdropHeight = Math.max(1, Math.round((backdropWidth * height) / width));
				if (
					!backdrop ||
					backdrop.canvas.width !== backdropWidth ||
					backdrop.canvas.height !== backdropHeight
				) {
					backdrop = makeCanvas(backdropWidth, backdropHeight);
				}
				const bg = backdrop?.context;
				if (backdrop && bg) {
					bg.save();
					bg.clearRect(0, 0, backdropWidth, backdropHeight);
					const radius = cameraBackgroundBlurRadius(backdropWidth, blurIntensityRef.current);
					const margin = Math.ceil(radius * 3);
					const drawWidth = backdropWidth + margin * 2;
					const drawHeight = Math.round((drawWidth * height) / width);
					const bgCrop = coverCropRect(sourceWidth, sourceHeight, drawWidth, drawHeight);
					bg.imageSmoothingEnabled = true;
					bg.imageSmoothingQuality = "high";
					bg.filter = `blur(${radius}px)`;
					bg.drawImage(
						video,
						bgCrop.sx,
						bgCrop.sy,
						bgCrop.sw,
						bgCrop.sh,
						-margin,
						-margin,
						drawWidth,
						drawHeight,
					);
					bg.restore();
					output.imageSmoothingEnabled = true;
					output.imageSmoothingQuality = "high";
					output.drawImage(backdrop.canvas, 0, 0, width, height);
				}
			}
			output.drawImage(layer.canvas, 0, 0);
			output.restore();
		};

		animationFrame = requestAnimationFrame(draw);
		return () => {
			cancelled = true;
			cancelAnimationFrame(animationFrame);
			video.pause();
			video.srcObject = null;
		};
	}, [mode, processed, processedFrame, stream]);

	const hasCustom = !processed && mode === "custom";

	return (
		<div className={`${styles.root}${className ? ` ${className}` : ""}`} style={style}>
			{hasCustom ? (
				<div className={styles.layer} style={wallpaperStyle(wallpaper ?? "")} aria-hidden="true" />
			) : null}
			<canvas
				ref={canvasRef}
				className={styles.layer}
				style={{ transform: mirrored ? "scaleX(-1)" : undefined }}
				aria-hidden="true"
			/>
			{processedFrame ? null : (
				<video
					ref={videoRef}
					style={{
						position: "absolute",
						width: 1,
						height: 1,
						opacity: 0,
						pointerEvents: "none",
					}}
					autoPlay
					muted
					playsInline
					aria-hidden="true"
				/>
			)}
		</div>
	);
}

type Canvas2D = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

/** Size the canvas to the preview box's physical pixels so the canvas paints 1:1 with CSS. */
function fitCanvasToBox(canvas: HTMLCanvasElement): { width: number; height: number } {
	const cssWidth = canvas.clientWidth || 320;
	const cssHeight = canvas.clientHeight || Math.round((cssWidth * 9) / 16);
	const { width, height } = previewCanvasSize(
		cssWidth,
		cssHeight,
		window.devicePixelRatio || 1,
		MAX_CANVAS_WIDTH,
	);
	if (canvas.width !== width || canvas.height !== height) {
		canvas.width = width;
		canvas.height = height;
	}
	return { width, height };
}

/** Paint a source frame cropped to the destination aspect (CSS `object-fit: cover`). */
function paintCover(
	context: CanvasRenderingContext2D,
	source: CanvasImageSource,
	sourceWidth: number,
	sourceHeight: number,
	width: number,
	height: number,
): void {
	const crop = coverCropRect(sourceWidth, sourceHeight, width, height);
	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = "high";
	context.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);
}

function makeCanvas(width: number, height: number, willReadFrequently = false): Canvas2D | null {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext(
		"2d",
		willReadFrequently ? { willReadFrequently: true } : undefined,
	);
	return context ? { canvas, context } : null;
}
