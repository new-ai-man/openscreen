import { useEffect } from "react";
import { toast } from "sonner";
import type { useScopedT } from "@/contexts/I18nContext";
import { type WebcamQualityId, webcamVideoConstraints } from "../webcamCaptureTarget";
import { isRecoverableWebcamConstraintError } from "./webcamAsset";

type RecorderT = ReturnType<typeof useScopedT>;

export type WebcamAcquisitionRefs = {
	webcamAcquireId: { current: number };
	webcamReady: { current: boolean };
	webcamRawStream: { current: MediaStream | null };
	webcamStream: { current: MediaStream | null };
	restarting: { current: boolean };
};

/**
 * Owns the camera capture stream for as long as the camera is enabled. The raw
 * getUserMedia stream is both previewed and recorded (and kept as a sidecar on
 * native takes); beauty and background effects are applied non-destructively by
 * the editor from the take's look snapshot instead of being baked here.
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
	const { webcamAcquireId, webcamReady, webcamRawStream, webcamStream, restarting } = refs;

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
						webcamRawStream.current = null;
						webcamStream.current = null;
						setWebcamPreviewStream(null);
						if (!restarting.current) {
							setWebcamEnabledState(false);
							toast.error(t("recording.cameraDisconnected"));
						}
					};
				});
				// Publish the native camera stream immediately: no WebGL/canvas round trip,
				// no extra resample, and nothing baked that the editor cannot undo.
				webcamRawStream.current = stream;
				webcamStream.current = stream;
				setWebcamPreviewStream(stream);
				if (cancelled || thisAcquireId !== webcamAcquireId.current) {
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
