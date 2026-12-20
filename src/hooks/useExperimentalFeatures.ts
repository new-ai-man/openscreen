import { useEffect, useState } from "react";

/**
 * Global "experimental features" switch persisted in the main-process recording
 * prefs (recording-settings.json) so every renderer window sees the same value.
 * Unfinished features such as the virtual avatar are only applied while it is on.
 */
export function useExperimentalFeatures(): boolean {
	const [enabled, setEnabled] = useState(false);
	useEffect(() => {
		let cancelled = false;
		const api = window.electronAPI;
		const unsubscribe = api?.onRecordingPrefsChanged?.((prefs) => {
			if (!cancelled) setEnabled(prefs?.experimentalFeatures === true);
		});
		if (api?.getRecordingPrefs) {
			void api
				.getRecordingPrefs()
				.then((prefs) => {
					if (!cancelled && prefs) setEnabled(prefs.experimentalFeatures === true);
				})
				.catch((error) => {
					console.warn("[experimental-features] failed to read setting:", error);
				});
		}
		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, []);
	return enabled;
}

/** Persist the switch; other windows pick the broadcast up through recording prefs. */
export async function setExperimentalFeatures(enabled: boolean): Promise<boolean> {
	const api = window.electronAPI;
	if (!api?.setRecordingPrefs) return false;
	try {
		const updated = await api.setRecordingPrefs({ experimentalFeatures: enabled });
		return updated?.experimentalFeatures === enabled;
	} catch (error) {
		console.warn("[experimental-features] failed to save setting:", error);
		return false;
	}
}
