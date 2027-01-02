import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { mixAudioTracks } from "@/lib/audioMix";
import { canTurnCameraOn } from "@/lib/cameraAvailability";
import { type CameraLook, cameraLookFromRecordingPrefs } from "@/lib/cameraLook";
import { shouldRecordMicrophone } from "@/lib/microphoneAvailability";
import type { NativeMacPresenterOverlayState } from "@/lib/nativeMacRecording";
import type { CursorCaptureMode } from "@/lib/recordingSession";
import { saveUserPreferences } from "@/lib/userPreferences";
import { createRecorderHandle, type RecorderHandle } from "./recorderHandle";
import {
	AUDIO_BITRATE_SYSTEM,
	AUDIO_BITRATE_VOICE,
	BITS_PER_MEGABIT,
	CHROME_MEDIA_SOURCE,
	CODEC_ALIGNMENT,
	DEFAULT_HEIGHT,
	DEFAULT_WIDTH,
	MIN_FRAME_RATE,
	screenRecordingFileName,
	TARGET_FRAME_RATE,
	TARGET_HEIGHT,
	TARGET_WIDTH,
	webcamRecordingFileName,
} from "./recording/constants";
import {
	type NativeLinuxRecordingHandle,
	type NativeMacRecordingHandle,
	type NativeWindowsRecordingHandle,
} from "./recording/nativeSession";
import {
	computeBitrate,
	effectiveBrowserCursorMode,
	selectMimeType,
	webcamRecorderOptions,
} from "./recording/recorderFormat";
import {
	discardUnstartedRecorder,
	RecordingStartCancelled,
	type RecordingStartOutcome,
} from "./recording/sessionLifecycle";
import { useNativeRecordingStarts } from "./recording/useNativeRecordingStarts";
import { useRecordCountdown } from "./recording/useRecordCountdown";
import { useRecordingControls } from "./recording/useRecordingControls";
import { useRecordingFinalizers } from "./recording/useRecordingFinalizers";
import { useRecordingPreferences } from "./recording/useRecordingPreferences";
import { useRecordingStopAndCleanup } from "./recording/useRecordingStopAndCleanup";
import { useWebcamAcquisition } from "./recording/useWebcamAcquisition";
import { isVoiceoverRecordingMode } from "./recording/voiceoverRecordingMode";
import type { WebcamQualityId } from "./webcamCaptureTarget";
import { webcamDeviceIdentityFrom } from "./webcamDeviceIdentity";

export type { RecordingStartOutcome } from "./recording/sessionLifecycle";
export {
	finalizeWebcamAsset,
	isRecoverableWebcamConstraintError,
	webcamOffsetMsFrom,
} from "./recording/webcamAsset";

type UseScreenRecorderReturn = {
	webcamPreviewStream: MediaStream | null;
	recording: boolean;
	paused: boolean;
	saving: boolean;
	elapsedSeconds: number;
	toggleRecording: () => void;
	/** Starts recording with no countdown overlay. Used by the headless CLI runner. */
	startRecordingImmediately: () => Promise<RecordingStartOutcome>;
	togglePaused: () => void;
	canPauseRecording: boolean;
	restartRecording: () => void;
	cancelRecording: () => void;
	microphoneEnabled: boolean;
	setMicrophoneEnabled: (enabled: boolean) => void;
	microphoneDeviceId: string | undefined;
	setMicrophoneDeviceId: (deviceId: string | undefined) => void;
	microphoneDeviceName: string | undefined;
	setMicrophoneDeviceName: (deviceName: string | undefined) => void;
	webcamDeviceId: string | undefined;
	setWebcamDeviceId: (deviceId: string | undefined) => void;
	webcamQuality: WebcamQualityId;
	setWebcamQuality: (quality: WebcamQualityId) => void;
	webcamDeviceName: string | undefined;
	setWebcamDeviceName: (deviceName: string | undefined) => void;
	systemAudioEnabled: boolean;
	setSystemAudioEnabled: (enabled: boolean) => void;
	webcamEnabled: boolean;
	setWebcamEnabled: (enabled: boolean) => Promise<boolean>;
	cursorCaptureMode: CursorCaptureMode;
	setCursorCaptureMode: (mode: CursorCaptureMode) => void;
	presenterOverlay: NativeMacPresenterOverlayState | null;
	softwareEncoderFallbackNoticeVisible: boolean;
	dismissSoftwareEncoderFallbackNotice: (dontShowAgain?: boolean) => void;
	recordingPrefsLoaded: boolean;
};

