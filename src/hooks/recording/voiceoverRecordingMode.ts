// Carries the HUD's "only voiceover" choice from the launching renderer to the
// recorder finalizer, which stamps the saved session before the editor imports it.
// The choice is per-take: consuming it resets the flag so the next ordinary
// recording is not silently turned into a voiceover project.
let voiceoverOnlyForNextTake = false;

export function setVoiceoverRecordingMode(enabled: boolean): void {
	voiceoverOnlyForNextTake = enabled;
}

export function isVoiceoverRecordingMode(): boolean {
	return voiceoverOnlyForNextTake;
}

export function consumeVoiceoverRecordingMode(): boolean {
	const value = voiceoverOnlyForNextTake;
	voiceoverOnlyForNextTake = false;
	return value;
}
