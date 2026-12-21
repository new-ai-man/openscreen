import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CountdownSoundPlayer } from "@/lib/countdownSound";

/**
 * Display frames to let pass after the digit is cleared before saying so: one for Chromium to
 * produce the empty frame, one for it to reach the compositor, and one of margin. The hide
 * waits on this on Linux, where the capture would otherwise record the last painted digit
 * (`electron/countdownOverlay.ts`).
 */
export const CLEARED_AFTER_FRAMES = 3;

function afterAnimationFrames(count: number, callback: () => void) {
	if (count <= 0) {
		callback();
		return;
	}
	requestAnimationFrame(() => afterAnimationFrames(count - 1, callback));
}

interface CountdownRunState {
	active: boolean;
	runId: number | null;
}

export function CountdownOverlay() {
	const [value, setValue] = useState<number | null>(null);
	const playerRef = useRef<CountdownSoundPlayer | null>(null);
	if (!playerRef.current) {
		playerRef.current = new CountdownSoundPlayer();
	}
	const player = playerRef.current;
	const runRef = useRef<CountdownRunState>({ active: false, runId: null });

	useEffect(() => {
		let active = true;
		const applyPrefs = (
			prefs: { countdownSoundEnabled?: boolean; countdownSoundVolume?: number } | null | undefined,
		) => {
			if (!active || !prefs) return;
			player.setSettings({
				enabled: prefs.countdownSoundEnabled !== false,
				volume: prefs.countdownSoundVolume,
			});
		};
		const unsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((next) => applyPrefs(next));
		void Promise.resolve(window.electronAPI?.getRecordingPrefs?.())
			.then(applyPrefs)
			.catch(() => undefined);
		return () => {
			active = false;
			unsubscribe?.();
		};
	}, [player]);

	useEffect(() => {
		const unsubscribe = window.electronAPI.onCountdownOverlayValue(
			(nextValue, runId, completed) => {
				if (nextValue !== null) {
					player.playTick(nextValue);
					runRef.current = { active: true, runId };
				} else {
					const run = runRef.current;
					if (run.runId !== runId) {
						// A late clear from an earlier run must not cut off a newer countdown's audio.
					} else if (run.active) {
						if (completed) {
							// All digits finished: play the distinct start chime after the final tick.
							player.playGoNotes();
						} else {
							player.playCancel();
						}
						runRef.current = { active: false, runId };
					} else {
						player.stop();
					}
				}
				// Committed now rather than batched, so every frame counted below is already empty.
				flushSync(() => setValue(nextValue));
				if (nextValue === null) {
					afterAnimationFrames(CLEARED_AFTER_FRAMES, () =>
						window.electronAPI.notifyCountdownOverlayCleared(runId),
					);
				}
			},
		);

		return () => {
			unsubscribe();
			player.dispose();
		};
	}, [player]);

	if (value === null) {
		return null;
	}

	return (
		<div className="w-screen h-screen bg-transparent flex items-center justify-center pointer-events-none select-none">
			<div className="flex items-center justify-center w-40 h-40 rounded-[4px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.85)] backdrop-blur-md">
				<div
					className="text-[var(--noir-smoke)] text-[80px] font-bold leading-none tabular-nums"
					style={{ textShadow: "0 4px 24px rgba(0, 0, 0, 0.65)" }}
				>
					{value}
				</div>
			</div>
		</div>
	);
}
