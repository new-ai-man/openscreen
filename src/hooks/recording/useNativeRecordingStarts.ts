import { type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { toast } from "sonner";
import type { useScopedT } from "@/contexts/I18nContext";
import { nativeMicrophoneGain } from "@/lib/audioMix";
import type { CameraLook } from "@/lib/cameraLook";
import {
	type NativeMacPresenterOverlayState,
	type NativeMacRecordingRequest,
	parseMacDisplayIdFromSourceId,
	parseMacWindowIdFromSourceId,
} from "@/lib/nativeMacRecording";
import {
	type NativeWindowsRecordingRequest,
	parseWindowHandleFromSourceId,
} from "@/lib/nativeWindowsRecording";
import type { CursorCaptureMode } from "@/lib/recordingSession";
import { loadUserPreferences } from "@/lib/userPreferences";
import { createRecorderHandle, type RecorderHandle } from "../recorderHandle";
import {
	WEBCAM_TARGET_FRAME_RATE,
	type WebcamQualityId,
	webcamPresetFor,
} from "../webcamCaptureTarget";
import type { WebcamDeviceIdentity } from "../webcamDeviceIdentity";
import {
	TARGET_FRAME_RATE,
	TARGET_HEIGHT,
	TARGET_WIDTH,
	webcamRecordingFileName,
} from "./constants";
import {
	buildNativeLinuxRecordingRequest,
	type NativeLinuxRecordingHandle,
	type NativeMacRecordingHandle,
	type NativeWindowsRecordingHandle,
} from "./nativeSession";
import { webcamRecorderOptions } from "./recorderFormat";
import {
	discardUnstartedRecorder,
	RecordingStartCancelled,
	reportUnfinishedRecording,
} from "./sessionLifecycle";
import { webcamOffsetMsFrom } from "./webcamAsset";

type NativeRecordingStartRefs = {
	webcamReady: MutableRefObject<boolean>;
	webcamAcquireId: MutableRefObject<number>;
	webcamStream: MutableRefObject<MediaStream | null>;
	webcamRecorder: MutableRefObject<RecorderHandle | null>;
	nativeWindowsRecording: MutableRefObject<NativeWindowsRecordingHandle | null>;
	nativeMacRecording: MutableRefObject<NativeMacRecordingHandle | null>;
	nativeLinuxRecording: MutableRefObject<NativeLinuxRecordingHandle | null>;
	startingNativeMacRecordingId: MutableRefObject<number | null>;
	cameraLookSnapshot: MutableRefObject<CameraLook | null>;
	recordingId: MutableRefObject<number>;
	accumulatedDurationMs: MutableRefObject<number>;
	segmentStartedAt: MutableRefObject<number | null>;
	allowAutoFinalize: MutableRefObject<boolean>;
};

type UseNativeRecordingStartsParams = {
	refs: NativeRecordingStartRefs;
	t: ReturnType<typeof useScopedT>;
	webcamEnabled: boolean;
	webcamDeviceId: string | undefined;
	webcamDeviceName: string | undefined;
	webcamQuality: WebcamQualityId;
	systemAudioEnabled: boolean;
	microphoneDeviceId: string | undefined;
	microphoneDeviceName: string | undefined;
	cursorCaptureMode: CursorCaptureMode;
	setWebcamEnabledState: Dispatch<SetStateAction<boolean>>;
	setPresenterOverlay: Dispatch<SetStateAction<NativeMacPresenterOverlayState | null>>;
	setSoftwareEncoderFallbackNoticeVisible: Dispatch<SetStateAction<boolean>>;
	setRecording: Dispatch<SetStateAction<boolean>>;
	setPaused: Dispatch<SetStateAction<boolean>>;
	setElapsedSeconds: Dispatch<SetStateAction<number>>;
	readWebcamDeviceIdentity: () => WebcamDeviceIdentity;
	pickWebcamTake: () => Promise<{ stream: MediaStream; look: CameraLook | null } | null>;
	isCountdownRunActive: (runId?: number) => boolean;
};

export function useNativeRecordingStarts({
	refs,
	t,
	webcamEnabled,
	webcamDeviceId,
	webcamDeviceName,
	webcamQuality,
	systemAudioEnabled,
	microphoneDeviceId,
	microphoneDeviceName,
	cursorCaptureMode,
	setWebcamEnabledState,
	setPresenterOverlay,
	setSoftwareEncoderFallbackNoticeVisible,
	setRecording,
	setPaused,
	setElapsedSeconds,
	readWebcamDeviceIdentity,
	pickWebcamTake,
	isCountdownRunActive,
}: UseNativeRecordingStartsParams) {
	const {
		webcamReady,
		webcamAcquireId,
		webcamStream,
		webcamRecorder,
		nativeWindowsRecording,
		nativeMacRecording,
		nativeLinuxRecording,
		startingNativeMacRecordingId,
		cameraLookSnapshot,
		recordingId,
		accumulatedDurationMs,
		segmentStartedAt,
		allowAutoFinalize,
	} = refs;

	const waitForWebcamReady = async () => {
		if (webcamReady.current) {
			return;
		}

		await new Promise<void>((resolve) => {
			const interval = setInterval(() => {
				if (webcamReady.current) {
					clearInterval(interval);
					resolve();
				}
			}, 50);
			setTimeout(() => {
				clearInterval(interval);
				resolve();
			}, 5000);
		});
	};

	const startNativeWindowsRecordingIfAvailable = async (
		selectedSource: ProcessedDesktopSource,
		recordMicrophone: boolean,
		countdownRunToken?: number,
	) => {
		// Out here so the `finally` sees it: a recorder not handed to a take is discarded.
		let nativeWebcamRecorder: RecorderHandle | null = null;
		let nativeWebcamRecorderStartedAtMs: number | null = null;
		try {
			const platform = window.electronAPI.getPlatform();
			if (platform !== "win32") {
				return false;
			}

			const availability = await window.electronAPI.isNativeWindowsCaptureAvailable();
			if (!availability.success || !availability.available) {
				if (availability.reason === "unsupported-os") {
					return false;
				}
				if (availability.reason === "missing-helper") {
					console.warn("Native Windows capture helper is not available; using browser capture.");
					return false;
				}

				throw new Error(availability.error ?? "Native Windows capture is not available.");
			}

			if (!isCountdownRunActive(countdownRunToken)) {
				return true;
			}

			const activeRecordingId = Date.now();
			const displayId = Number(selectedSource.display_id);
			const sourceType = selectedSource.id.startsWith("window:") ? "window" : "display";
			const windowHandle = parseWindowHandleFromSourceId(selectedSource.id);
			let webcamIdentity = { deviceId: webcamDeviceId, deviceName: webcamDeviceName };
			if (webcamEnabled) {
				await waitForWebcamReady();
				if (!isCountdownRunActive(countdownRunToken)) {
					return true;
				}
				webcamIdentity = readWebcamDeviceIdentity();
				// Same split as macOS/Linux: keep the renderer preview alive and
				// record its processed stream (beauty/background/avatar) as a webcam
				// sidecar next to the helper's screen/audio capture. Stopping the
				// preview here used to hand the camera to the WGC helper, which got
				// raw frames and silently dropped every camera effect.
				if (webcamStream.current) {
					nativeWebcamRecorderStartedAtMs = performance.now();
					nativeWebcamRecorder = createRecorderHandle(
						webcamStream.current,
						webcamRecorderOptions(webcamStream.current),
						webcamRecordingFileName(activeRecordingId),
					);
				} else {
					webcamAcquireId.current++;
					setWebcamEnabledState(false);
				}
			}
			const request: NativeWindowsRecordingRequest = {
				recordingId: activeRecordingId,
				preferSoftwareEncoder: loadUserPreferences().preferSoftwareEncoder,
				source: {
					type: sourceType,
					sourceId: selectedSource.id,
					...(Number.isFinite(displayId) ? { displayId } : {}),
					...(windowHandle ? { windowHandle } : {}),
				},
				video: {
					fps: TARGET_FRAME_RATE,
					width: TARGET_WIDTH,
					height: TARGET_HEIGHT,
				},
				audio: {
					system: {
						enabled: systemAudioEnabled,
					},
					microphone: {
						enabled: recordMicrophone,
						deviceId: microphoneDeviceId,
						deviceName: microphoneDeviceName,
						// Boosted only when the mic has to sit over system audio.
						gain: nativeMicrophoneGain(systemAudioEnabled),
					},
				},
				// The helper captures screen and audio only; the camera is the
				// renderer's processed sidecar. Keeping the device fields populated
				// preserves request shape/logging without asking the helper to open it.
				webcam: {
					enabled: false,
					deviceId: webcamIdentity.deviceId,
					deviceName: webcamIdentity.deviceName,
					width: webcamPresetFor(webcamQuality).width,
					height: webcamPresetFor(webcamQuality).height,
					fps: WEBCAM_TARGET_FRAME_RATE,
				},
				cursor: {
					mode: cursorCaptureMode,
				},
			};
			const result = await window.electronAPI.startNativeWindowsRecording(request);
			if (!result.success || !result.recordingId) {
				throw new Error(result.error ?? "Native Windows capture failed.");
			}

			// The take goes on without the camera rather than failing, so this is the
			// only moment the user can learn about it while it is still cheap to stop
			// and retry. Left unsaid, the camera's absence was discovered in the
			// editor, long after the moment was gone.
			if (result.webcamUnavailable) {
				toast.error(t("recording.cameraCaptureUnavailable"));
			}
			if (result.microphoneDefaulted) {
				toast.error(t("recording.microphoneDefaulted"));
			}

			// Tell the user when the helper silently switched away from the default
			// GPU encoder; an explicit software-preferred selection needs no notice.
			setSoftwareEncoderFallbackNoticeVisible(
				result.videoEncoderSelection === "software-fallback" &&
					!loadUserPreferences().hideSoftwareEncoderFallbackNotice,
			);

			// Resolved only after the helper confirms capture started, so this is the
			// native recording's real t=0 in the same clock the webcam sidecar used above.
			const nativeRecordingConfirmedStartedAtMs = performance.now();
			recordingId.current = result.recordingId;
			nativeWindowsRecording.current = {
				recordingId: result.recordingId,
				finalizing: false,
				paused: false,
				webcamOffsetMs: webcamOffsetMsFrom(
					nativeWebcamRecorder,
					nativeWebcamRecorderStartedAtMs,
					nativeRecordingConfirmedStartedAtMs,
				),
			};
			webcamRecorder.current = nativeWebcamRecorder;
			nativeWebcamRecorder = null;
			accumulatedDurationMs.current = 0;
			segmentStartedAt.current = Date.now();
			allowAutoFinalize.current = true;
			setRecording(true);
			setPaused(false);
			setElapsedSeconds(0);
			return true;
		} catch (error) {
			console.error("Native Windows capture failed:", error);
			throw error;
		} finally {
			if (nativeWebcamRecorder) discardUnstartedRecorder(nativeWebcamRecorder);
		}
	};

	const startNativeMacRecordingIfAvailable = async (
		selectedSource: ProcessedDesktopSource,
		recordMicrophone: boolean,
		countdownRunToken?: number,
	) => {
		// Out here so the `finally` sees it: a recorder not handed over to a take is discarded.
		let nativeWebcamRecorder: RecorderHandle | null = null;
		try {
			const platform = window.electronAPI.getPlatform();
			if (platform !== "darwin") {
				return false;
			}

			const availability = await window.electronAPI.isNativeMacCaptureAvailable();
			if (!availability.success || !availability.available) {
				if (availability.reason === "unsupported-platform") {
					return false;
				}

				throw new Error(
					availability.reason === "missing-helper"
						? "Native macOS capture helper is not available."
						: (availability.error ?? "Native macOS capture is not available."),
				);
			}

			if (!isCountdownRunActive(countdownRunToken)) {
				return true;
			}

			const activeRecordingId = Date.now();
			startingNativeMacRecordingId.current = activeRecordingId;
			setPresenterOverlay(null);
			const sourceType = selectedSource.id.startsWith("window:") ? "window" : "display";
			const displayId =
				Number(selectedSource.display_id) || parseMacDisplayIdFromSourceId(selectedSource.id);
			const windowId = parseMacWindowIdFromSourceId(selectedSource.id);
			// createRecorderHandle() calls MediaRecorder.start() synchronously, so the
			// webcam clip's first frame is captured right now -- before the native
			// ScreenCaptureKit helper below has even been spawned. Stamp that instant
			// so the gap to the helper's confirmed start can be trimmed from the
			// webcam asset later instead of leaving the camera looking like it lags
			// behind screen/audio (see webcamOffsetMs on NativeMacRecordingHandle).
			let nativeWebcamRecorderStartedAtMs: number | null = null;
			if (webcamEnabled) {
				if (!webcamReady.current) {
					await new Promise<void>((resolve) => {
						const interval = setInterval(() => {
							if (webcamReady.current) {
								clearInterval(interval);
								resolve();
							}
						}, 50);
						setTimeout(() => {
							clearInterval(interval);
							resolve();
						}, 5000);
					});
				}
				if (!isCountdownRunActive(countdownRunToken)) {
					return true;
				}
				const take = await pickWebcamTake();
				if (!isCountdownRunActive(countdownRunToken)) {
					cameraLookSnapshot.current = null;
					return true;
				}
				if (take) {
					nativeWebcamRecorderStartedAtMs = performance.now();
					cameraLookSnapshot.current = take.look;
					// Stream to disk. Buffered in memory, a long take had to be flattened
					// into one ArrayBuffer at finalize -- past ~2GB that throws, and the
					// camera was dropped without a word (#253). The main process reuses the
					// recordingId we send here, so this name is the one finalize rebuilds.
					nativeWebcamRecorder = createRecorderHandle(
						take.stream,
						webcamRecorderOptions(take.stream),
						webcamRecordingFileName(activeRecordingId),
					);
				} else {
					webcamAcquireId.current++;
					setWebcamEnabledState(false);
				}
			}
			if (!isCountdownRunActive(countdownRunToken)) {
				return true;
			}
			const request: NativeMacRecordingRequest = {
				schemaVersion: 1,
				recordingId: activeRecordingId,
				source: {
					type: sourceType,
					sourceId: selectedSource.id,
					...(displayId ? { displayId } : {}),
					...(windowId ? { windowId } : {}),
				},
				video: {
					fps: TARGET_FRAME_RATE,
					width: TARGET_WIDTH,
					height: TARGET_HEIGHT,
					// No bitrate, as on Linux: TARGET_WIDTH/HEIGHT are the 4K ceiling,
					// not the capture size, and the ceiling's 76.5 Mbit/s went out for a
					// 1080p take too (#924). The helper derives it from the size it got.
					hideSystemCursor: cursorCaptureMode === "editable-overlay",
				},
				audio: {
					system: {
						enabled: systemAudioEnabled,
					},
					microphone: {
						enabled: recordMicrophone,
						deviceId: microphoneDeviceId,
						deviceName: microphoneDeviceName,
						// Boosted only over system audio, like the Windows request above.
						gain: nativeMicrophoneGain(systemAudioEnabled),
					},
				},
				webcam: {
					// Report an independent camera only when its recorder actually started.
					// The UI toggle can remain on after camera startup fails or is unavailable.
					enabled: Boolean(nativeWebcamRecorder),
					// Same pairing rule as the Windows path; here the stream is still
					// open, so the identity can be read at the point of use.
					...readWebcamDeviceIdentity(),
					width: webcamPresetFor(webcamQuality).width,
					height: webcamPresetFor(webcamQuality).height,
					fps: WEBCAM_TARGET_FRAME_RATE,
				},
				cursor: {
					mode: cursorCaptureMode,
				},
				outputs: {
					screenPath: "",
				},
			};
			const result = await window.electronAPI.startNativeMacRecording(request);
			if (!result.success || !result.recordingId) {
				throw new Error(result.error ?? "Native macOS capture failed.");
			}
			if (!isCountdownRunActive(countdownRunToken)) {
				await window.electronAPI.stopNativeMacRecording(true);
				// The main process already counted this take as started.
				await reportUnfinishedRecording(result.recordingId, true);
				return true;
			}
			if (result.presenterOverlay) {
				// A live transition received while start was pending is newer than this snapshot.
				setPresenterOverlay((current) => current ?? result.presenterOverlay ?? null);
			}
			if (result.microphoneDefaulted) {
				toast.error(t("recording.microphoneDefaulted"));
			}
			if (result.microphoneUnavailable) {
				toast.error(t("recording.microphoneUnavailable"));
			}
			if (result.microphoneNotFound) {
				toast.error(t("rec.noMicrophoneFound"));
			}

			// The IPC call above only resolves once the helper's stdout confirms its
			// screen capture has truly started (see waitForNativeMacCaptureStart in
			// electron/ipc/handlers.ts), so this is a reliable proxy for the native
			// recording's real t=0 in the same clock the webcam timestamp used above.
			const nativeRecordingConfirmedStartedAtMs = performance.now();
			recordingId.current = result.recordingId;
			nativeMacRecording.current = {
				recordingId: result.recordingId,
				finalizing: false,
				paused: false,
				webcamOffsetMs: webcamOffsetMsFrom(
					nativeWebcamRecorder,
					nativeWebcamRecorderStartedAtMs,
					nativeRecordingConfirmedStartedAtMs,
				),
			};
			webcamRecorder.current = nativeWebcamRecorder;
			nativeWebcamRecorder = null;
			accumulatedDurationMs.current = 0;
			// From the file's first frame, not from this reply, so the timer reads what the
			// file holds however late the reply arrives (#901).
			segmentStartedAt.current = result.startedAtMs ?? Date.now();
			allowAutoFinalize.current = true;
			setRecording(true);
			setPaused(false);
			setElapsedSeconds(0);
			return true;
		} catch (error) {
			setPresenterOverlay(null);
			console.error("Native macOS capture failed:", error);
			throw error;
		} finally {
			startingNativeMacRecordingId.current = null;
			if (nativeWebcamRecorder) discardUnstartedRecorder(nativeWebcamRecorder);
		}
	};

	/**
	 * The Linux native path.
	 *
	 * Two things make it shorter than its Windows and macOS siblings, and both
	 * come from Wayland rather than from anything being unfinished:
	 *
	 *   * No `source`. The ScreenCast portal raises its OWN picker and the
	 *     compositor decides what it hands over. `selectedSource` is a
	 *     placeholder there, so passing it along would be passing a guess.
	 *   * The IPC call does not resolve until the user has answered that picker,
	 *     which has no upper bound. That is also what makes the returned instant
	 *     a trustworthy t=0 for the webcam offset below.
	 */
	/**
	 * The helper request, built in ONE place because it is now sent TWICE: once
	 * to negotiate the portal before the countdown, once to start recording after
	 * it. The two must describe the same capture — the session armed at the end
	 * is the one negotiated at the start, so a divergence in audio or cursor
	 * settings would record something the second call never asked for.
	 */
	const startNativeLinuxRecordingIfAvailable = async (
		recordMicrophone: boolean,
		countdownRunToken?: number,
		preparedRecordingId?: number | null,
	) => {
		// Out here so the `finally` sees it: a recorder not handed over to a take is discarded.
		let nativeWebcamRecorder: RecorderHandle | null = null;
		try {
			const platform = window.electronAPI.getPlatform();
			if (platform !== "linux") {
				return false;
			}

			const availability = await window.electronAPI.isNativeLinuxCaptureAvailable();
			if (!availability.success || !availability.available) {
				if (availability.reason === "unsupported-platform") {
					return false;
				}
				if (availability.reason === "missing-helper") {
					// The browser path still works, just without hardware encode,
					// cursor telemetry or a single picker. Falling back beats
					// refusing to record.
					console.warn("Native Linux capture helper is not available; using browser capture.");
					return false;
				}
				throw new Error(availability.error ?? "Native Linux capture is not available.");
			}

			if (!isCountdownRunActive(countdownRunToken)) {
				return true;
			}

			// Reuse the prepared recording's id, or the main process cannot match
			// the session it is holding to the recording being started and would
			// discard it — negotiating a second portal session, and raising a
			// second picker, for a grant it already had.
			const activeRecordingId = preparedRecordingId ?? Date.now();
			let nativeWebcamRecorderStartedAtMs: number | null = null;
			if (webcamEnabled) {
				await waitForWebcamReady();
				if (!isCountdownRunActive(countdownRunToken)) {
					return true;
				}
				// Linux compositor lacks beauty/avatar, so keep recording the baked stream.
				cameraLookSnapshot.current = null;
				if (webcamStream.current) {
					nativeWebcamRecorderStartedAtMs = performance.now();
					// See the identical comment in the macOS path: stream to disk so a long
					// take is never flattened into one ArrayBuffer at finalize (#253).
					nativeWebcamRecorder = createRecorderHandle(
						webcamStream.current,
						webcamRecorderOptions(webcamStream.current),
						webcamRecordingFileName(activeRecordingId),
					);
				} else {
					webcamAcquireId.current++;
					setWebcamEnabledState(false);
				}
			}

			const result = await window.electronAPI.startNativeLinuxRecording(
				buildNativeLinuxRecordingRequest({
					recordMicrophone,
					recordingId: activeRecordingId,
					systemAudioEnabled,
					microphoneDeviceName,
					cursorCaptureMode,
				}),
			);
			if (result.cancelled) {
				throw new RecordingStartCancelled();
			}
			if (!result.success || !result.recordingId) {
				throw new Error(result.error ?? "Native Linux capture failed.");
			}
			if (!isCountdownRunActive(countdownRunToken)) {
				await window.electronAPI.stopNativeLinuxRecording(true);
				// The main process already counted this take as started.
				await reportUnfinishedRecording(result.recordingId, true);
				return true;
			}

			// Resolved only after the helper's first encoded frame, so this is the
			// native recording's real t=0 in the same clock the webcam used above.
			const nativeRecordingConfirmedStartedAtMs = performance.now();
			recordingId.current = result.recordingId;
			nativeLinuxRecording.current = {
				recordingId: result.recordingId,
				finalizing: false,
				paused: false,
				webcamOffsetMs: webcamOffsetMsFrom(
					nativeWebcamRecorder,
					nativeWebcamRecorderStartedAtMs,
					nativeRecordingConfirmedStartedAtMs,
				),
			};
			webcamRecorder.current = nativeWebcamRecorder;
			nativeWebcamRecorder = null;
			accumulatedDurationMs.current = 0;
			segmentStartedAt.current = Date.now();
			allowAutoFinalize.current = true;
			setRecording(true);
			setPaused(false);
			setElapsedSeconds(0);
			return true;
		} catch (error) {
			if (!(error instanceof RecordingStartCancelled)) {
				console.error("Native Linux capture failed:", error);
			}
			throw error;
		} finally {
			if (nativeWebcamRecorder) discardUnstartedRecorder(nativeWebcamRecorder);
		}
	};

	return {
		startNativeWindowsRecordingIfAvailable,
		startNativeMacRecordingIfAvailable,
		startNativeLinuxRecordingIfAvailable,
	};
}
