export function normalizeCountdownSeconds(value: number | undefined): number {
	return typeof value === "number" && Number.isFinite(value)
		? Math.min(10, Math.max(0, Math.round(value)))
		: 3;
}

export async function safeHideCountdownOverlay(runId: number, completed = false): Promise<void> {
	try {
		await window.electronAPI.hideCountdownOverlay(runId, completed);
	} catch (error) {
		console.warn("Failed to hide countdown overlay:", error);
	}
}

export async function safeShowCountdownOverlay(
	value: number,
	runId: number,
): Promise<boolean | null> {
	try {
		return await window.electronAPI.showCountdownOverlay(value, runId);
	} catch (error) {
		console.warn("Failed to show countdown overlay:", error);
		return null;
	}
}

export async function safeSetCountdownOverlayValue(value: number, runId: number): Promise<void> {
	try {
		await window.electronAPI.setCountdownOverlayValue(value, runId);
	} catch (error) {
		console.warn("Failed to update countdown overlay value:", error);
	}
}