export function useScreenRecorder(): UseScreenRecorderReturn {
	const t = useScopedT("editor");
	const tLaunch = useScopedT("launch");
	/**
	 * `t` through a ref, for the callbacks that must not be rebuilt when it
	 * changes identity.
	 *
	 * `finalizeNativeWindowsRecording` is one of them: it sits in the dependency
	 * array of the unmount effect below, whose cleanup bumps `countdownRunId` and
	 * discards any native recording in flight. Recreating that callback therefore
	 * re-runs the effect, and its cleanup silently cancels the countdown a
	 * recording is starting from — the take never begins, with nothing logged.
	 */
	const tRef = useRef(t);
	// In an effect, not during render: a render React discards still leaves a ref
	// written there, and a later recording error would then be worded by a UI that
	// never reached the screen.
	useEffect(() => {
		tRef.current = t;
	}, [t]);
	useEffect(() => {
		return window.electronAPI?.onNativeMacSystemAudioUnavailable?.(() => {
			toast.warning(tRef.current("recording.systemAudioUnavailable"));
		});
	}, []);
	const [recording, setRecording] = useState(false);
	const [paused, setPaused] = useState(false);
	const [saving, setSaving] = useState(false);
	const [elapsedSeconds, setElapsedSeconds] = useState(0);
	const {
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
		recordingPrefsLoaded,
	} = useRecordingPreferences();
	const [softwareEncoderFallbackNoticeVisible, setSoftwareEncoderFallbackNoticeVisible] =
		useState(false);

	const screenRecorder = useRef<RecorderHandle | null>(null);
	const webcamRecorder = useRef<RecorderHandle | null>(null);
	const nativeWindowsRecording = useRef<NativeWindowsRecordingHandle | null>(null);
	const nativeMacRecording = useRef<NativeMacRecordingHandle | null>(null);
	const startingNativeMacRecordingId = useRef<number | null>(null);
	const [presenterOverlay, setPresenterOverlay] = useState<NativeMacPresenterOverlayState | null>(
		null,
	);
	useEffect(
		() =>
			window.electronAPI?.onNativeMacPresenterOverlayChanged?.((event) => {
				const id = nativeMacRecording.current?.recordingId ?? startingNativeMacRecordingId.current;
				if (id !== event.recordingId) return;
				setPresenterOverlay({ active: event.active, cameraInterrupted: event.cameraInterrupted });
			}),
		[],
	);
	const nativeLinuxRecording = useRef<NativeLinuxRecordingHandle | null>(null);
	const stream = useRef<MediaStream | null>(null);
	const screenStream = useRef<MediaStream | null>(null);
	const microphoneStream = useRef<MediaStream | null>(null);
	/** Native getUserMedia camera stream, recorded raw and shown as-is in previews. */
	const webcamStream = useRef<MediaStream | null>(null);
	/** Same native stream, kept for device identity lookups. */
	const webcamRawStream = useRef<MediaStream | null>(null);
	/** Take-start look for a raw recording, replayed non-destructively by the editor. */
	const cameraLookSnapshot = useRef<CameraLook | null>(null);
	const [webcamPreviewStream, setWebcamPreviewStream] = useState<MediaStream | null>(null);
	const mixingContext = useRef<AudioContext | null>(null);
	const recordingId = useRef<number>(0);
	const accumulatedDurationMs = useRef(0);
	const segmentStartedAt = useRef<number | null>(null);
	const finalizingRecordingId = useRef<number | null>(null);
	const allowAutoFinalize = useRef(false);
	const discardRecordingId = useRef<number | null>(null);
	const restarting = useRef(false);
	const countdownRunId = useRef(0);
	/**
	 * Held from the press until the countdown shows. Neither `countdownActive` nor
	 * `recording` is set before then, and on Linux the portal's picker is up for that
	 * whole wait: a second press raised a second picker, whose prepare threw away the
	 * grant the user had just given the first (#1340).
	 */
	const [countdownActive, setCountdownActive] = useState(false);
	const webcamReady = useRef(false);
	const webcamAcquireId = useRef(0);
	const canPauseRecording =
		recording &&
		Boolean(
			(nativeWindowsRecording.current && !nativeWindowsRecording.current.finalizing) ||
				(nativeMacRecording.current && !nativeMacRecording.current.finalizing) ||
				(nativeLinuxRecording.current && !nativeLinuxRecording.current.finalizing) ||
				(screenRecorder.current && screenRecorder.current.recorder.state !== "inactive"),
		);

	const getRecordingDurationMs = useCallback(() => {
		const segmentDuration =
			segmentStartedAt.current === null ? 0 : Date.now() - segmentStartedAt.current;
		return accumulatedDurationMs.current + segmentDuration;
	}, []);

	/**
	 * Recorder options for a webcam sidecar.
	 *
	 * The bitrate comes from the camera's own frame, never from the screen
	 * recording. Repeated inline at each call site, that rule held in two of the
	 * three and left the browser pipeline encoding a 2160p camera at the
	 * monitor's rate, capped well below what the frame needs.
	 */
	const teardownMedia = useCallback(() => {
		if (stream.current) {
			stream.current.getTracks().forEach((track) => track.stop());
			stream.current = null;
		}
		if (screenStream.current) {
			screenStream.current.getTracks().forEach((track) => track.stop());
			screenStream.current = null;
		}
		if (microphoneStream.current) {
			microphoneStream.current.getTracks().forEach((track) => track.stop());
			microphoneStream.current = null;
		}
		if (mixingContext.current) {
			mixingContext.current.close().catch(() => {
				// Ignore close errors during recorder teardown.
			});
			mixingContext.current = null;
		}
	}, []);

	/**
	 * The camera to name in a native capture request. See
	 * `webcamDeviceIdentityFrom` for why it is read off the live track rather than
	 * off this hook's two separate pieces of state.
	 */
	const readWebcamDeviceIdentity = useCallback(
		() => webcamDeviceIdentityFrom(webcamRawStream.current, webcamDeviceId, webcamDeviceName),
		[webcamDeviceId, webcamDeviceName],
	);

	/**
	 * Record the camera stream as the system delivers it, and save the recording look
	 * alongside the take so the editor applies beauty/background non-destructively.
	 * Recording-time processing is intentionally gone: the HUD shows the native
	 * camera picture, and every stylistic change happens in the editor.
	 */
	const pickWebcamTake = useCallback(async () => {
		const raw = webcamRawStream.current ?? webcamStream.current;
		if (!raw) return null;
		const prefs = window.electronAPI.getRecordingPrefs
			? await window.electronAPI.getRecordingPrefs().catch(() => null)
			: null;
		return { stream: raw, look: prefs ? cameraLookFromRecordingPrefs(prefs) : null };
	}, []);

	const setWebcamEnabled = useCallback(
		async (enabled: boolean) => {
			if (!enabled) {
				setWebcamEnabledState(false);
				return true;
			}

			if (!(await canTurnCameraOn(t))) {
				return false;
			}

			setWebcamEnabledState(true);
			return true;
		},
		[t, setWebcamEnabledState],
	);

	useWebcamAcquisition({
		webcamEnabled,
		webcamDeviceId,
		webcamDeviceName,
		webcamQuality,
		t,
		setWebcamEnabledState,
		setWebcamPreviewStream,
		refs: {
			webcamAcquireId,
			webcamReady,
			webcamRawStream,
			webcamStream,
			restarting,
		},
	});

	const {
		finalizeRecording,
		finalizeNativeWindowsRecording,
		finalizeNativeMacRecording,
		finalizeNativeLinuxRecording,
	} = useRecordingFinalizers({
		refs: {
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
		},
		cursorCaptureMode,
		getRecordingDurationMs,
		teardownMedia,
		tRef,
		setSaving,
		setRecording,
		setPaused,
		setElapsedSeconds,
	});

	const stopRecording = useRecordingStopAndCleanup({
		refs: {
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
		},
		getRecordingDurationMs,
		teardownMedia,
		finalizeRecording,
		finalizeNativeWindowsRecording,
		finalizeNativeMacRecording,
		finalizeNativeLinuxRecording,
	});

	const isCountdownRunActive = (runId?: number) =>
		runId === undefined || countdownRunId.current === runId;

	const {
		startNativeWindowsRecordingIfAvailable,
		startNativeMacRecordingIfAvailable,
		startNativeLinuxRecordingIfAvailable,
	} = useNativeRecordingStarts({
		refs: {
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
		},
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
	});

	const startRecording = async (
		countdownRunToken?: number,
		preparedRecordingId?: number | null,
	): Promise<RecordingStartOutcome> => {
		const platform = window.electronAPI.getPlatform();
		const browserCursorCaptureMode = effectiveBrowserCursorMode(platform, cursorCaptureMode);
		let browserStartClaimed = false;
		let browserRecorderStarted = false;
		let browserPreviewCaptureToken: number | undefined;

		try {
			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}
			// Every path below records into the same folder, so one check covers them all. A
			// take that fills the disk is otherwise lost only when it is saved. A countdown
			// (the only caller with a token) already checked, before its picker.
			if (countdownRunToken === undefined) {
				const storage = await window.electronAPI.checkRecordingStorage?.();
				if (storage && !storage.success) {
					throw new Error(storage.error);
				}
			}
			// Resolved once, for whichever path records the take (#995).
			const recordMicrophone = await shouldRecordMicrophone(microphoneEnabled);
			if (microphoneEnabled && !recordMicrophone) {
				toast.error(t("rec.noMicrophoneFound"));
			}

			if (isVoiceoverRecordingMode()) {
				if (!webcamEnabled) {
					throw new Error("Voiceover recording needs a camera");
				}
				if (!webcamReady.current) {
					await new Promise<void>((resolve) => {
						const started = Date.now();
						const interval = setInterval(() => {
							if (webcamReady.current || Date.now() - started >= 5000) {
								clearInterval(interval);
								resolve();
							}
						}, 50);
					});
				}
				const cameraStream = webcamStream.current;
				const cameraTrack = cameraStream?.getVideoTracks()[0];
				if (!cameraStream || !cameraTrack) {
					throw new Error("Camera is not available for voiceover recording");
				}
				const micMediaStream = recordMicrophone
					? await navigator.mediaDevices
							.getUserMedia({
								audio: microphoneDeviceId
									? {
											deviceId: { exact: microphoneDeviceId },
											echoCancellation: true,
											noiseSuppression: true,
											autoGainControl: true,
										}
									: {
											echoCancellation: true,
											noiseSuppression: true,
											autoGainControl: true,
										},
								video: false,
							})
							.catch((audioError) => {
								console.warn("Failed to get microphone access:", audioError);
								toast.error(t("recording.microphoneDenied"));
								setMicrophoneEnabled(false);
								return null;
							})
					: null;
				microphoneStream.current = micMediaStream;
				if (!isCountdownRunActive(countdownRunToken)) {
					teardownMedia();
					return { kind: "cancelled" };
				}
				stream.current = new MediaStream();
				stream.current.addTrack(cameraTrack);
				const micTrack = micMediaStream?.getAudioTracks()[0];
				if (micTrack) stream.current.addTrack(micTrack);
				const settings = cameraTrack.getSettings();
				const width =
					Math.floor((settings.width ?? DEFAULT_WIDTH) / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;
				const height =
					Math.floor((settings.height ?? DEFAULT_HEIGHT) / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;
				const claim = await window.electronAPI.setRecordingState(
					true,
					undefined,
					effectiveBrowserCursorMode(window.electronAPI.getPlatform(), cursorCaptureMode),
					true,
				);
				if (!claim.success) throw new Error(claim.error ?? "The recording could not start.");
				browserStartClaimed = true;
				recordingId.current = Date.now();
				const activeRecordingId = recordingId.current;
				const hasAudio = !!micTrack;
				screenRecorder.current = createRecorderHandle(
					stream.current,
					{
						mimeType: selectMimeType(),
						videoBitsPerSecond: computeBitrate(width, height),
						...(hasAudio ? { audioBitsPerSecond: AUDIO_BITRATE_VOICE } : {}),
					},
					screenRecordingFileName(activeRecordingId),
				);
				screenRecorder.current.recorder.addEventListener(
					"error",
					() => {
						setRecording(false);
						window.electronAPI?.setRecordingState(false);
					},
					{ once: true },
				);
				accumulatedDurationMs.current = 0;
				segmentStartedAt.current = Date.now();
				allowAutoFinalize.current = true;
				setRecording(true);
				setPaused(false);
				setElapsedSeconds(0);
				browserRecorderStarted = true;
				window.electronAPI?.setRecordingState(
					true,
					recordingId.current,
					effectiveBrowserCursorMode(window.electronAPI.getPlatform(), cursorCaptureMode),
				);
				const activeVoiceoverRecorder = screenRecorder.current;
				activeVoiceoverRecorder.recorder.addEventListener(
					"stop",
					() => {
						if (!allowAutoFinalize.current) return;
						finalizeRecording(
							activeVoiceoverRecorder,
							null,
							Math.max(0, getRecordingDurationMs()),
							activeRecordingId,
						);
					},
					{ once: true },
				);
				return { kind: "started" };
			}

			// BEFORE THE SOURCE GATE, on purpose. On Wayland the portal raises its
			// own picker and is the only thing that can choose a source, so there
			// is nothing for the app to have selected — and the helper needs no
			// `selectedSource` to run. Gating here demanded an answer to a
			// question this platform never asks the app. It returns false when the
			// native helper is missing, and the browser fallback below does need a
			// source, so the gate still guards the path that uses one.
			if (
				await startNativeLinuxRecordingIfAvailable(
					recordMicrophone,
					countdownRunToken,
					preparedRecordingId,
				)
			) {
				return { kind: "started" };
			}

			const selectedSource = await window.electronAPI.getSelectedSource();
			if (!selectedSource) {
				alert(t("recording.selectSource"));
				return { kind: "failed", message: "No screen or window was selected" };
			}

			if (
				await startNativeWindowsRecordingIfAvailable(
					selectedSource,
					recordMicrophone,
					countdownRunToken,
				)
			) {
				return { kind: "started" };
			}
			if (
				await startNativeMacRecordingIfAvailable(
					selectedSource,
					recordMicrophone,
					countdownRunToken,
				)
			) {
				return { kind: "started" };
			}

			// The browser fallback cannot exclude a Linux preview from a monitor stream.
			if (platform === "linux") {
				browserPreviewCaptureToken = await window.electronAPI.prepareCameraPreviewCapture?.();
			}

			// Capture screen + microphone in parallel: the gap between the two
			// `getUserMedia` calls is the dominant source of the mic-vs-video lag at the
			// start of the recording (issue #57).
			const screenCapture = (async (): Promise<MediaStream> => {
				if (platform === "win32") {
					// getDisplayMedia + setDisplayMediaRequestHandler (main.ts) supplies the
					// pre-selected source. Editable cursor mode excludes the system cursor so
					// the editor can render a replacement; system mode bakes it into the video.
					return navigator.mediaDevices.getDisplayMedia({
						video: {
							cursor: cursorCaptureMode === "editable-overlay" ? "never" : "always",
							width: { max: TARGET_WIDTH },
							height: { max: TARGET_HEIGHT },
							frameRate: { ideal: TARGET_FRAME_RATE },
						} as MediaTrackConstraints,
						audio: systemAudioEnabled,
					} as DisplayMediaStreamOptions);
				}

				const videoConstraints = {
					mandatory: {
						chromeMediaSource: CHROME_MEDIA_SOURCE,
						chromeMediaSourceId: selectedSource.id,
						maxWidth: TARGET_WIDTH,
						maxHeight: TARGET_HEIGHT,
						maxFrameRate: TARGET_FRAME_RATE,
						minFrameRate: MIN_FRAME_RATE,
					},
				};

				if (systemAudioEnabled) {
					try {
						return navigator.mediaDevices.getUserMedia({
							audio: {
								mandatory: {
									chromeMediaSource: CHROME_MEDIA_SOURCE,
									chromeMediaSourceId: selectedSource.id,
								},
							},
							video: videoConstraints,
						} as unknown as MediaStreamConstraints);
					} catch (audioErr) {
						console.warn("System audio capture failed, falling back to video-only:", audioErr);
						toast.error(t("recording.systemAudioUnavailable"));
						return navigator.mediaDevices.getUserMedia({
							audio: false,
							video: videoConstraints,
						} as unknown as MediaStreamConstraints);
					}
				}

				return navigator.mediaDevices.getUserMedia({
					audio: false,
					video: videoConstraints,
				} as unknown as MediaStreamConstraints);
			})();

			const micCapture: Promise<MediaStream | null> = recordMicrophone
				? (async () => {
						try {
							return await navigator.mediaDevices.getUserMedia({
								audio: microphoneDeviceId
									? {
											deviceId: { exact: microphoneDeviceId },
											echoCancellation: true,
											noiseSuppression: true,
											autoGainControl: true,
										}
									: {
											echoCancellation: true,
											noiseSuppression: true,
											autoGainControl: true,
										},
								video: false,
							});
						} catch (audioError) {
							console.warn("Failed to get microphone access:", audioError);
							toast.error(t("recording.microphoneDenied"));
							setMicrophoneEnabled(false);
							return null;
						}
					})()
				: Promise.resolve(null);

			// Await both in-flight captures. If the screen capture rejects it would
			// otherwise orphan a mic stream that resolved in parallel (leaving the
			// screen/mic indicator on), so stop that stream before rethrowing.
			let screenMediaStream: MediaStream;
			try {
				screenMediaStream = await screenCapture;
			} catch (error) {
				void micCapture
					.then((micStream) => micStream?.getTracks().forEach((track) => track.stop()))
					.catch(() => {
						// Mic capture itself failed too; nothing left to stop.
					});
				throw error;
			}
			const micMediaStream = await micCapture;

			// Assign the refs before the cancellation check below so teardownMedia() can
			// stop the freshly acquired streams if the countdown was cancelled mid-capture.
			screenStream.current = screenMediaStream;
			microphoneStream.current = micMediaStream;

			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}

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
				if (!webcamStream.current) {
					webcamAcquireId.current++;
					setWebcamEnabledState(false);
				}
			}

			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}

			stream.current = new MediaStream();
			const videoTrack = screenMediaStream.getVideoTracks()[0];
			if (!videoTrack) {
				throw new Error("Video track is not available.");
			}
			stream.current.addTrack(videoTrack);

			const systemAudioTrack = screenMediaStream.getAudioTracks()[0];
			const micAudioTrack = microphoneStream.current?.getAudioTracks()[0];

			const { context: mixingCtx, track: mixedTrack } = mixAudioTracks({
				systemAudioTrack,
				micAudioTrack,
			});
			if (mixingCtx) {
				mixingContext.current = mixingCtx;
			}
			if (mixedTrack) {
				stream.current.addTrack(mixedTrack);
			}

			try {
				await videoTrack.applyConstraints({
					frameRate: { ideal: TARGET_FRAME_RATE, max: TARGET_FRAME_RATE },
					width: { ideal: TARGET_WIDTH, max: TARGET_WIDTH },
					height: { ideal: TARGET_HEIGHT, max: TARGET_HEIGHT },
				});
			} catch (constraintError) {
				console.warn(
					"Unable to lock 4K/60fps constraints, using best available track settings.",
					constraintError,
				);
			}

			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}

			let {
				width = DEFAULT_WIDTH,
				height = DEFAULT_HEIGHT,
				frameRate = TARGET_FRAME_RATE,
			} = videoTrack.getSettings();

			width = Math.floor(width / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;
			height = Math.floor(height / CODEC_ALIGNMENT) * CODEC_ALIGNMENT;

			const videoBitsPerSecond = computeBitrate(width, height);
			const mimeType = selectMimeType();

			console.log(
				`Recording at ${width}x${height} @ ${frameRate ?? TARGET_FRAME_RATE}fps using ${mimeType} / ${Math.round(
					videoBitsPerSecond / BITS_PER_MEGABIT,
				)} Mbps`,
			);

			const hasAudio = stream.current.getAudioTracks().length > 0;
			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}

			// Reserve the take before constructing MediaRecorder. Start cursor sampling below
			// as before, so this handshake does not shift the cursor/video time origin.
			const claim = await window.electronAPI.setRecordingState(
				true,
				undefined,
				browserCursorCaptureMode,
				true,
			);
			if (!claim.success) throw new Error(claim.error ?? "The recording could not start.");
			browserStartClaimed = true;
			if (!isCountdownRunActive(countdownRunToken)) {
				teardownMedia();
				return { kind: "cancelled" };
			}
			recordingId.current = Date.now();
			const activeRecordingId = recordingId.current;
			screenRecorder.current = createRecorderHandle(
				stream.current,
				{
					mimeType,
					videoBitsPerSecond,
					...(hasAudio
						? { audioBitsPerSecond: systemAudioTrack ? AUDIO_BITRATE_SYSTEM : AUDIO_BITRATE_VOICE }
						: {}),
				},
				screenRecordingFileName(activeRecordingId),
			);
			screenRecorder.current.recorder.addEventListener(
				"error",
				() => {
					setRecording(false);
					// The main process was told a take started (below), so it has to hear
					// that it ended too, or the tray and the display-sleep blocker stay on.
					window.electronAPI?.setRecordingState(false);
				},
				{ once: true },
			);

			const browserWebcamTake = webcamEnabled ? await pickWebcamTake() : null;
			cameraLookSnapshot.current = browserWebcamTake?.look ?? null;
			if (browserWebcamTake) {
				webcamRecorder.current = createRecorderHandle(
					browserWebcamTake.stream,
					webcamRecorderOptions(browserWebcamTake.stream),
					webcamRecordingFileName(activeRecordingId),
				);
			}

			accumulatedDurationMs.current = 0;
			segmentStartedAt.current = Date.now();
			allowAutoFinalize.current = true;
			setRecording(true);
			setPaused(false);
			setElapsedSeconds(0);
			browserRecorderStarted = true;
			window.electronAPI?.setRecordingState(true, recordingId.current, browserCursorCaptureMode);

			const activeScreenRecorder = screenRecorder.current;
			const activeWebcamRecorder = webcamRecorder.current;
			if (activeScreenRecorder) {
				activeScreenRecorder.recorder.addEventListener(
					"stop",
					() => {
						if (!allowAutoFinalize.current) {
							return;
						}
						finalizeRecording(
							activeScreenRecorder,
							activeWebcamRecorder ?? null,
							Math.max(0, getRecordingDurationMs()),
							activeRecordingId,
						);
					},
					{ once: true },
				);
			}
			return { kind: "started" };
		} catch (error) {
			const startCancelled = error instanceof RecordingStartCancelled;
			window.electronAPI?.setRecordingState?.(false);
			const errorMsg = error instanceof Error ? error.message : "Failed to start recording";
			if (!startCancelled) {
				console.error("Failed to start recording:", error);
				if (errorMsg.includes("Permission denied") || errorMsg.includes("NotAllowedError")) {
					toast.error(t("recording.permissionDenied"));
				} else {
					toast.error(errorMsg);
				}
			}
			setRecording(false);
			setPaused(false);
			setElapsedSeconds(0);
			accumulatedDurationMs.current = 0;
			segmentStartedAt.current = null;
			const failedRecorders = [screenRecorder.current, webcamRecorder.current];
			screenRecorder.current = null;
			webcamRecorder.current = null;
			allowAutoFinalize.current = false;
			for (const failed of failedRecorders) {
				if (failed) discardUnstartedRecorder(failed);
			}
			teardownMedia();
			return startCancelled ? { kind: "cancelled" } : { kind: "failed", message: errorMsg };
		} finally {
			if (browserStartClaimed && !browserRecorderStarted) {
				await window.electronAPI.setRecordingState(false).catch((error) => {
					console.warn("Failed to release the recording start:", error);
				});
			}
			if (browserPreviewCaptureToken !== undefined && !browserRecorderStarted) {
				await window.electronAPI
					.restoreCameraPreviewCapture?.(browserPreviewCaptureToken)
					.catch((error) => {
						console.warn("Failed to restore the idle camera preview:", error);
					});
			}
		}
	};

	const { startRecordCountdown, cancelCountdown } = useRecordCountdown({
		countdownRunId,
		countdownActive,
		setCountdownActive,
		recording,
		countdownSeconds,
		cursorCaptureMode,
		microphoneEnabled,
		systemAudioEnabled,
		microphoneDeviceName,
		isCountdownRunActive,
		startRecording,
		t,
		tLaunch,
	});

	useEffect(() => {
		if (!recording) {
			setElapsedSeconds(0);
			return;
		}

		setElapsedSeconds(Math.floor(getRecordingDurationMs() / 1000));
		if (paused) {
			return;
		}

		const interval = window.setInterval(() => {
			setElapsedSeconds(Math.floor(getRecordingDurationMs() / 1000));
		}, 250);

		return () => window.clearInterval(interval);
	}, [getRecordingDurationMs, paused, recording]);

	const { togglePaused, toggleRecording, restartRecording, cancelRecording } = useRecordingControls(
		{
			refs: {
				screenRecorder,
				webcamRecorder,
				nativeWindowsRecording,
				nativeMacRecording,
				nativeLinuxRecording,
				recordingId,
				segmentStartedAt,
				accumulatedDurationMs,
				allowAutoFinalize,
				discardRecordingId,
				restarting,
			},
			recording,
			countdownActive,
			setPaused,
			setElapsedSeconds,
			getRecordingDurationMs,
			startRecording,
			stopRecording,
			startRecordCountdown,
			cancelCountdown,
			finalizeNativeWindowsRecording,
			finalizeNativeMacRecording,
			finalizeNativeLinuxRecording,
			t,
		},
	);

	const dismissSoftwareEncoderFallbackNotice = (dontShowAgain = false) => {
		if (dontShowAgain) {
			saveUserPreferences({ hideSoftwareEncoderFallbackNotice: true });
		}
		setSoftwareEncoderFallbackNoticeVisible(false);
	};

	return {
		webcamPreviewStream,
		recording,
		paused,
		saving,
		elapsedSeconds,
		toggleRecording,
		startRecordingImmediately: () => startRecording(),
		togglePaused,
		canPauseRecording,
		restartRecording,
		cancelRecording,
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
		setWebcamEnabled,
		cursorCaptureMode,
		setCursorCaptureMode,
		presenterOverlay,
		softwareEncoderFallbackNoticeVisible,
		dismissSoftwareEncoderFallbackNotice,
		recordingPrefsLoaded,
	};
}
