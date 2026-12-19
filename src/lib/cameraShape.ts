/**
 * Shared shape normalisation for recording camera looks: the `circle` preset is full
 * roundness, otherwise clamp the square-crop roundness slider (default 0.7). Kept free of
 * renderer/native imports because both the main-process preview placement and the renderer
 * look contract depend on it.
 */
export function cameraRoundness(
	shape: "square" | "circle" | undefined,
	roundness: number | undefined,
): number {
	if (shape === "circle") return 1;
	if (typeof roundness !== "number" || !Number.isFinite(roundness)) return 0.7;
	return Math.min(1, Math.max(0, roundness));
}
