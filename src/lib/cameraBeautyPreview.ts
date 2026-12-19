import type { CameraLook } from "./cameraLook";

/**
 * A CSS filter approximation of the compositor's beauty pass, for the live self-view
 * previews while recording. The exported video is rendered by the compositor with the real
 * beauty shader; this keeps the on-screen preview aligned with the amounts the user chose,
 * without touching the recorded camera track.
 *
 * Takes the shared normalised look so missing/out-of-range amounts fall back and clamp
 * exactly like the WebGL2 processor and the native compositor.
 */
export function beautyPreviewFilter(
	look: Pick<CameraLook, "beautyEnabled" | "beauty">,
): string | undefined {
	if (!look.beautyEnabled) return undefined;
	const { brighten, tone, clarity } = look.beauty;
	// Keep the live CSS approximation in the same gentle range as the real beauty shader:
	// the old 1 + 1.05*brighten over-brightened the self-view from the first slider step.
	const brightness = 1 + brighten * 0.22;
	const contrast = 1 + clarity * 0.16;
	const saturate = 1 + tone * 0.45 + brighten * 0.08;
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
