import type { CursorCaptureMode } from "@/lib/recordingSession";
import { webcamRecorderOptions as cameraRecorderOptions } from "../webcamRecorderOptions";
import {
	BITRATE_4K,
	BITRATE_BASE,
	BITRATE_QHD,
	FOUR_K_PIXELS,
	HIGH_FRAME_RATE_BOOST,
	HIGH_FRAME_RATE_THRESHOLD,
	QHD_PIXELS,
	TARGET_FRAME_RATE,
} from "./constants";

/**
 * The cursor mode a BROWSER-pipeline take can actually honour, which is not always the
 * one the user picked.
 *
 * Only win32 reaches that pipeline through `getDisplayMedia`, the sole browser API here
 * that can exclude the system cursor (`cursor: "never"`). Everywhere else the
 * desktop-capture stream bakes the real cursor into the pixels, so keeping
 * "editable-overlay" would start cursor telemetry and have the editor composite a
 * SECOND, synthetic cursor on top of it.
 *
 * This only bites when a platform falls back to browser capture with the editable cursor
 * selected — on macOS 12 that is now the normal path (#515), and on Linux it is the
 * no-PipeWire path, where the same latent defect lives.
 *
 * One function rather than the expression inlined twice: the mode reported to the main
 * process at start and the mode persisted at finalize have to agree, and they are ~1200
 * lines apart.
 */
export function effectiveBrowserCursorMode(
	platform: string,
	requested: CursorCaptureMode,
): CursorCaptureMode {
	return platform === "win32" ? requested : "system";
}

export function selectMimeType(): string {
	// H.264 first: hardware-accelerated, so sharp real-time output. AV1/VP9 are
	// better for distribution but too CPU-heavy for live 60 fps capture (software
	// encoder falls behind and produces blurry frames).
	const preferred = [
		"video/webm;codecs=h264",
		"video/webm;codecs=vp8",
		"video/webm;codecs=vp9",
		"video/webm;codecs=av1",
		"video/webm",
	];

	return preferred.find((type) => MediaRecorder.isTypeSupported(type)) ?? "video/webm";
}

export function computeBitrate(width: number, height: number): number {
	const pixels = width * height;
	const highFrameRateBoost =
		TARGET_FRAME_RATE >= HIGH_FRAME_RATE_THRESHOLD ? HIGH_FRAME_RATE_BOOST : 1;

	if (pixels >= FOUR_K_PIXELS) {
		return Math.round(BITRATE_4K * highFrameRateBoost);
	}

	if (pixels >= QHD_PIXELS) {
		return Math.round(BITRATE_QHD * highFrameRateBoost);
	}

	return Math.round(BITRATE_BASE * highFrameRateBoost);
}

/**
 * Recorder options for a webcam sidecar.
 *
 * The bitrate comes from the camera's own frame, never from the screen
 * recording. Repeated inline at each call site, that rule held in two of the
 * three and left the browser pipeline encoding a 2160p camera at the
 * monitor's rate, capped well below what the frame needs.
 */
export function webcamRecorderOptions(stream: MediaStream | null): MediaRecorderOptions {
	return cameraRecorderOptions(stream, window.electronAPI.getPlatform());
}
