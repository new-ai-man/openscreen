import { type CSSProperties, useEffect, useRef, useState } from "react";
import { wallpaperStyle } from "../../lib/wallpaper";
import {
	SEGMENTATION_HEIGHT,
	SEGMENTATION_WIDTH,
	segmentCameraFrame,
} from "../../native/compositorViewClient";
import styles from "./camera-background-preview.module.css";

export type CameraBackgroundMode = "none" | "blur" | "custom";

const MASK_INTERVAL_MS = 120;

/**
 * A camera self-view with the recording background applied. The raw stream is never
 * modified: an alpha mask from the same selfie-segmentation model the editor compositor
 * uses cuts the subject out of the video, and the chosen background sits behind it. That
 * makes the preview match what the project editor will apply to the recorded webcam
 * once the take is imported (the recording itself stays raw / non-destructive).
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
	const backdropRef = useRef<HTMLVideoElement | null>(null);
	const { maskUrl, backdropUrl } = useLiveCameraCutout(videoRef, mode, blurIntensity);

	useEffect(() => {
		const videos = [videoRef.current, backdropRef.current].filter(
			(video): video is HTMLVideoElement => video !== null,
		);
		for (const video of videos) {
			video.srcObject = stream;
			const playing = video.play?.();
			if (playing && typeof playing.catch === "function") playing.catch(() => undefined);
		}
		return () => {
			for (const video of videos) video.srcObject = null;
		};
	}, [stream]);

	const blurPx = Math.max(1, blurIntensity * 14 + 1.5);
	const hasBackdrop = mode === "blur";
	const hasCustom = mode === "custom";
	// `cover`, not `100% 100%`: the videos use `object-fit: cover`, so the mask has to be
	// cropped and centred the same way to stay on the subject.
	const maskStyle: CSSProperties =
		mode !== "none" && maskUrl
			? {
					maskImage: `url(${maskUrl})`,
					WebkitMaskImage: `url(${maskUrl})`,
					maskSize: "cover",
					WebkitMaskSize: "cover",
					maskPosition: "center",
					WebkitMaskPosition: "center",
					maskRepeat: "no-repeat",
					WebkitMaskRepeat: "no-repeat",
				}
			: {};

	return (
		<div className={`${styles.root}${className ? ` ${className}` : ""}`} style={style}>
			{hasBackdrop && backdropUrl ? (
				<div
					className={styles.layer}
					style={{
						backgroundImage: `url(${backdropUrl})`,
						backgroundPosition: "center",
						backgroundSize: "cover",
						backgroundRepeat: "no-repeat",
						transform: mirrored ? "scaleX(-1)" : undefined,
					}}
					aria-hidden="true"
				/>
			) : null}
			<video
				ref={backdropRef}
				className={styles.layer}
				style={{
					display: hasBackdrop && !backdropUrl ? "block" : "none",
					filter: `blur(${blurPx}px)`,
					transform: mirrored ? "scale(-1.16, 1.16)" : "scale(1.16)",
				}}
				autoPlay
				muted
				playsInline
				aria-hidden="true"
			/>
			{hasCustom ? (
				<div className={styles.layer} style={wallpaperStyle(wallpaper ?? "")} aria-hidden="true" />
			) : null}
			<video
				ref={videoRef}
				className={styles.layer}
				style={{
					transform: mirrored ? "scaleX(-1)" : undefined,
					...(videoStyle ?? {}),
					...maskStyle,
				}}
				autoPlay
				muted
				playsInline
			/>
		</div>
	);
}

type Canvas2D = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };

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

/**
 * Live cutout for the self-view: the subject mask, plus — for blur mode — a background-only
 * blurred frame. A plain CSS blur blurs the subject's own pixels into the background too, so
 * a dark blurred silhouette ("shadow") peeks around the sharp cutout. Weighting the blur by
 * the inverse mask (normalised convolution: blur(frame × w) / blur(w)) excludes the subject
 * from the blur samples and fills the background behind it from its surroundings.
 */
