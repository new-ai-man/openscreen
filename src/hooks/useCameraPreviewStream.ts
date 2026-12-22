import { useCallback, useEffect, useRef, useState } from "react";
import { type WebcamQualityId, webcamVideoConstraints } from "./webcamCaptureTarget";

export interface CameraPreviewStreamOptions {
	enabled: boolean;
	deviceId?: string;
	/**
	 * The recording quality preset the take will use. The preview must open the camera
	 * at the same format the recorder will, so the live look the user tunes is the look
	 * the take starts from — a 1080p-pinned preview softened next to a 2160p take.
	 */
	quality?: WebcamQualityId;
}

/**
 * Opens a live getUserMedia video stream for a webcam preview — separate
 * from the recorder's own capture stream (useScreenRecorder keeps that in a
 * private ref), so this is safe to mount anywhere that just wants to *show*
 * the camera is working, not record it.
 */
export function useCameraPreviewStream({ enabled, deviceId, quality }: CameraPreviewStreamOptions) {
	const [stream, setStream] = useState<MediaStream | null>(null);
	const [error, setError] = useState<string | null>(null);
	const streamRef = useRef<MediaStream | null>(null);

	const stopAll = useCallback(() => {
		streamRef.current?.getTracks().forEach((track) => track.stop());
		streamRef.current = null;
	}, []);

	useEffect(() => {
		if (!enabled) {
			stopAll();
			setStream(null);
			setError(null);
			return;
		}

		let cancelled = false;
		navigator.mediaDevices
			.getUserMedia({
				// Open the camera at the recording quality so the preview is WYSIWYG with the
				// take: the smoothing kernel, framing and detail all match what gets recorded.
				// Left unconstrained this opened at 640x480 and made the camera look as soft
				// in the HUD as it did in the take.
				video: webcamVideoConstraints(deviceId, quality),
				audio: false,
			})
			.then((s) => {
				if (cancelled) {
					s.getTracks().forEach((track) => track.stop());
					return;
				}
				streamRef.current = s;
				// Use the camera picture as macOS/Windows deliver it (native exposure, white
				// balance and detail). Beauty and background effects belong to the editor's
				// non-destructive look, never to the live preview or the recording itself.
				setStream(s);
				setError(null);
			})
			.catch((err) => {
				if (cancelled) return;
				setStream(null);
				setError(err instanceof Error ? err.message : String(err));
			});

		return () => {
			cancelled = true;
			stopAll();
		};
	}, [enabled, deviceId, quality, stopAll]);

	return { stream, error };
}
