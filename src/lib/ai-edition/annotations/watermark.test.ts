import { describe, expect, it } from "vitest";
import { WATERMARK_Z_INDEX, watermarkAnnotation } from "./watermark";

describe("watermark annotation", () => {
	const base = {
		enabled: true,
		text: "  Bluer Screen  ",
		position: "bottom-right" as const,
		opacity: 0.5,
		style: "classic" as const,
		scale: 1,
	};

	it("is omitted when disabled, empty or on an empty timeline", () => {
		expect(watermarkAnnotation({ ...base, enabled: false }, 5000)).toBeNull();
		expect(watermarkAnnotation({ ...base, text: "   " }, 5000)).toBeNull();
		expect(watermarkAnnotation(base, 0)).toBeNull();
	});

	it("builds a frame-space text region on the chosen corner", () => {
		const region = watermarkAnnotation(base, 5000);
		expect(region).toMatchObject({
			id: "watermark",
			startMs: 0,
			endMs: 5000,
			type: "text",
			content: "Bluer Screen",
			position: { x: 67, y: 91 },
			zIndex: WATERMARK_Z_INDEX,
		});
		expect(region?.style.color).toBe("rgba(255, 255, 255, 0.5)");
		expect(region?.style.textAlign).toBe("right");
		expect(watermarkAnnotation({ ...base, position: "top-left" }, 1000)?.position).toEqual({
			x: 3,
			y: 3,
		});
	});

	it("scales font and box while keeping the corner anchored inside the frame", () => {
		const big = watermarkAnnotation({ ...base, scale: 2 }, 5000);
		expect(big?.size).toEqual({ width: 60, height: 12 });
		expect(big?.style.fontSize).toBe(56);
		expect(big?.position).toEqual({ x: 37, y: 85 });
		const clamped = watermarkAnnotation({ ...base, scale: 9 }, 5000);
		expect(clamped?.size).toEqual({ width: 60, height: 12 });
	});

	it("applies style presets: subtle drops weight, badge and accent add a tinted background", () => {
		const subtle = watermarkAnnotation({ ...base, style: "subtle" }, 5000);
		expect(subtle?.style.fontWeight).toBe("normal");
		expect(subtle?.style.backgroundColor).toBe("transparent");
		expect(subtle?.style.fontSize).toBe(20);
		const badge = watermarkAnnotation({ ...base, style: "badge" }, 5000);
		expect(badge?.style.backgroundColor).toBe("rgba(0, 0, 0, 0.275)");
		const accent = watermarkAnnotation({ ...base, style: "accent" }, 5000);
		expect(accent?.style.backgroundColor).toBe("rgba(37, 99, 235, 0.39)");
	});
});
