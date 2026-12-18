import { describe, expect, it } from "vitest";
import { WATERMARK_Z_INDEX, watermarkAnnotation } from "./watermark";

describe("watermark annotation", () => {
	const base = {
		enabled: true,
		text: "  Bluer Screen  ",
		position: "bottom-right" as const,
		opacity: 0.5,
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
});