function useLiveCameraCutout(
	videoRef: React.RefObject<HTMLVideoElement | null>,
	mode: CameraBackgroundMode,
	blurIntensity: number,
): { maskUrl: string | null; backdropUrl: string | null } {
	const [maskUrl, setMaskUrl] = useState<string | null>(null);
	const [backdropUrl, setBackdropUrl] = useState<string | null>(null);
	const blurIntensityRef = useRef(blurIntensity);
	blurIntensityRef.current = blurIntensity;

	useEffect(() => {
		if (mode === "none") {
			setMaskUrl(null);
			setBackdropUrl(null);
			return;
		}
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const input = makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT, true);
		if (!input) return;
		// The model input is always squeezed to 256x144; the mask handed to CSS is kept at the
		// camera's own aspect so `mask-size: cover` crops it exactly like the video underneath.
		const mask = makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
		if (!mask) return;
		const blurWork =
			mode === "blur"
				? {
						color: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
						weight: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
						blurredColor: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
						blurredWeight: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
						out: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
						final: makeCanvas(SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT),
					}
				: null;
		if (mode === "blur" && (!blurWork || Object.values(blurWork).some((item) => !item))) return;
		if (mode !== "blur") setBackdropUrl(null);

		const tick = async () => {
			const video = videoRef.current;
			if (
				!cancelled &&
				video &&
				video.readyState >= 2 &&
				video.videoWidth > 0 &&
				video.videoHeight > 0
			) {
				try {
					input.context.drawImage(video, 0, 0, input.canvas.width, input.canvas.height);
					const pixels = input.context.getImageData(
						0,
						0,
						input.canvas.width,
						input.canvas.height,
					).data;
					const subjectMask = await segmentCameraFrame(new Uint8Array(pixels.buffer));
					if (cancelled) return;
					if (!subjectMask) {
						setMaskUrl(null);
						setBackdropUrl(null);
						return;
					}
					const alpha = input.context.createImageData(input.canvas.width, input.canvas.height);
					for (let i = 0; i < subjectMask.length; i += 1) {
						alpha.data[i * 4 + 3] = subjectMask[i];
					}
					input.context.putImageData(alpha, 0, 0);
					const maskHeight = Math.max(
						1,
						Math.round((SEGMENTATION_WIDTH * video.videoHeight) / video.videoWidth),
					);
					if (mask.canvas.width !== SEGMENTATION_WIDTH || mask.canvas.height !== maskHeight) {
						mask.canvas.width = SEGMENTATION_WIDTH;
						mask.canvas.height = maskHeight;
					}
					mask.context.clearRect(0, 0, mask.canvas.width, mask.canvas.height);
					mask.context.drawImage(input.canvas, 0, 0, mask.canvas.width, mask.canvas.height);
					setMaskUrl(mask.canvas.toDataURL());

					if (
						blurWork?.color &&
						blurWork.weight &&
						blurWork.blurredColor &&
						blurWork.blurredWeight &&
						blurWork.out &&
						blurWork.final
					) {
						const { width, height } = input.canvas;
						const weightedColor = blurWork.color.context.createImageData(width, height);
						const weight = blurWork.weight.context.createImageData(width, height);
						for (let i = 0; i < subjectMask.length; i += 1) {
							const base = i * 4;
							const w = 1 - subjectMask[i] / 255;
							weightedColor.data[base] = pixels[base] * w;
							weightedColor.data[base + 1] = pixels[base + 1] * w;
							weightedColor.data[base + 2] = pixels[base + 2] * w;
							weightedColor.data[base + 3] = 255;
							const gray = w * 255;
							weight.data[base] = gray;
							weight.data[base + 1] = gray;
							weight.data[base + 2] = gray;
							weight.data[base + 3] = 255;
						}
						blurWork.color.context.putImageData(weightedColor, 0, 0);
						blurWork.weight.context.putImageData(weight, 0, 0);
						const radius = Math.max(1, ((blurIntensityRef.current * 14 + 1.5) * width) / 170);
						for (const [source, target] of [
							[blurWork.color, blurWork.blurredColor],
							[blurWork.weight, blurWork.blurredWeight],
						] as const) {
							target.context.clearRect(0, 0, width, height);
							target.context.filter = `blur(${radius}px)`;
							target.context.drawImage(source.canvas, 0, 0);
							target.context.filter = "none";
						}
						const blurredColor = blurWork.blurredColor.context.getImageData(
							0,
							0,
							width,
							height,
						).data;
						const blurredWeight = blurWork.blurredWeight.context.getImageData(
							0,
							0,
							width,
							height,
						).data;
						const out = blurWork.out.context.createImageData(width, height);
						for (let i = 0; i < subjectMask.length; i += 1) {
							const base = i * 4;
							const w = blurredWeight[base];
							const scale = w > 8 ? 255 / w : 0;
							out.data[base] = Math.min(255, blurredColor[base] * scale);
							out.data[base + 1] = Math.min(255, blurredColor[base + 1] * scale);
							out.data[base + 2] = Math.min(255, blurredColor[base + 2] * scale);
							out.data[base + 3] = 255;
						}
						blurWork.out.context.putImageData(out, 0, 0);
						const finalHeight = Math.max(
							1,
							Math.round((SEGMENTATION_WIDTH * video.videoHeight) / video.videoWidth),
						);
						if (
							blurWork.final.canvas.width !== SEGMENTATION_WIDTH ||
							blurWork.final.canvas.height !== finalHeight
						) {
							blurWork.final.canvas.width = SEGMENTATION_WIDTH;
							blurWork.final.canvas.height = finalHeight;
						}
						blurWork.final.context.clearRect(
							0,
							0,
							blurWork.final.canvas.width,
							blurWork.final.canvas.height,
						);
						blurWork.final.context.drawImage(
							blurWork.out.canvas,
							0,
							0,
							blurWork.final.canvas.width,
							blurWork.final.canvas.height,
						);
						if (!cancelled) {
							setBackdropUrl(blurWork.final.canvas.toDataURL("image/jpeg", 0.85));
						}
					}
				} catch {
					if (!cancelled) {
						setMaskUrl(null);
						setBackdropUrl(null);
					}
					return;
				}
			}
			if (!cancelled) timer = setTimeout(() => void tick(), MASK_INTERVAL_MS);
		};
		void tick();
		return () => {
			cancelled = true;
			if (timer) clearTimeout(timer);
		};
	}, [mode, videoRef]);

	return { maskUrl, backdropUrl };
}
