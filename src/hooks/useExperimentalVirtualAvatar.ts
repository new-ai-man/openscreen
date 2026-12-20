import { useEffect, useState } from "react";

/**
 * "Experimental features" tab switch for the virtual avatar, persisted in the
 * main-process recording prefs so every renderer window sees the same value.
 * The avatar is hidden and ignored while this is off.
 */
export function useExperimentalVirtualAvatar(): boolean {
	const [enabled, setEnabled] = useState(false);
	useEffect(() => {
		let cancelled = false;
		const api = window.electronAPI;
		const unsubscribe = api?.onRecordingPrefsChanged?.((prefs) => {
			if (!cancelled) setEnabled(prefs?.experimentalVirtualAvatarEnabled === true);
		});
		if (api?.getRecordingPrefs) {
			void api
				.getRecordingPrefs()
				.then((prefs) => {
					if (!cancelled && prefs) {
						setEnabled(prefs.experimentalVirtualAvatarEnabled === true);
					}
				})
				.catch((error) => {
					console.warn("[experimental-avatar] failed to read setting:", error);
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
export async function setExperimentalVirtualAvatar(enabled: boolean): Promise<boolean> {
	const api = window.electronAPI;
	if (!api?.setRecordingPrefs) return false;
	try {
		const updated = await api.setRecordingPrefs({ experimentalVirtualAvatarEnabled: enabled });
		return updated?.experimentalVirtualAvatarEnabled === enabled;
	} catch (error) {
		console.warn("[experimental-avatar] failed to save setting:", error);
		return false;
	}
}
