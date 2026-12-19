import { loadUserPreferences } from "@/lib/userPreferences";
import type { RecorderHandle } from "../recorderHandle";

/**
 * Start loading the local Whisper model and helper while the editor is opening, so
 * transcription begins warm instead of paying the model/Metal shader cost after mount.
 * Fire and forget; failures surface through the normal transcription error path.
 */
export function prewarmLocalSttForRecording(): void {
	if (!loadUserPreferences().autoTranscribe) return;
	const api = (window as Window & { electronAPI?: { stt?: { warm?: () => Promise<unknown> } } })
		.electronAPI?.stt;
	if (typeof api?.warm !== "function") return;
	// `warm()` is the single warm-up path: it starts the fast-pass pool first and
	// downloads the quality model in the background. `prepare()` starts the
	// separate quality helper and must only run when the user asks to prepare.
	void api.warm().catch((error) => {
		console.warn("[stt] prewarm failed:", error);
	});
}

export async function reportUnfinishedRecording(recordingId: number, cancelled: boolean) {
	try {
		await window.electronAPI?.reportRecordingOutcome?.({
			recordingId,
			status: cancelled ? "cancelled" : "failed",
			message: cancelled
				? "The recording was cancelled or discarded."
				: "The recording could not be saved and opened. The recording bar says why.",
		});
	} catch (error) {
		console.warn("Failed to report recording outcome:", error);
	}
}

/** What became of an immediate start; a failed one flips no state a caller could watch. */
export type RecordingStartOutcome =
	| { kind: "started" }
	| { kind: "cancelled" }
	| { kind: "failed"; message: string };

/** The user dismissed the system's source picker: the start stops, without an error. */
export class RecordingStartCancelled extends Error {}

/**
 * Stops a recorder whose take never started and deletes what it streamed to disk.
 * Every start that fails or is cancelled after the webcam recorder came up goes
 * through here: left running, it filmed the user after they had declined to share.
 */
export function discardUnstartedRecorder(handle: RecorderHandle) {
	try {
		if (handle.recorder.state !== "inactive") handle.recorder.stop();
	} catch (stopError) {
		console.warn("Failed to stop the incomplete recording:", stopError);
	}
	void handle.recordedBlobPromise
		.catch(() => undefined)
		.then(() => handle.discard())
		.catch((discardError) =>
			console.warn("Failed to discard the incomplete recording:", discardError),
		);
}
