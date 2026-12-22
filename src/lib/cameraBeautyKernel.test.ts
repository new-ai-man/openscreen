import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

// The live preview (WebGL) and the native renderer (Metal, HLSL, WGSL, CPU fallback)
// implement the beauty filter separately. These checks pin the shared kernel constants so
// one path cannot silently drift into a different look from the others.
const kernelSources = [
	["web preview GLSL", "src/lib/cameraEffectsProcessor.ts", /faceWpx \* 0\.008/],
	["Metal shader", "crates/compositor/src/shaders.metal", /face_w_px \* 0\.008/],
	["HLSL shader", "crates/compositor/src/shaders.hlsl", /face_w_px \* 0\.008/],
	["WGSL shader", "crates/compositor/src/vk_shaders/layer.wgsl", /face_w_px \* 0\.008/],
	["Rust CPU fallback", "crates/compositor/src/camera_beauty.rs", /face_w_px \* 0\.008/],
] as const;

describe("camera beauty kernel stays identical across preview and render paths", () => {
	for (const [name, file, radius] of kernelSources) {
		it(`${name} uses the shared tight kernel`, () => {
			const source = readFileSync(path.join(root, file), "utf8");
			expect(source).toMatch(radius);
			expect(source).toMatch(/rad \* 0\.25/);
			expect(source).toMatch(/\/ 16\.0/);
			expect(source).toMatch(/0\.22 \* 0\.22/);
			expect(source).toMatch(/for .*dx.*-4/);
		});
		it(`${name} leaves non-skin pixels untouched`, () => {
			const source = readFileSync(path.join(root, file), "utf8");
			expect(source).not.toMatch(/shadow_?lift/i);
		});
	}
});

describe("camera is recorded and previewed without a baked base grade", () => {
	const gradeSources = [
		["web preview GLSL", "src/lib/cameraEffectsProcessor.ts"],
		["Metal shader", "crates/compositor/src/shaders.metal"],
		["HLSL shader", "crates/compositor/src/shaders.hlsl"],
		["WGSL shader", "crates/compositor/src/vk_shaders/layer.wgsl"],
	] as const;

	for (const [name, file] of gradeSources) {
		it(`${name} has no fixed exposure/contrast grade`, () => {
			const source = readFileSync(path.join(root, file), "utf8");
			expect(source).not.toMatch(/2\.51/);
			expect(source).not.toMatch(/2\.43/);
		});
	}

	it("native camera sources pass the decoded frame through unchanged", () => {
		const metal = readFileSync(path.join(root, "crates/compositor/src/shaders.metal"), "utf8");
		const hlsl = readFileSync(path.join(root, "crates/compositor/src/shaders.hlsl"), "utf8");
		const wgsl = readFileSync(
			path.join(root, "crates/compositor/src/vk_shaders/layer.wgsl"),
			"utf8",
		);
		expect(metal).toMatch(/return camera_working_rgb\(rgb, active, lookup\);/);
		expect(hlsl).toMatch(/float3 camera_source\(float3 rgb\)\s*\{\s*return rgb;/);
		expect(wgsl).toMatch(/fn camera_source\(rgb: vec3<f32>\) -> vec3<f32> \{\s*return rgb;/);
	});
});
