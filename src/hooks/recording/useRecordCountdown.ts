import { type Dispatch, type MutableRefObject, type SetStateAction, useRef } from "react";
import { toast } from "sonner";
import type { useScopedT } from "@/contexts/I18nContext";
import { shouldRecordMicrophone } from "@/lib/microphoneAvailability";
import { portalOwnsSourceSelection } from "@/lib/nativeLinuxRecording";
import type { CursorCaptureMode } from "@/lib/recordingSession";
import {
	safeHideCountdownOverlay,
	safeSetCountdownOverlayValue,
	safeShowCountdownOverlay,
} from "./countdownOverlay";
import { buildNativeLinuxRecordingRequest } from "./nativeSession";
import type { RecordingStartOutcome } from "./sessionLifecycle";

type UseRecordCountdownParams = {
	countdownRunId: MutableRefObject<number>;
	countdownActive: boolean;
	setCountdownActive: Dispatch<SetStateAction<boolean>>;
	recording: boolean;
	countdownSeconds: number;
	cursorCaptureMode: CursorCaptureMode;
	microphoneEnabled: boolean;
	systemAudioEnabled: boolean;
	microphoneDeviceName: string | undefined;
	isCountdownRunActive: (runId?: number) => boolean;
	startRecording: (
		countdownRunToken?: number,
		preparedRecordingId?: number | null,
	) => Promise<RecordingStartOutcome>;
	t: ReturnType<typeof useScopedT>;
	tLaunch: ReturnType<typeof useScopedT>;
};

