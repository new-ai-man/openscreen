import { describe, expect, it } from "vitest";
import { beautyPreviewFilter } from "./cameraBeautyPreview";
import { cameraLookFromRecordingPrefs } from "./cameraLook";

describe("beautyPreviewFilter", () => {
	it("returns no filter when beauty is disabled", () => {
		expect(beautyPreviewFilter(cameraLookFromRecordingPrefs({ camBeautyEnabled: false }))).toBe(
			undefined,
		);
	});

	it("uses the shared look's clamped amounts", () => {
		const look = cameraLookFromRecordingPrefs({
			camBeautyEnabled: true,
			camBeautyBrighten: 3,
			camBeautyTone: -1,
			camBeautyClarity: 0.5,
		});
		expect(beautyPreviewFilter(look)).toBe(
			"brightness(1.220) contrast(1.080) saturate(1.080) sepia(0.000)",
		);
	});
});
