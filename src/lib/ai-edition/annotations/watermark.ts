// The text watermark as a synthetic text annotation, so the same annotation path that
// already draws captions and titles paints it in the preview and in every export.

import type { WatermarkPosition, WatermarkSettings, WatermarkStyle } from "@/lib/projectDefaults";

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
		fontWeight: "normal" | "bold";
		fontStyle: "normal";
		textDecoration: "none";
		textAlign: "left" | "right";
		textAnimation: "none";
	};
	zIndex: number;
}

export const WATERMARK_SCALE_MIN = 0.5;
export const WATERMARK_SCALE_MAX = 2;
const BASE_FONT_SIZE = 28;
const BASE_WIDTH = 30;
const BASE_HEIGHT = 6;

interface WatermarkStylePreset {
	color: (opacity: number) => string;
	background: (opacity: number) => string;
	fontWeight: "normal" | "bold";
	fontMultiplier: number;
}

const STYLES: Record<WatermarkStyle, WatermarkStylePreset> = {
	classic: {
		color: (opacity) => `rgba(255, 255, 255, ${opacity})`,
		background: () => "transparent",
		fontWeight: "bold",
		fontMultiplier: 1,
	},
	subtle: {
		color: (opacity) => `rgba(255, 255, 255, ${opacity * 0.85})`,
		background: () => "transparent",
		fontWeight: "normal",
		fontMultiplier: 0.72,
	},
	badge: {
		color: (opacity) => `rgba(255, 255, 255, ${opacity})`,
		background: (opacity) => `rgba(0, 0, 0, ${opacity * 0.55})`,
		fontWeight: "bold",
		fontMultiplier: 0.9,
	},
	accent: {
		color: (opacity) => `rgba(255, 255, 255, ${opacity})`,
		background: (opacity) => `rgba(37, 99, 235, ${opacity * 0.78})`,
		fontWeight: "bold",
		fontMultiplier: 0.9,
	},
};

const CORNERS: Record<WatermarkPosition, { align: "left" | "right" }> = {
	"top-left": { align: "left" },
	"top-right": { align: "right" },
	"bottom-left": { align: "left" },
	"bottom-right": { align: "right" },
};

/** One frame-space text annotation covering `[0, endMs)`; null when off or empty. */
export function watermarkAnnotation(
	settings: WatermarkSettings,
	endMs: number,
): WatermarkOverlay | null {
	const text = settings.text.trim();
	if (!settings.enabled || !text || endMs <= 0) return null;
	const opacity = Math.min(1, Math.max(0, settings.opacity));
	const scale = Math.min(
		WATERMARK_SCALE_MAX,
		Math.max(WATERMARK_SCALE_MIN, Number.isFinite(settings.scale) ? settings.scale : 1),
	);
	const styleKey = settings.style in STYLES ? settings.style : "classic";
	const preset = STYLES[styleKey];
	const corner = CORNERS[settings.position] ?? CORNERS["bottom-right"];
	const width = Math.min(90, BASE_WIDTH * scale);
	const height = Math.min(20, BASE_HEIGHT * scale);
	const horizontal = corner.align === "left" ? 3 : 97 - width;
	const vertical = settings.position.startsWith("top") ? 3 : 97 - height;
	return {
		id: "watermark",
		startMs: 0,
		endMs,
		type: "text",
		content: text,
		position: { x: horizontal, y: vertical },
		size: { width, height },
		style: {
			color: preset.color(opacity),
			backgroundColor: preset.background(opacity),
			fontSize: Math.round(BASE_FONT_SIZE * preset.fontMultiplier * scale),
			fontFamily: "Inter",
			fontWeight: preset.fontWeight,
			fontStyle: "normal",
			textDecoration: "none",
			textAlign: corner.align,
			textAnimation: "none",
		},
		zIndex: WATERMARK_Z_INDEX,
	};
}
