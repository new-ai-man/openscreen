// The text watermark as a synthetic text annotation, so the same annotation path that
// already draws captions and titles paints it in the preview and in every export.

import type { WatermarkPosition, WatermarkSettings } from "@/lib/projectDefaults";

export const WATERMARK_Z_INDEX = 95_000;

export interface WatermarkOverlay {
	id: string;
	startMs: number;
	endMs: number;
	type: "text";
	content: string;
	position: { x: number; y: number };
	size: { width: number; height: number };
	style: {
		color: string;
		backgroundColor: string;
		fontSize: number;
		fontFamily: string;
		fontWeight: "bold";
		fontStyle: "normal";
		textDecoration: "none";
		textAlign: "left" | "right";
		textAnimation: "none";
	};
	zIndex: number;
}

const CORNERS: Record<WatermarkPosition, { x: number; y: number; align: "left" | "right" }> = {
	"top-left": { x: 3, y: 3, align: "left" },
	"top-right": { x: 67, y: 3, align: "right" },
	"bottom-left": { x: 3, y: 91, align: "left" },
	"bottom-right": { x: 67, y: 91, align: "right" },
};

/** One frame-space text annotation covering `[0, endMs)`; null when off or empty. */
export function watermarkAnnotation(
	settings: WatermarkSettings,
	endMs: number,
): WatermarkOverlay | null {
	const text = settings.text.trim();
	if (!settings.enabled || !text || endMs <= 0) return null;
	const opacity = Math.min(1, Math.max(0, settings.opacity));
	const corner = CORNERS[settings.position];
	return {
		id: "watermark",
		startMs: 0,
		endMs,
		type: "text",
		content: text,
		position: { x: corner.x, y: corner.y },
		size: { width: 30, height: 6 },
		style: {
			color: `rgba(255, 255, 255, ${opacity})`,
			backgroundColor: "transparent",
			fontSize: 28,
			fontFamily: "Inter",
			fontWeight: "bold",
			fontStyle: "normal",
			textDecoration: "none",
			textAlign: corner.align,
			textAnimation: "none",
		},
		zIndex: WATERMARK_Z_INDEX,
	};
}
