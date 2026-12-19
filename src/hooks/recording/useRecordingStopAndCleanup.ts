import { type MutableRefObject, useEffect, useRef } from "react";
import type { RecorderHandle } from "../recorderHandle";
import { safeHideCountdownOverlay } from "./countdownOverlay";
import type {
	NativeLinuxRecordingHandle,
	NativeMacRecordingHandle,
	NativeWindowsRecordingHandle,
} from "./nativeSession";

type RecordingCleanupRefs = {
	screenRecorder: MutableRefObject<RecorderHandle | null>;
	webcamRecorder: MutableRefObject<RecorderHandle | null>;
	nativeWindowsRecording: MutableRefObject<NativeWindowsRecordingHandle | null>;
	nativeMacRecording: MutableRefObject<NativeMacRecordingHandle | null>;
	nativeLinuxRecording: MutableRefObject<NativeLinuxRecordingHandle | null>;
	recordingId: MutableRefObject<number>;
	allowAutoFinalize: MutableRefObject<boolean>;
	discardRecordingId: MutableRefObject<number | null>;
	restarting: MutableRefObject<boolean>;
	countdownRunId: MutableRefObject<number>;
};

type UseRecordingStopAndCleanupParams = {
	refs: RecordingCleanupRefs;
	getRecordingDurationMs: () => number;
	teardownMedia: () => void;
	finalizeRecording: (
		activeScreenRecorder: RecorderHandle,
		activeWebcamRecorder: RecorderHandle | null,
		duration: number,
		activeRecordingId: number,
	) => void;
	finalizeNativeWindowsRecording: (discard?: boolean) => Promise<boolean>;
	finalizeNativeMacRecording: (discard?: boolean) => Promise<boolean>;
	finalizeNativeLinuxRecording: (discard?: boolean) => Promise<boolean>;
};

export function useRecordingStopAndCleanup({
	refs,
	getRecordingDurationMs,
	teardownMedia,
	finalizeRecording,
	finalizeNativeWindowsRecording,
	finalizeNativeMacRecording,
	finalizeNativeLinuxRecording,
}: UseRecordingStopAndCleanupParams) {
	const {
		screenRecorder,
		webcamRecorder,
		nativeWindowsRecording,
		nativeMacRecording,
		nativeLinuxRecording,
		recordingId,
		allowAutoFinalize,
		discardRecordingId,
		restarting,
		countdownRunId,
	} = refs;

	const stopRecording = useRef(() => {
		if (nativeWindowsRecording.current) {
			void finalizeNativeWindowsRecording(false);
			return;
		}
		if (nativeMacRecording.current) {
			void finalizeNativeMacRecording(false);
			return;
		}
		if (nativeLinuxRecording.current) {
			void finalizeNativeLinuxRecording(false);
			return;
		}

		const activeScreenRecorder = screenRecorder.current;
		if (!activeScreenRecorder) {
			return;
		}

		const activeWebcamRecorder = webcamRecorder.current;
		const duration = getRecordingDurationMs();
		const activeRecordingId = recordingId.current;

		finalizeRecording(
			activeScreenRecorder,
			activeWebcamRecorder ?? null,
			duration,
			activeRecordingId,
		);

		if (
			activeScreenRecorder.recorder.state === "recording" ||
			activeScreenRecorder.recorder.state === "paused"
		) {
			try {
				activeScreenRecorder.recorder.stop();
			} catch {
				// Recorder may already be stopping.
			}
		}
		if (activeWebcamRecorder) {
			if (
				activeWebcamRecorder.recorder.state === "recording" ||
				activeWebcamRecorder.recorder.state === "paused"
			) {
				try {
					activeWebcamRecorder.recorder.stop();
				} catch {
					// Recorder may already be stopping.
				}
			}
		}
	});

	// biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable useRef objects owned by useScreenRecorder; depending on .current would retrigger the unmount cleanup.
	useEffect(() => {
		let cleanup: (() => void) | undefined;

		if (window.electronAPI?.onStopRecordingFromTray) {
			cleanup = window.electronAPI.onStopRecordingFromTray(() => {
				stopRecording.current();
			});
		}

		return () => {
			const activeRunId = countdownRunId.current;
			if (cleanup) cleanup();
			countdownRunId.current += 1;
			void safeHideCountdownOverlay(activeRunId);
			allowAutoFinalize.current = false;
			restarting.current = false;
			discardRecordingId.current = null;
			if (nativeWindowsRecording.current) {
				void finalizeNativeWindowsRecording(true);
			}
			if (nativeMacRecording.current) {
				void finalizeNativeMacRecording(true);
			}
			if (nativeLinuxRecording.current) {
				void finalizeNativeLinuxRecording(true);
			}

			if (
				screenRecorder.current?.recorder.state === "recording" ||
				screenRecorder.current?.recorder.state === "paused"
			) {
				try {
					screenRecorder.current.recorder.stop();
				} catch {
					// Ignore recorder teardown errors during cleanup.
				}
			}
			if (
				webcamRecorder.current?.recorder.state === "recording" ||
				webcamRecorder.current?.recorder.state === "paused"
			) {
				try {
					webcamRecorder.current.recorder.stop();
				} catch {
					// Ignore recorder teardown errors during cleanup.
				}
			}
			screenRecorder.current = null;
			webcamRecorder.current = null;
			teardownMedia();
		};
	}, [
		teardownMedia,
		finalizeNativeWindowsRecording,
		finalizeNativeMacRecording,
		finalizeNativeLinuxRecording,
	]);

	return stopRecording;
}
