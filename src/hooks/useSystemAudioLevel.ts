import { useEffect, useState } from "react";

/**
 * Live system-audio level 0..100 while `enabled` is true.
 *
 * Main process owns the Core Audio tap helper and pushes readings over
 * `system-audio-level`; this hook only turns it on/off and clamps what arrives. Missing
 * bridge methods (tests, non-Electron contexts) leave the level at 0.
 */
export function useSystemAudioLevel(enabled: boolean): number {
	const [level, setLevel] = useState(0);

	useEffect(() => {
		if (!enabled) {
			setLevel(0);
			return;
		}

		const api = window.electronAPI;
		if (!api?.setSystemAudioMeter || !api.onSystemAudioLevel) {
			return;
		}

		let active = true;
		const unsubscribe = api.onSystemAudioLevel((next) => {
			if (!active) {
				return;
			}
			setLevel(Number.isFinite(next) ? Math.min(100, Math.max(0, next)) : 0);
		});

		void api.setSystemAudioMeter(true).catch(() => undefined);

		return () => {
			active = false;
			unsubscribe?.();
			void api.setSystemAudioMeter?.(false)?.catch(() => undefined);
		};
	}, [enabled]);

	return level;
}
