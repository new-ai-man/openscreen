import { cameraRoundness } from "./cameraShape";

export const CAMERA_PREVIEW_SIZES = [160, 224, 320] as const;
export const CAMERA_PREVIEW_DEFAULT_SIZE = 224;
/** Kept for IPC compatibility; the preview window is always square now. */
export const CAMERA_PREVIEW_DEFAULT_ASPECT_RATIO = 16 / 9;
const WINDOW_PADDING = 16;

type Rect = { x: number; y: number; width: number; height: number };

function previewSize(width: number, _aspectRatio: number, workArea: Rect) {
	const contentSize = Math.min(
		width,
		workArea.width - WINDOW_PADDING,
		workArea.height - WINDOW_PADDING,
	);
	const side = Math.round(contentSize) + WINDOW_PADDING;
	return { width: side, height: side };
}

function clampBounds(
	x: number,
	y: number,
	size: { width: number; height: number },
	workArea: Rect,
): Rect {
	return {
		x: Math.round(Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - size.width))),
		y: Math.round(Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - size.height))),
		...size,
	};
}

/** Place the complete camera circle just above the bar's right end. */
export function cameraPreviewBounds(workArea: Rect, bar?: Rect): Rect {
	const size = previewSize(
		CAMERA_PREVIEW_DEFAULT_SIZE,
		CAMERA_PREVIEW_DEFAULT_ASPECT_RATIO,
		workArea,
	);
	return clampBounds(
		bar ? bar.x + bar.width - size.width : workArea.x + workArea.width / 2 + 160,
		(bar?.y ?? workArea.y + workArea.height - 84) - size.height - 8,
		size,
		workArea,
	);
}

/** Resize as a square, retaining the bottom centre and distance from the bar. */
export function resizedCameraPreviewBounds(
	bounds: Rect,
	workArea: Rect,
	width: number,
	aspectRatio = CAMERA_PREVIEW_DEFAULT_ASPECT_RATIO,
): Rect {
	const size = previewSize(width, aspectRatio, workArea);
	return clampBounds(
		bounds.x + (bounds.width - size.width) / 2,
		bounds.y + bounds.height - size.height,
		size,
		workArea,
	);
}

/** Corner radius for the recording camera preview, following the recording look's shape
 *  (square + roundness slider, or circle) exactly like the editor's camera mask. */
export function cameraPreviewBorderRadius(
	shape: "square" | "circle" | undefined,
	roundness: number | undefined,
): string {
	return `${cameraRoundness(shape, roundness) * 50}%`;
}

export interface SourceCrop {
	sx: number;
	sy: number;
	sw: number;
	sh: number;
}

/** Center crop of a source frame matching the destination box, like CSS `object-fit: cover`.
 *  A 16:9 camera painted into a square PiP must crop the sides at full source height instead
 *  of drawing the whole frame into a 16:9 buffer and letting the browser stretch it up. */
export function coverCropRect(
	sourceWidth: number,
	sourceHeight: number,
	destWidth: number,
	destHeight: number,
): SourceCrop {
	if (!(sourceWidth > 0) || !(sourceHeight > 0) || !(destWidth > 0) || !(destHeight > 0)) {
		return {
			sx: 0,
			sy: 0,
			sw: Math.max(0, sourceWidth),
			sh: Math.max(0, sourceHeight),
		};
	}
	const sourceAspect = sourceWidth / sourceHeight;
	const destAspect = destWidth / destHeight;
	if (sourceAspect > destAspect) {
		const sw = sourceHeight * destAspect;
		return { sx: (sourceWidth - sw) / 2, sy: 0, sw, sh: sourceHeight };
	}
	const sh = sourceWidth / destAspect;
	return { sx: 0, sy: (sourceHeight - sh) / 2, sw: sourceWidth, sh };
}

/** Physical-pixel canvas size for a preview painted 1:1 into its CSS box, capped in width
 *  so an enlarged preview cannot ask the renderer for an unbounded surface. */
export function previewCanvasSize(
	cssWidth: number,
	cssHeight: number,
	pixelRatio: number,
	maxWidth = 1280,
): { width: number; height: number } {
	const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
	const safeWidth = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 320;
	const safeHeight = Number.isFinite(cssHeight) && cssHeight > 0 ? cssHeight : 180;
	let width = Math.max(1, Math.round(safeWidth * ratio));
	let height = Math.max(1, Math.round(safeHeight * ratio));
	if (width > maxWidth) {
		height = Math.max(1, Math.round((height * maxWidth) / width));
		width = maxWidth;
	}
	return { width, height };
}
