import { fixWebmDuration } from "@fix-webm-duration/fix";
import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from "react";
import { toast } from "sonner";
import type { useScopedT } from "@/contexts/I18nContext";
import type { CameraLook } from "@/lib/cameraLook";
import type { CursorCaptureMode, RecordedVideoAssetInput } from "@/lib/recordingSession";
import type { RecorderHandle } from "../recorderHandle";
import { screenRecordingFileName, webcamRecordingFileName } from "./constants";
import type {
	NativeLinuxRecordingHandle,
	NativeMacRecordingHandle,
	NativeWindowsRecordingHandle,
} from "./nativeSession";
import { effectiveBrowserCursorMode } from "./recorderFormat";
import { prewarmLocalSttForRecording, reportUnfinishedRecording } from "./sessionLifecycle";
import { finalizeWebcamAsset, webcamDurationForFinalize } from "./webcamAsset";

type RecordingFinalizerRefs = {
	screenRecorder: MutableRefObject<RecorderHandle | null>;
	webcamRecorder: MutableRefObject<RecorderHandle | null>;
	nativeWindowsRecording: MutableRefObject<NativeWindowsRecordingHandle | null>;
	nativeMacRecording: MutableRefObject<NativeMacRecordingHandle | null>;
	nativeLinuxRecording: MutableRefObject<NativeLinuxRecordingHandle | null>;
	cameraLookSnapshot: MutableRefObject<CameraLook | null>;
	accumulatedDurationMs: MutableRefObject<number>;
	segmentStartedAt: MutableRefObject<number | null>;
	finalizingRecordingId: MutableRefObject<number | null>;
	discardRecordingId: MutableRefObject<number | null>;
};

type UseRecordingFinalizersParams = {
	refs: RecordingFinalizerRefs;
	cursorCaptureMode: CursorCaptureMode;
	getRecordingDurationMs: () => number;
	teardownMedia: () => void;
	tRef: MutableRefObject<ReturnType<typeof useScopedT>>;
	setSaving: Dispatch<SetStateAction<boolean>>;
	setRecording: Dispatch<SetStateAction<boolean>>;
	setPaused: Dispatch<SetStateAction<boolean>>;
	setElapsedSeconds: Dispatch<SetStateAction<number>>;
};

