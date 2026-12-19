import { nativeMicrophoneGain } from "@/lib/audioMix";
import type { NativeLinuxRecordingRequest } from "@/lib/nativeLinuxRecording";
import type { CursorCaptureMode } from "@/lib/recordingSession";
import { TARGET_FRAME_RATE } from "./constants";

export type NativeWindowsRecordingHandle = {
	recordingId: number;
	finalizing: boolean;
	paused: boolean;
	/**
	 * Milliseconds the renderer-recorded webcam clip started before the native
	 * screen helper confirmed recording (negative), `null` when no renderer
	 * webcam sidecar was recorded. The webcam sidecar captures the processed
	 * stream, so beauty/background/avatar are already baked into the clip.
	 */
	webcamOffsetMs: number | null;
};

export type NativeMacRecordingHandle = {
	recordingId: number;
	finalizing: boolean;
	paused: boolean;
	/**
	 * Milliseconds the browser-recorded webcam clip started before the native
	 * macOS helper confirmed its screen recording actually began (negative --
	 * the webcam MediaRecorder starts immediately in the renderer, but the
	 * ScreenCaptureKit helper needs to spawn a process and start capturing
	 * before its own recording truly starts). `null` if webcam wasn't
	 * recorded via the browser sidecar for this session.
	 */
	webcamOffsetMs: number | null;
};

export type NativeLinuxRecordingHandle = {
	recordingId: number;
	finalizing: boolean;
	paused: boolean;
	/**
	 * As on macOS: the webcam MediaRecorder starts immediately in the renderer,
	 * while the helper has to spawn, negotiate a portal session and WAIT FOR THE
	 * USER to answer a picker before its first frame exists. That last part makes
	 * the gap here unbounded rather than merely a process spawn, so trimming it
	 * matters more than it does on macOS. `null` when no webcam was recorded.
	 */
	webcamOffsetMs: number | null;
};

/**
 * The Linux helper request, built in ONE place because it is sent TWICE: once
 * to negotiate the portal before the countdown, once to start recording after
 * it. The two must describe the same capture — the session armed at the end
 * is the one negotiated at the start, so a divergence in audio or cursor
 * settings would record something the second call never asked for.
 *
 * No `source`: the ScreenCast portal raises its OWN picker and the compositor
 * decides what it hands over. No bitrate either: TARGET_WIDTH/HEIGHT are the
 * app's 4K ceiling, not the capture size — on Wayland nobody knows that until
 * the portal has negotiated it, and the user may well have picked a single
 * window. The helper derives it from the size it actually got.
 */
export function buildNativeLinuxRecordingRequest(params: {
	recordMicrophone: boolean;
	recordingId?: number;
	systemAudioEnabled: boolean;
	microphoneDeviceName: string | undefined;
	cursorCaptureMode: CursorCaptureMode;
}): NativeLinuxRecordingRequest {
	const {
		recordMicrophone,
		recordingId,
		systemAudioEnabled,
		microphoneDeviceName,
		cursorCaptureMode,
	} = params;
	return {
		...(recordingId === undefined ? {} : { recordingId }),
		video: {
			fps: TARGET_FRAME_RATE,
		},
		audio: {
			system: { enabled: systemAudioEnabled },
			microphone: {
				enabled: recordMicrophone,
				// The device LABEL, not the id. Chromium's deviceId is an opaque
				// per-origin hash that means nothing to PipeWire, whereas on a
				// PipeWire system the label IS the node's `node.description` — which
				// is what the helper matches against the graph it enumerates.
				// Sending nothing here is what made a user who picked their built-in
				// microphone get the empty headphone jack recorded, because the
				// helper then fell back to the session default source.
				...(microphoneDeviceName ? { deviceName: microphoneDeviceName } : {}),
				// Boosted only over system audio, like the Windows request above.
				gain: nativeMicrophoneGain(systemAudioEnabled),
			},
		},
		cursor: { mode: cursorCaptureMode },
	};
}
