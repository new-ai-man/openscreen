import { describe, expect, it } from "vitest";
import { avatarPoseFromFace } from "./cameraEffectsProcessor";

function faceWithExtras(extras: number[]): Float32Array {
	const face = new Float32Array(71);
	face[0] = 0.2;
	face[1] = 0.1;
	face[2] = 0.8;
	face[3] = 0.9;
	for (let i = 0; i < 6; i += 1) face[65 + i] = extras[i] ?? 0;
	return face;
}

describe("avatarPoseFromFace", () => {
	it("falls back to the idle blink pose without an extended payload or face", () => {
		const idle = avatarPoseFromFace(null, 3930);
		expect(idle.blink).toBeGreaterThan(0);
		const oldPayload = new Float32Array(65);
		oldPayload.set([0.2, 0.1, 0.8, 0.9], 0);
		expect(avatarPoseFromFace(oldPayload, 0).yaw).toBe(0);
		expect(avatarPoseFromFace(oldPayload, 0).smile).toBeCloseTo(0.24);
		const empty = faceWithExtras([0, 0, 0, 0, 0, 0]);
		empty[2] = empty[0];
		expect(avatarPoseFromFace(empty, 0).mouth).toBe(0);
	});

	it("maps roll/yaw/pitch and expression channels, clamping outliers", () => {
		const pose = avatarPoseFromFace(faceWithExtras([1.2, -0.4, 0.3, 0.75, 0.5, 2]), 0);
		expect(pose.roll).toBe(0.85);
		expect(pose.yaw).toBeCloseTo(-0.4);
		expect(pose.pitch).toBeCloseTo(0.3);
		expect(pose.blink).toBeCloseTo(0.75);
		expect(pose.mouth).toBeCloseTo(0.5);
		expect(pose.smile).toBe(1);
	});
});
