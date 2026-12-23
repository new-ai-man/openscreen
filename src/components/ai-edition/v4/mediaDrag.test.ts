import { describe, expect, it } from "vitest";
import {
	ASSET_MIME,
	dragMediaKind,
	hasMediaDrag,
	MEDIA_DRAG_MIME,
	readMediaDragData,
	writeMediaDragData,
} from "./mediaDrag";

function fakeDataTransfer() {
	const data = new Map<string, string>();
	return {
		transfer: {
			get types() {
				return Array.from(data.keys());
			},
			getData: (type: string) => data.get(type) ?? "",
			setData: (type: string, value: string) => {
				data.set(type, value);
			},
			effectAllowed: "",
		} as unknown as DataTransfer,
		raw: data,
	};
}

describe("media drag payloads", () => {
	it("writes and reads audio asset drags with their lane marker", () => {
		const { transfer, raw } = fakeDataTransfer();
		writeMediaDragData(transfer, { source: "asset", assetId: "asset-audio" }, "audio");
		expect(readMediaDragData(transfer)).toEqual({ source: "asset", assetId: "asset-audio" });
		expect(raw.get(ASSET_MIME)).toBe("asset-audio");
		expect(raw.has(MEDIA_DRAG_MIME)).toBe(true);
		expect(dragMediaKind(transfer.types)).toBe("audio");
		expect(hasMediaDrag(transfer.types)).toBe(true);
	});

	it("derives the lane from the preset kind and reads legacy asset MIME", () => {
		const { transfer } = fakeDataTransfer();
		writeMediaDragData(transfer, {
			source: "preset",
			presetId: "wallpaper-01",
			kind: "image",
		});
		expect(readMediaDragData(transfer)).toEqual({
			source: "preset",
			presetId: "wallpaper-01",
			kind: "image",
		});
		expect(dragMediaKind(transfer.types)).toBe("visual");

		const legacy = fakeDataTransfer();
		legacy.raw.set(ASSET_MIME, "asset-video");
		expect(readMediaDragData(legacy.transfer)).toEqual({
			source: "asset",
			assetId: "asset-video",
		});
		expect(dragMediaKind(legacy.transfer.types)).toBe("visual");

		expect(hasMediaDrag(["Files"])).toBe(false);
		expect(dragMediaKind(["Files"])).toBeNull();
	});
});
