import {
	type BlurData,
	MAX_BLUR_BLOCK_SIZE,
	MAX_BLUR_INTENSITY,
	MIN_BLUR_BLOCK_SIZE,
	MIN_BLUR_INTENSITY,
} from "@/components/video-editor/types";
import { clamp } from "@/utils/math";
import type { FootageQuad } from "./footageQuad";

/** Les formes partagées par le projecteur et le masque de confidentialité. */
export type PrivacyShape = "rectangle" | "oval" | "circle";

interface BoxLike {
	position: { x: number; y: number };
	size: { width: number; height: number };
}

/**
 * Ramène une boîte en pourcentages à un carré physique (donc à un cercle une fois inscrit),
 * en gardant son centre. `physicalAspect` est la largeur sur la hauteur de la boîte de
 * référence : 16/9 pour le cadre, ou le rapport du métrage pour un masque qui le suit.
 */
export function fitCircleBox<T extends BoxLike>(box: T, physicalAspect: number): T {
	const aspect = Number.isFinite(physicalAspect) && physicalAspect > 0 ? physicalAspect : 16 / 9;
	const centerX = box.position.x + box.size.width / 2;
	const centerY = box.position.y + box.size.height / 2;
	const maxWidth = Math.max(0.1, Math.min(100, box.size.width));
	const maxHeight = Math.max(0.1, Math.min(100, box.size.height));
	// Un côté physique égal à `height` occupe `height / aspect` en largeur.
	const height = Math.min(maxHeight, maxWidth * aspect);
	const width = height / aspect;
	return {
		...box,
		position: {
			x: clamp(centerX - width / 2, 0, 100 - width),
			y: clamp(centerY - height / 2, 0, 100 - height),
		},
		size: { width, height },
	};
}

/** Largeur physique sur hauteur physique du métrage, à travers son quad dans le cadre. */
export function quadPhysicalAspect(
	quad: FootageQuad,
	frameWidth: number,
	frameHeight: number,
): number {
	const [tl, tr, br, bl] = quad.corners;
	const width =
		((Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) + Math.hypot(br[0] - bl[0], br[1] - bl[1])) / 2) *
		frameWidth;
	const height =
		((Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + Math.hypot(br[0] - tr[0], br[1] - tr[1])) / 2) *
		frameHeight;
	if (!(width > 0 && height > 0)) return frameWidth / frameHeight || 16 / 9;
	return width / height;
}

/** Rapport physique du métrage sous une annotation (rect de scène en fractions du cadre). */
export function footagePhysicalAspect(
	footage: { width: number; height: number } | null | undefined,
	frameAspect: number,
): number {
	const aspect = frameAspect > 0 ? frameAspect : 16 / 9;
	if (footage && footage.width > 0 && footage.height > 0) {
		return (footage.width / footage.height) * aspect;
	}
	return aspect;
}

/** Force de confidentialité affichée en pourcentage (0..100), quelle que soit la méthode. */
export function redactionStrengthPercent(
	data: Partial<Pick<BlurData, "type" | "intensity" | "blockSize">> | undefined,
): number {
	const type = data?.type ?? "mosaic";
	const value = type === "blur" ? data?.intensity : data?.blockSize;
	const min = type === "blur" ? MIN_BLUR_INTENSITY : MIN_BLUR_BLOCK_SIZE;
	const max = type === "blur" ? MAX_BLUR_INTENSITY : MAX_BLUR_BLOCK_SIZE;
	const amount = typeof value === "number" && Number.isFinite(value) ? value : 12;
	return Math.round(clamp((amount - min) / (max - min), 0, 1) * 100);
}

/**
 * Les deux montants à écrire pour un pourcentage donné : on garde ainsi le même curseur quand on
 * passe du flou au mosaïque, et les deux champs restent cohérents dans le document.
 */
export function redactionAmounts(percent: number): { intensity: number; blockSize: number } {
	const t = clamp(percent, 0, 100) / 100;
	return {
		intensity: Math.round(MIN_BLUR_INTENSITY + t * (MAX_BLUR_INTENSITY - MIN_BLUR_INTENSITY)),
		blockSize: Math.round(MIN_BLUR_BLOCK_SIZE + t * (MAX_BLUR_BLOCK_SIZE - MIN_BLUR_BLOCK_SIZE)),
	};
}