export function useRecordingFinalizers({
	refs,
	cursorCaptureMode,
	getRecordingDurationMs,
	teardownMedia,
	tRef,
	setSaving,
	setRecording,
	setPaused,
	setElapsedSeconds,
}: UseRecordingFinalizersParams) {
	const {
		screenRecorder,
		webcamRecorder,
		nativeWindowsRecording,
		nativeMacRecording,
		nativeLinuxRecording,
		cameraLookSnapshot,
		accumulatedDurationMs,
		segmentStartedAt,
		finalizingRecordingId,
		discardRecordingId,
	} = refs;

	// biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable useRef objects owned by useScreenRecorder and must not retrigger these callbacks.
	const finalizeRecording = useCallback(
		(
			activeScreenRecorder: RecorderHandle,
			activeWebcamRecorder: RecorderHandle | null,
			duration: number,
			activeRecordingId: number,
		) => {
			if (finalizingRecordingId.current === activeRecordingId) {
				return;
			}
			finalizingRecordingId.current = activeRecordingId;
			// Only show the "Saving…" spinner for genuine saves — not for cancel/restart
			// flows where discardRecordingId has already been set.
			const isDiscarded = discardRecordingId.current === activeRecordingId;
			if (!isDiscarded) {
				setSaving(true);
			}

			if (screenRecorder.current === activeScreenRecorder) {
				screenRecorder.current = null;
			}
			if (activeWebcamRecorder && webcamRecorder.current === activeWebcamRecorder) {
				webcamRecorder.current = null;
			}

			teardownMedia();
			setRecording(false);
			setPaused(false);
			setElapsedSeconds(0);
			accumulatedDurationMs.current = 0;
			segmentStartedAt.current = null;
			window.electronAPI?.setRecordingState(false);

			void (async () => {
				// Each disk stream must end up either saved or explicitly discarded.
				// store-recorded-session finalizes the streams included in a successful
				// save; the finally block discards everything else.
				let storeSucceeded = false;
				let handedOver = false;
				let webcamIncludedInSave = false;
				try {
					const screenBlob = await activeScreenRecorder.recordedBlobPromise;
					if (discardRecordingId.current === activeRecordingId) {
						window.electronAPI?.discardCursorTelemetry(activeRecordingId);
						return;
					}
					// When streaming succeeded the blob is empty; the data is already on disk.
					if (!activeScreenRecorder.isStreaming() && screenBlob.size === 0) {
						return;
					}

					const screenFileName = screenRecordingFileName(activeRecordingId);
					const webcamFileName = webcamRecordingFileName(activeRecordingId);

					// Only fix duration / convert to ArrayBuffer for in-memory data;
					// streamed recordings are patched on disk by the main process.
					let screenVideoData: ArrayBuffer = new ArrayBuffer(0);
					if (!activeScreenRecorder.isStreaming() && screenBlob.size > 0) {
						const fixedScreenBlob = await fixWebmDuration(screenBlob, duration);
						screenVideoData = await fixedScreenBlob.arrayBuffer();
					}

					let webcamVideoData: ArrayBuffer | undefined;
					if (activeWebcamRecorder) {
						const webcamBlob = await activeWebcamRecorder.recordedBlobPromise.catch(() => null);
						if (!activeWebcamRecorder.isStreaming() && webcamBlob && webcamBlob.size > 0) {
							const fixedWebcamBlob = await fixWebmDuration(webcamBlob, duration);
							webcamVideoData = await fixedWebcamBlob.arrayBuffer();
						} else if (activeWebcamRecorder.isStreaming()) {
							webcamVideoData = new ArrayBuffer(0);
						}
					}
					webcamIncludedInSave = webcamVideoData !== undefined;

					const result = await window.electronAPI.storeRecordedSession({
						screen: {
							videoData: screenVideoData,
							fileName: screenFileName,
						},
						webcam:
							webcamVideoData !== undefined
								? { videoData: webcamVideoData, fileName: webcamFileName }
								: undefined,
						...(webcamVideoData !== undefined && cameraLookSnapshot.current
							? { cameraLook: cameraLookSnapshot.current }
							: {}),
						createdAt: activeRecordingId,
						// What this take actually did, not what was requested. Only the browser
						// pipeline reaches this finalizer (stopRecording returns earlier for all
						// three native paths), and off win32 it cannot exclude the system cursor
						// — so the mode reported to the main process was forced to "system" and
						// the stored metadata has to agree. It is user-visible: `openscreen
						// project show` prints it.
						cursorCaptureMode: effectiveBrowserCursorMode(
							window.electronAPI.getPlatform(),
							cursorCaptureMode,
						),
						durationMs: duration,
					});

					if (!result.success) {
						console.error("Failed to store recording session:", result.message);
						return;
					}
					// store-recorded-session has flushed and closed the saved streams.
					storeSucceeded = true;

					if (result.session) {
						await window.electronAPI.setCurrentRecordingSession(result.session);
						prewarmLocalSttForRecording();
					} else if (result.path) {
						await window.electronAPI.setCurrentVideoPath(result.path);
					}

					await window.electronAPI.switchToEditor();
					handedOver = true;
				} catch (error) {
					console.error("Error saving recording:", error);
				} finally {
					if (!handedOver)
						await reportUnfinishedRecording(
							activeRecordingId,
							discardRecordingId.current === activeRecordingId,
						);
					// Discard any recorder whose data wasn't part of a successful save (discarded
					// run, failed save, or a webcam whose disk write failed while the screen still
					// saved) so no stream or partial file is left open or orphaned.
					if (!storeSucceeded) {
						await activeScreenRecorder.discard().catch(() => undefined);
					}
					if (activeWebcamRecorder && !(storeSucceeded && webcamIncludedInSave)) {
						await activeWebcamRecorder.discard().catch(() => undefined);
					}
					if (finalizingRecordingId.current === activeRecordingId) {
						finalizingRecordingId.current = null;
					}
					if (discardRecordingId.current === activeRecordingId) {
						discardRecordingId.current = null;
					}
					cameraLookSnapshot.current = null;
					setSaving(false);
				}
			})();
		},
		[cursorCaptureMode, teardownMedia],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable useRef objects owned by useScreenRecorder and must not retrigger these callbacks.
	const finalizeNativeWindowsRecording = useCallback(
		async (discard = false) => {
			const activeNativeRecording = nativeWindowsRecording.current;
			if (!activeNativeRecording || activeNativeRecording.finalizing) {
				return false;
			}

			activeNativeRecording.finalizing = true;
			if (!discard) {
				setSaving(true);
			}
			const duration = Math.max(0, getRecordingDurationMs());
			const activeWebcamRecorder = webcamRecorder.current;
			if (activeWebcamRecorder && webcamRecorder.current === activeWebcamRecorder) {
				webcamRecorder.current = null;
			}
			// Same accounting as the macOS/Linux sidecars: the renderer MediaRecorder
			// starts before the native screen helper confirms its t=0, so the clip is
			// longer by that head start and its duration must include it.
			const webcamDurationMs = webcamDurationForFinalize(
				duration,
				activeNativeRecording.webcamOffsetMs,
			);
			const webcamFileName = webcamRecordingFileName(activeNativeRecording.recordingId);
			const webcamResultPromise: Promise<{
				asset?: RecordedVideoAssetInput;
				error?: string;
			}> = activeWebcamRecorder
				? finalizeWebcamAsset(activeWebcamRecorder, webcamFileName, webcamDurationMs, "Windows")
				: Promise.resolve({});

			const clearNativeRecordingState = () => {
				nativeWindowsRecording.current = null;
				setRecording(false);
				setPaused(false);
				setElapsedSeconds(0);
				accumulatedDurationMs.current = 0;
				segmentStartedAt.current = null;
			};

			let webcamSaved = false;
			let handedOver = false;
			try {
				const result = await window.electronAPI.stopNativeWindowsRecording(discard);
				const webcamResult = await webcamResultPromise;
				if (discard || result.discarded) {
					clearNativeRecordingState();
					return true;
				}
				if (!result.success) {
					console.error("Failed to stop native Windows recording:", result.error);
					toast.error(result.error ?? "Failed to stop native Windows recording");
					// Clear anyway. The main process releases its helper handle
					// unconditionally, so holding on here left the two sides
					// disagreeing about whether anything was recording (issue #252).
					clearNativeRecordingState();
					return true;
				}

				// The request disables the helper's own webcam capture, so the window
				// capture owns only screen/audio and the processed renderer stream is
				// attached as a sidecar. Every camera effect visible in the preview is
				// therefore already in this clip.
				if (webcamResult.asset && result.path) {
					const attachResult = await window.electronAPI.attachNativeWindowsWebcamRecording({
						screenVideoPath: result.path,
						recordingId: activeNativeRecording.recordingId,
						webcam: webcamResult.asset,
						cursorCaptureMode: result.session?.cursorCaptureMode ?? cursorCaptureMode,
						durationMs: webcamDurationMs,
						...(typeof activeNativeRecording.webcamOffsetMs === "number"
							? { webcamOffsetMs: activeNativeRecording.webcamOffsetMs }
							: {}),
					});
					if (attachResult.success) {
						result.session = attachResult.session;
						webcamSaved = true;
					} else {
						console.error("Failed to attach native Windows webcam recording:", attachResult.error);
						toast.error(attachResult.error ?? "Failed to store webcam recording");
					}
				} else if (webcamResult.error) {
					// The screen recording still saves, so without this the editor just
					// opens with the camera missing and nothing said about it (#253).
					toast.error(`Webcam not saved (${webcamResult.error}). The screen recording was kept.`);
				}

				clearNativeRecordingState();
				// The other way a camera goes missing, and the quieter one: the device
				// opened, so nothing warned at start, but it never produced a frame and
				// the file it left behind was empty. Say so before the editor opens
				// without a camera and leaves the user to work out why. Through `tRef`
				// because this callback has to stay referentially stable — see the ref's
				// own comment.
				if (result.webcamDropped) {
					toast.error(tRef.current("recording.cameraCaptureUnavailable"));
				}
				if (result.session) {
					await window.electronAPI.setCurrentRecordingSession(result.session);
					prewarmLocalSttForRecording();
				} else if (result.path) {
					await window.electronAPI.setCurrentVideoPath(result.path);
				}

				await window.electronAPI.switchToEditor();
				handedOver = true;
				return true;
			} catch (error) {
				console.error("Error saving native Windows recording:", error);
				toast.error(
					error instanceof Error ? error.message : "Failed to save native Windows recording",
				);
				clearNativeRecordingState();
				return true;
			} finally {
				if (!handedOver)
					await reportUnfinishedRecording(activeNativeRecording.recordingId, discard);
				if (activeWebcamRecorder && !webcamSaved) {
					await activeWebcamRecorder.discard().catch(() => undefined);
				}
				if (discardRecordingId.current === activeNativeRecording.recordingId) {
					discardRecordingId.current = null;
				}
				setSaving(false);
			}
		},
		[cursorCaptureMode, getRecordingDurationMs],
	);

	// biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable useRef objects owned by useScreenRecorder and must not retrigger these callbacks.
	const finalizeNativeMacRecording = useCallback(
		async (discard = false) => {
			const activeNativeRecording = nativeMacRecording.current;
			if (!activeNativeRecording || activeNativeRecording.finalizing) {
				return false;
			}

			activeNativeRecording.finalizing = true;
			if (!discard) {
				setSaving(true);
			}
			const duration = Math.max(0, getRecordingDurationMs());
			const activeWebcamRecorder = webcamRecorder.current;
			if (activeWebcamRecorder && webcamRecorder.current === activeWebcamRecorder) {
				webcamRecorder.current = null;
			}
			// The webcam MediaRecorder started before the native recording did (see
			// webcamOffsetMs on NativeMacRecordingHandle), so its real content is
			// longer than the screen's active `duration` by that same head start.
			// Patching the WebM's declared duration to the screen's shorter duration
			// would make that extra leading footage unseekable in a standard <video>
			// element (which trusts the container's declared duration/seek range) --
			// exactly the footage the editor needs to skip into to compensate for
			// webcamOffsetMs, so it must stay reachable.
			const webcamDurationMs = webcamDurationForFinalize(
				duration,
				activeNativeRecording.webcamOffsetMs,
			);
			const webcamFileName = webcamRecordingFileName(activeNativeRecording.recordingId);
			const webcamResultPromise: Promise<{
				asset?: RecordedVideoAssetInput;
				error?: string;
			}> = activeWebcamRecorder
				? finalizeWebcamAsset(activeWebcamRecorder, webcamFileName, webcamDurationMs, "macOS")
				: Promise.resolve({});

			const clearNativeRecordingState = () => {
				nativeMacRecording.current = null;
				cameraLookSnapshot.current = null;
				setRecording(false);
				setPaused(false);
				setElapsedSeconds(0);
				accumulatedDurationMs.current = 0;
				segmentStartedAt.current = null;
			};

			let webcamSaved = false;
			let handedOver = false;
			try {
				const result = await window.electronAPI.stopNativeMacRecording(discard);
				const webcamResult = await webcamResultPromise;
				if (discard || result.discarded) {
					clearNativeRecordingState();
					return true;
				}
				if (!result.success) {
					console.error("Failed to stop native macOS recording:", result.error);
					toast.error(result.error ?? "Failed to stop native macOS recording");
					// See the Windows finalizer: the main process has already
					// released its helper handle, so keeping ours leaves the HUD
					// stuck in a recording state the app can never be stopped out
					// of (issue #252).
					clearNativeRecordingState();
					return true;
				}

				if (webcamResult.asset && result.path) {
					const attachResult = await window.electronAPI.attachNativeMacWebcamRecording({
						screenVideoPath: result.path,
						recordingId: activeNativeRecording.recordingId,
						webcam: webcamResult.asset,
						cursorCaptureMode,
						durationMs: webcamDurationMs,
						...(typeof activeNativeRecording.webcamOffsetMs === "number"
							? { webcamOffsetMs: activeNativeRecording.webcamOffsetMs }
							: {}),
						...(cameraLookSnapshot.current ? { cameraLook: cameraLookSnapshot.current } : {}),
					});
					if (attachResult.success) {
						result.session = attachResult.session;
						webcamSaved = true;
					} else {
						console.error("Failed to attach native macOS webcam recording:", attachResult.error);
						toast.error(attachResult.error ?? "Failed to store webcam recording");
					}
				} else if (webcamResult.error) {
					// The screen recording still saves, so without this the editor just
					// opens with the camera missing and nothing said about it (#253).
					toast.error(`Webcam not saved (${webcamResult.error}). The screen recording was kept.`);
				}

				clearNativeRecordingState();
				if (result.session) {
					await window.electronAPI.setCurrentRecordingSession(result.session);
					prewarmLocalSttForRecording();
				} else if (result.path) {
					await window.electronAPI.setCurrentVideoPath(result.path);
				}

				await window.electronAPI.switchToEditor();
				handedOver = true;
				return true;
			} catch (error) {
				console.error("Error saving native macOS recording:", error);
				toast.error(
					error instanceof Error ? error.message : "Failed to save native macOS recording",
				);
				clearNativeRecordingState();
				return true;
			} finally {
				if (!handedOver)
					await reportUnfinishedRecording(activeNativeRecording.recordingId, discard);
				// A webcam stream that wasn't folded into a saved session has to be closed
				// and its partial file removed, or a discarded or failed take orphans a
				// half-written .webm now that the bytes go to disk as they arrive.
				if (activeWebcamRecorder && !webcamSaved) {
					await activeWebcamRecorder.discard().catch(() => undefined);
				}
				if (discardRecordingId.current === activeNativeRecording.recordingId) {
					discardRecordingId.current = null;
				}
				setSaving(false);
			}
		},
		[cursorCaptureMode, getRecordingDurationMs],
	);

	/**
	 * The Linux twin of `finalizeNativeMacRecording`. Same shape, because the two
	 * platforms make the same split: helper owns screen and audio, renderer owns
	 * the webcam, and the two are reconciled here.
	 */
	// biome-ignore lint/correctness/useExhaustiveDependencies: refs are stable useRef objects owned by useScreenRecorder and must not retrigger these callbacks.
	const finalizeNativeLinuxRecording = useCallback(
		async (discard = false) => {
			const activeNativeRecording = nativeLinuxRecording.current;
			if (!activeNativeRecording || activeNativeRecording.finalizing) {
				return false;
			}

			activeNativeRecording.finalizing = true;
			if (!discard) {
				setSaving(true);
			}
			const duration = Math.max(0, getRecordingDurationMs());
			const activeWebcamRecorder = webcamRecorder.current;
			if (activeWebcamRecorder && webcamRecorder.current === activeWebcamRecorder) {
				webcamRecorder.current = null;
			}
			// See the identical comment in finalizeNativeMacRecording: the
			// leading footage recorded while the portal picker was up must
			// stay seekable, so the declared duration includes it.
			const webcamDurationMs = webcamDurationForFinalize(
				duration,
				activeNativeRecording.webcamOffsetMs,
			);
			const webcamFileName = webcamRecordingFileName(activeNativeRecording.recordingId);
			const webcamResultPromise: Promise<{
				asset?: RecordedVideoAssetInput;
				error?: string;
			}> = activeWebcamRecorder
				? finalizeWebcamAsset(activeWebcamRecorder, webcamFileName, webcamDurationMs, "Linux")
				: Promise.resolve({});

			const clearNativeRecordingState = () => {
				nativeLinuxRecording.current = null;
				setRecording(false);
				setPaused(false);
				setElapsedSeconds(0);
				accumulatedDurationMs.current = 0;
				segmentStartedAt.current = null;
			};

			let webcamSaved = false;
			let handedOver = false;
			try {
				const result = await window.electronAPI.stopNativeLinuxRecording(discard);
				const webcamResult = await webcamResultPromise;
				if (discard || result.discarded) {
					clearNativeRecordingState();
					return true;
				}
				if (!result.success) {
					console.error("Failed to stop native Linux recording:", result.error);
					toast.error(result.error ?? "Failed to stop native Linux recording");
					// See the Windows finalizer: the main process has already
					// released its helper handle, so keeping ours leaves the HUD
					// stuck in a recording state the app can never be stopped out
					// of (issue #252).
					clearNativeRecordingState();
					return true;
				}

				if (webcamResult.asset && result.path) {
					const attachResult = await window.electronAPI.attachNativeLinuxWebcamRecording({
						screenVideoPath: result.path,
						recordingId: activeNativeRecording.recordingId,
						webcam: webcamResult.asset,
						// The mode main stored for the take, not the one asked for: a portal
						// without EMBEDDED turns "system" into "editable-overlay" (#1357).
						// This callback is also reached through the first render's
						// stopRecording closure, so its own cursorCaptureMode is stale.
						cursorCaptureMode: result.session?.cursorCaptureMode ?? cursorCaptureMode,
						durationMs: webcamDurationMs,
						...(typeof activeNativeRecording.webcamOffsetMs === "number"
							? { webcamOffsetMs: activeNativeRecording.webcamOffsetMs }
							: {}),
					});
					if (attachResult.success) {
						result.session = attachResult.session;
						webcamSaved = true;
					} else {
						console.error("Failed to attach native Linux webcam recording:", attachResult.error);
						toast.error(attachResult.error ?? "Failed to store webcam recording");
					}
				} else if (webcamResult.error) {
					// The screen recording still saves, so without this the editor just
					// opens with the camera missing and nothing said about it (#253).
					toast.error(`Webcam not saved (${webcamResult.error}). The screen recording was kept.`);
				}

				clearNativeRecordingState();
				if (result.session) {
					await window.electronAPI.setCurrentRecordingSession(result.session);
					prewarmLocalSttForRecording();
				} else if (result.path) {
					await window.electronAPI.setCurrentVideoPath(result.path);
				}

				await window.electronAPI.switchToEditor();
				handedOver = true;
				return true;
			} catch (error) {
				console.error("Error saving native Linux recording:", error);
				toast.error(
					error instanceof Error ? error.message : "Failed to save native Linux recording",
				);
				clearNativeRecordingState();
				return true;
			} finally {
				if (!handedOver)
					await reportUnfinishedRecording(activeNativeRecording.recordingId, discard);
				// A webcam stream that wasn't folded into a saved session has to be closed
				// and its partial file removed, or a discarded or failed take orphans a
				// half-written .webm now that the bytes go to disk as they arrive.
				if (activeWebcamRecorder && !webcamSaved) {
					await activeWebcamRecorder.discard().catch(() => undefined);
				}
				if (discardRecordingId.current === activeNativeRecording.recordingId) {
					discardRecordingId.current = null;
				}
				setSaving(false);
			}
		},
		[cursorCaptureMode, getRecordingDurationMs],
	);

	return {
		finalizeRecording,
		finalizeNativeWindowsRecording,
		finalizeNativeMacRecording,
		finalizeNativeLinuxRecording,
	};
}
