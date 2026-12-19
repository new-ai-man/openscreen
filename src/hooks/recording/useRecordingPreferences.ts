import { useEffect, useState } from "react";
import type { CursorCaptureMode } from "@/lib/recordingSession";
import { canRecordMicrophone } from "@/utils/platformUtils";
import {
	DEFAULT_WEBCAM_QUALITY,
	type WebcamQualityId,
	webcamQualityFrom,
} from "../webcamCaptureTarget";
import { normalizeCountdownSeconds } from "./countdownOverlay";

/**
 * Recording preferences and input-device selection for the HUD / CLI record
 * windows, seeded from the main-process recording-prefs SSOT on mount.
 */
export function useRecordingPreferences() {
	const [microphoneEnabled, setMicrophoneEnabled] = useState(false);
	const [microphoneDeviceId, setMicrophoneDeviceId] = useState<string | undefined>(undefined);
	const [microphoneDeviceName, setMicrophoneDeviceName] = useState<string | undefined>(undefined);
	const [webcamDeviceId, setWebcamDeviceId] = useState<string | undefined>(undefined);
	const [webcamQuality, setWebcamQuality] = useState<WebcamQualityId>(DEFAULT_WEBCAM_QUALITY);
	const [webcamDeviceName, setWebcamDeviceName] = useState<string | undefined>(undefined);
	const [systemAudioEnabled, setSystemAudioEnabled] = useState(false);
	const [webcamEnabled, setWebcamEnabledState] = useState(false);
	const [cursorCaptureMode, setCursorCaptureMode] = useState<CursorCaptureMode>("editable-overlay");
	const [countdownSeconds, setCountdownSeconds] = useState(3);
	const [recordingPrefsLoaded, setRecordingPrefsLoaded] = useState(false);

	// Seed from the main-process recording-prefs SSOT on mount, so choices
	// made in the editor's Rec-mode stage (a different renderer window) carry
	// over instead of this hook silently reverting to its own hardcoded
	// defaults every time startNewRecording() switches to the HUD window.
	// Later saves from any window arrive on the same channel; applying every field
	// (including null devices) keeps a live HUD in step with them.
	useEffect(() => {
		let cancelled = false;
		let receivedNewerSnapshot = false;
		let appliedCameraSelection: {
			deviceId: string | undefined;
			deviceName: string | undefined;
		} | null = null;
		const applyPrefs = (prefs: {
			micEnabled: boolean;
			micDeviceId?: string | null;
			micDeviceName?: string | null;
			camEnabled: boolean;
			camDeviceId?: string | null;
			camDeviceName?: string | null;
			camQuality?: WebcamQualityId | null;
			systemAudioEnabled: boolean;
			cursorCaptureMode: CursorCaptureMode;
			countdownSeconds?: number;
		}) => {
			if (cancelled) return;
			// Not applied where a take cannot record the microphone (#700): it would ask
			// for the microphone, for a take that comes out without it.
			setMicrophoneEnabled(prefs.micEnabled && canRecordMicrophone());
			setMicrophoneDeviceId(prefs.micDeviceId ?? undefined);
			setMicrophoneDeviceName(prefs.micDeviceName ?? undefined);
			const isCliRecord =
				typeof window !== "undefined" &&
				new URLSearchParams(window.location.search).get("windowType") === "cli-record";
			if (!isCliRecord) {
				setWebcamEnabledState(prefs.camEnabled);
				const deviceId = prefs.camDeviceId ?? undefined;
				const deviceName = prefs.camDeviceName ?? undefined;
				// The HUD resolves a stored default (null) to a concrete device locally.
				// An audio-only save republishes that same null: applying it again would
				// reset the resolved device, stop its stream, and visibly blink the preview.
				const isHud =
					new URLSearchParams(window.location.search).get("windowType") === "hud-overlay";
				if (
					!isHud ||
					!appliedCameraSelection ||
					appliedCameraSelection.deviceId !== deviceId ||
					appliedCameraSelection.deviceName !== deviceName
				) {
					setWebcamDeviceId(deviceId);
					setWebcamDeviceName(deviceName);
					appliedCameraSelection = { deviceId, deviceName };
				}
			}
			setWebcamQuality(webcamQualityFrom(prefs.camQuality));
			setSystemAudioEnabled(prefs.systemAudioEnabled);
			setCursorCaptureMode(prefs.cursorCaptureMode);
			setCountdownSeconds(normalizeCountdownSeconds(prefs.countdownSeconds));
			setRecordingPrefsLoaded(true);
		};
		const stop = window.electronAPI?.onRecordingPrefsChanged?.((prefs) => {
			receivedNewerSnapshot = true;
			applyPrefs(prefs);
		});
		void window.electronAPI
			?.getRecordingPrefs?.()
			.then((prefs) => {
				if (cancelled || receivedNewerSnapshot) return;
				if (!prefs) {
					setRecordingPrefsLoaded(true);
					return;
				}
				applyPrefs(prefs);
			})
			.catch((err) => {
				// Bare ipcRenderer.invoke — rejects if the main handler throws. Falling
				// back to this hook's own defaults is acceptable; an unhandled rejection
				// on every HUD mount is not.
				console.warn("Failed to seed the recording prefs:", err);
				if (!cancelled && !receivedNewerSnapshot) setRecordingPrefsLoaded(true);
			});
		return () => {
			cancelled = true;
			stop?.();
		};
	}, []);

	return {
		microphoneEnabled,
		setMicrophoneEnabled,
		microphoneDeviceId,
		setMicrophoneDeviceId,
		microphoneDeviceName,
		setMicrophoneDeviceName,
		webcamDeviceId,
		setWebcamDeviceId,
		webcamQuality,
		setWebcamQuality,
		webcamDeviceName,
		setWebcamDeviceName,
		systemAudioEnabled,
		setSystemAudioEnabled,
		webcamEnabled,
		setWebcamEnabledState,
		cursorCaptureMode,
		setCursorCaptureMode,
		countdownSeconds,
		setCountdownSeconds,
		recordingPrefsLoaded,
	};
}
