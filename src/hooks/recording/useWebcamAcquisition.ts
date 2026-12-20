import { useEffect } from "react";
import { toast } from "sonner";
import type { useScopedT } from "@/contexts/I18nContext";
import {
	type CameraEffectsProcessor,
	createCameraEffectsProcessor,
} from "../../lib/cameraEffectsProcessor";
import { type WebcamQualityId, webcamVideoConstraints } from "../webcamCaptureTarget";
import { isRecoverableWebcamConstraintError } from "./webcamAsset";

type RecorderT = ReturnType<typeof useScopedT>;

export type WebcamAcquisitionRefs = {
	webcamAcquireId: { current: number };
	webcamReady: { current: boolean };
	webcamRawStream: { current: MediaStream | null };
	webcamStream: { current: MediaStream | null };
	cameraProcessor: { current: CameraEffectsProcessor | null };
	restarting: { current: boolean };
};

/**
 * Owns the camera capture stream for as long as the camera is enabled, including
 * while a native take records its processed stream as a sidecar; no platform
 * releases the preview through this effect any more.
 */
export function useWebcamAcquisition(params: {
	webcamEnabled: boolean;
	webcamDeviceId: string | undefined;
	webcamDeviceName: string | undefined;
	webcamQuality: WebcamQualityId;
	t: RecorderT;
	setWebcamEnabledState: (enabled: boolean) => void;
	setWebcamPreviewStream: (stream: MediaStream | null) => void;
	refs: WebcamAcquisitionRefs;
}) {
	const {
		webcamEnabled,
		webcamDeviceId,
		webcamDeviceName,
		webcamQuality,
		t,
		setWebcamEnabledState,
		setWebcamPreviewStream,
		refs,
	} = params;
	const {
		webcamAcquireId,
		webcamReady,
		webcamRawStream,
		webcamStream,
		cameraProcessor,
		restarting,
	} = refs;

	useEffect(() => {
		if (!webcamEnabled) return;

		let cancelled = false;
		let acquiredStream: MediaStream | null = null;
		const thisAcquireId = ++webcamAcquireId.current;
		webcamReady.current = false;

		const acquire = async () => {
			try {
				const stream = await navigator.mediaDevices.getUserMedia({
					audio: false,
					video: webcamVideoConstraints(webcamDeviceId, webcamQuality),
				});

				if (cancelled || thisAcquireId !== webcamAcquireId.current) {
					stream.getTracks().forEach((track) => {
						track.onended = null;
						track.stop();
					});
					return;
				}

				acquiredStream = stream;
				stream.getVideoTracks().forEach((track) => {
					track.onended = () => {
						cameraProcessor.current?.stop();
						cameraProcessor.current = null;
						webcamRawStream.current = null;
						webcamStream.current = null;
						setWebcamPreviewStream(null);
						if (!restarting.current) {
							setWebcamEnabledState(false);
							toast.error(t("recording.cameraDisconnected"));
						}
					};
				});
				webcamRawStream.current = stream;
				cameraProcessor.current?.stop();
				const processor = createCameraEffectsProcessor(stream);
				cameraProcessor.current = processor;
				const activeStream = processor?.stream ?? stream;
				// Publish the preview the moment the camera opens instead of waiting for
				// processor.ready (which waits for prefs + video metadata and used to stall
				// the camera preview for up to the 1.5s safety timeout). Recording start still
				// waits on ready below so a take never begins from an empty canvas.
				webcamStream.current = activeStream;
				setWebcamPreviewStream(activeStream);
				if (processor) {
					await Promise.race([
						processor.ready,
						new Promise<void>((resolve) => setTimeout(resolve, 1500)),
					]);
				}
				if (cancelled || thisAcquireId !== webcamAcquireId.current) {
					processor?.stop();
					stream.getTracks().forEach((track) => {
						track.onended = null;
						track.stop();
					});
					return;
				}
				webcamReady.current = true;
			} catch (cameraError) {
				if (isRecoverableWebcamConstraintError(cameraError, webcamDeviceName)) {
					console.warn("Waiting to resolve the restored camera identity:", cameraError);
					return;
				}
				if (!cancelled) {
					console.warn("Failed to get webcam access:", cameraError);
					setWebcamEnabledState(false);
					// The stored preference has to follow, or the editor's Record mode
					// keeps reading "On" from it while the HUD shows the camera off (#967).
					void window.electronAPI?.setRecordingPrefs?.({ camEnabled: false }).catch((error) => {
						console.warn("Failed to persist the camera preference:", error);
					});
					const isDeviceError =
						cameraError instanceof DOMException &&
						[
							"NotFoundError",
							"DevicesNotFoundError",
							"OverconstrainedError",
							"NotReadableError",
						].includes(cameraError.name);
					toast.error(t(isDeviceError ? "recording.cameraNotFound" : "recording.cameraBlocked"));
					webcamReady.current = true;
				}
			}
		};

		void acquire();

		return () => {
			cancelled = true;
			webcamReady.current = false;
			if (acquiredStream) {
				cameraProcessor.current?.stop();
				cameraProcessor.current = null;
				const active = webcamStream.current;
				acquiredStream.getTracks().forEach((track) => {
					track.onended = null;
					track.stop();
				});
				if (active && active !== acquiredStream) {
					active.getTracks().forEach((track) => track.stop());
				}
				webcamRawStream.current = null;
				webcamStream.current = null;
				setWebcamPreviewStream(null);
			}
		};
	}, [
		cameraProcessor,
		restarting,
		setWebcamEnabledState,
		setWebcamPreviewStream,
		t,
		webcamAcquireId,
		webcamDeviceId,
		webcamDeviceName,
		webcamEnabled,
		webcamQuality,
		webcamRawStream,
		webcamReady,
		webcamStream,
	]);
}
