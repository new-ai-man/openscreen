import { DEFAULT_WEBCAM_BEAUTY } from "./projectDefaults";

/**
 * A CSS filter approximation of the compositor's default beauty pass, for the live
 * self-view previews while recording. The exported video is rendered by the compositor
 * with the real beauty shader; this keeps the on-screen preview from looking like a raw,
 * flat webcam feed by default, without touching the recorded camera track.
 */
export function beautyPreviewFilter(enabled: boolean): string | undefined {
	if (!enabled) return undefined;
	const { smooth, brighten, tone, clarity } = DEFAULT_WEBCAM_BEAUTY;
	const brightness = 1 + brighten * 0.7;
	const contrast = 1 + clarity * 0.2;
	const saturate = 1 + tone * 0.35 + brighten * 0.08;
	const sepia = tone * 0.15;
	const blur = smooth * 0.8;
	return [
		`brightness(${brightness.toFixed(3)})`,
		`contrast(${contrast.toFixed(3)})`,
		`saturate(${saturate.toFixed(3)})`,
		`sepia(${sepia.toFixed(3)})`,
		`blur(${blur.toFixed(2)}px)`,
	].join(" ");
}
