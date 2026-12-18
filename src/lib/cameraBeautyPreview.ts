import { DEFAULT_WEBCAM_BEAUTY, type WebcamBeautySettings } from "./projectDefaults";

/**
 * A CSS filter approximation of the compositor's beauty pass, for the live self-view
 * previews while recording. The exported video is rendered by the compositor with the real
 * beauty shader; this keeps the on-screen preview aligned with the amounts the user chose,
 * without touching the recorded camera track.
 */
export function beautyPreviewFilter(
	enabled: boolean,
	params?: Partial<Pick<WebcamBeautySettings, "smooth" | "brighten" | "tone" | "clarity">>,
): string | undefined {
	if (!enabled) return undefined;
	const brighten = params?.brighten ?? DEFAULT_WEBCAM_BEAUTY.brighten;
	const tone = params?.tone ?? DEFAULT_WEBCAM_BEAUTY.tone;
	const clarity = params?.clarity ?? DEFAULT_WEBCAM_BEAUTY.clarity;
	const brightness = 1 + brighten * 1.05;
	const contrast = 1 + clarity * 0.28;
	const saturate = 1 + tone * 0.45 + brighten * 0.12;
	const sepia = tone * 0.18;
	// No CSS `blur()` here: it blurs the whole picture (background included) on the live
	// recording preview instead of just the skin. Skin smoothing is rendered by the native
	// Metal beauty pass once the take is composited; the live preview only approximates
	// tone/brightness/colour.
	return [
		`brightness(${brightness.toFixed(3)})`,
		`contrast(${contrast.toFixed(3)})`,
		`saturate(${saturate.toFixed(3)})`,
		`sepia(${sepia.toFixed(3)})`,
	].join(" ");
}
