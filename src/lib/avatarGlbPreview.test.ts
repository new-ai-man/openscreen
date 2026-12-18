import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeAvatarGlbTextures, parseAvatarGlb, renderAvatarGlbFrame } from "./avatarGlbPreview";

function readPack(file: string): ArrayBuffer {
	const buffer = readFileSync(path.join(process.cwd(), "public/avatars", file));
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

describe("avatar GLB preview renderer", () => {
	it("parses the bundled GLB packs and normalizes them to unit height", () => {
		const model = parseAvatarGlb(readPack("original-amber.glb"));
		expect(model).not.toBeNull();
		let minY = Number.POSITIVE_INFINITY;
		let maxY = Number.NEGATIVE_INFINITY;
		for (const primitive of model?.primitives ?? []) {
			expect(primitive.indices.length).toBeGreaterThan(0);
			for (let i = 1; i < primitive.positions.length; i += 3) {
				minY = Math.min(minY, primitive.positions[i]);
				maxY = Math.max(maxY, primitive.positions[i]);
			}
		}
		expect(minY).toBeCloseTo(-0.5, 4);
		expect(maxY).toBeCloseTo(0.5, 4);
		const channels = model?.primitives.flatMap((p) => p.morphs.map((m) => m.channel));
		expect(channels).toContain("blink");
		expect(channels).toContain("mouth");
		expect(channels).toContain("smile");
	});

	it("rasterizes an opaque figure and reacts to a blink", async () => {
		const model = parseAvatarGlb(readPack("original-amber.glb"));
		expect(model).not.toBeNull();
		if (!model) return;
		await decodeAvatarGlbTextures(model);
		const neutral = renderAvatarGlbFrame(model, 64, 64, {});
		const blink = renderAvatarGlbFrame(model, 64, 64, { blink: 1 });
		const covered = (pixels: Uint8ClampedArray) => {
			let count = 0;
			for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0) count++;
			return count;
		};
		expect(covered(neutral)).toBeGreaterThan(500);
		let changed = 0;
		for (let i = 0; i < neutral.length; i++) if (neutral[i] !== blink[i]) changed++;
		expect(changed).toBeGreaterThan(0);
	});

	it("rejects non-GLB input", () => {
		expect(parseAvatarGlb(new ArrayBuffer(24))).toBeNull();
	});
});