export function useRecordCountdown({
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
}: UseRecordCountdownParams) {
	const countdownStarting = useRef<object | null>(null);
	const cursorAccessibilityWarningShown = useRef(false);

	const cancelCountdown = () => {
		const activeRunId = countdownRunId.current;
		countdownRunId.current += 1;
		setCountdownActive(false);
		void safeHideCountdownOverlay(activeRunId);
	};

	const startRecordCountdown = async () => {
		if (countdownActive || recording || countdownStarting.current) {
			return;
		}
		const starting = {};
		countdownStarting.current = starting;
		try {
			await runRecordCountdown();
		} finally {
			if (countdownStarting.current === starting) {
				countdownStarting.current = null;
			}
		}
	};

	const runRecordCountdown = async () => {
		const runId = countdownRunId.current + 1;
		countdownRunId.current = runId;

		let selectedSource: ProcessedDesktopSource | null = null;
		try {
			selectedSource = await window.electronAPI.getSelectedSource();
		} catch (error) {
			console.warn("Failed to read selected source before countdown:", error);
		}

		// Resolved before the liveness check below so every await stays ahead of it.
		const portalOwnsSource = await portalOwnsSourceSelection(window.electronAPI);

		if (!isCountdownRunActive(runId)) {
			return;
		}

		// The countdown's OWN source gate, distinct from the one in
		// `startRecording`. On Linux the portal has not been asked anything yet —
		// its picker is raised when capture starts, several steps after this — so
		// there is nothing to have selected, and refusing here blocked recording
		// outright once the in-app picker was removed.
		if (!selectedSource && !portalOwnsSource) {
			if (countdownRunId.current === runId) {
				setCountdownActive(false);
			}
			alert(t("recording.selectSource"));
			return;
		}

		try {
			const platform = window.electronAPI.getPlatform();
			if (platform === "darwin" && cursorCaptureMode === "editable-overlay") {
				// Accessibility only improves cursor shape hints. Keep recording when
				// the grant is pending or the helper is unavailable; the cursor session
				// falls back to position-only telemetry when needed.
				const access = await window.electronAPI.requestNativeMacCursorAccess();
				if (
					!access.granted &&
					access.status === "not-determined" &&
					!cursorAccessibilityWarningShown.current
				) {
					cursorAccessibilityWarningShown.current = true;
					toast.warning(t("recording.cursorAccessibilityUnavailable"), {
						duration: 10_000,
						action: {
							label: tLaunch("permissions.actions.openSettings"),
							onClick: () => {
								void window.electronAPI?.permissions.openSettings("accessibility");
							},
						},
					});
				}
			}
		} catch (error) {
			console.warn("Failed to preflight macOS cursor accessibility before countdown:", error);
		}

		// The disk goes before the picker and the countdown: a take the disk has no room
		// for is refused before anything is asked of the user, as a voice-over is.
		try {
			const storage = await window.electronAPI.checkRecordingStorage?.();
			if (storage && !storage.success) {
				if (isCountdownRunActive(runId)) toast.error(storage.error);
				return;
			}
		} catch (error) {
			console.warn("Failed to check the recordings folder before the countdown:", error);
		}
		if (!isCountdownRunActive(runId)) {
			return;
		}

		// THE PICKER GOES BEFORE THE COUNTDOWN. On Wayland the compositor's dialog
		// is the source chooser, and it only appears once the portal session is
		// started — so counting down first meant counting down before the user had
		// been asked anything, then freezing the overlay while they read a dialog
		// that has no time limit. Kooha does the same in the same order: session,
		// then timer, then play.
		//
		// Best-effort on purpose. A failure here is not a failure to record: the
		// start below still negotiates the portal itself, which is exactly the
		// behaviour that shipped before this existed.
		let preparedRecordingId: number | null = null;
		if (portalOwnsSource) {
			try {
				const prepared = await window.electronAPI.prepareNativeLinuxRecording(
					buildNativeLinuxRecordingRequest({
						recordMicrophone: await shouldRecordMicrophone(microphoneEnabled),
						systemAudioEnabled,
						microphoneDeviceName,
						cursorCaptureMode,
					}),
				);
				if (prepared.success && typeof prepared.recordingId === "number") {
					preparedRecordingId = prepared.recordingId;
				} else if (prepared.reason === "portal-cancelled") {
					// The user said no to sharing. Falling through counted down, then
					// asked again from the start below (rc.3 Linux pass).
					return;
				} else if (prepared.reason) {
					console.info(`Native Linux capture was not prepared: ${prepared.reason}`);
				}
			} catch (error) {
				console.warn("Failed to prepare the native Linux capture:", error);
			}
			// The user can dismiss the picker, or answer it slower than they change
			// their mind about recording at all.
			if (!isCountdownRunActive(runId)) {
				void window.electronAPI.cancelNativeLinuxPrepare?.();
				return;
			}
		}

		if (!isCountdownRunActive(runId)) {
			return;
		}

		// From here `countdownActive` takes over, and a press cancels the countdown.
		countdownStarting.current = null;
		setCountdownActive(true);

		let overlayHiddenBeforeStart = false;
		try {
			if (countdownSeconds <= 0) {
				setCountdownActive(false);
				overlayHiddenBeforeStart = true;
				await startRecording(runId, preparedRecordingId);
				return;
			}
			const values = Array.from(
				{ length: countdownSeconds },
				(_, index) => countdownSeconds - index,
			);
			let overlayShown = await safeShowCountdownOverlay(values[0], runId);
			if (countdownRunId.current !== runId) return;

			if (overlayShown === false) {
				// The hidden renderer may have subscribed just after the first show timed out.
				overlayShown = await safeShowCountdownOverlay(values[0], runId);
				if (countdownRunId.current !== runId || overlayShown !== true) return;
			}

			for (const value of values) {
				if (countdownRunId.current !== runId) {
					return;
				}

				if (overlayShown && value !== values[0]) {
					await safeSetCountdownOverlayValue(value, runId);

					if (countdownRunId.current !== runId) {
						return;
					}
				}

				await new Promise((resolve) => window.setTimeout(resolve, 1000));
			}

			if (countdownRunId.current !== runId) {
				return;
			}

			setCountdownActive(false);
			await safeHideCountdownOverlay(runId, true);
			overlayHiddenBeforeStart = true;

			if (countdownRunId.current !== runId) {
				return;
			}

			await startRecording(runId, preparedRecordingId);
		} finally {
			if (!overlayHiddenBeforeStart && countdownRunId.current === runId) {
				setCountdownActive(false);
				await safeHideCountdownOverlay(runId);
			}
			// Unconditional, and safe: a start that used the prepared session
			// already claimed it, so this is a no-op there. Every OTHER way out of
			// this block — cancelled countdown, an overlay that threw, a source
			// that vanished — would otherwise leave a live ScreenCast session and
			// the compositor's sharing indicator up with nothing recording.
			if (portalOwnsSource) {
				void window.electronAPI.cancelNativeLinuxPrepare?.();
			}
		}
	};

	return { startRecordCountdown, cancelCountdown };
}
