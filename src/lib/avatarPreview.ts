import {
	type AvatarGlbModel,
	type AvatarRenderPose,
	decodeAvatarGlbTextures,
	parseAvatarGlb,
	renderAvatarGlbFrame,
} from "./avatarGlbPreview";
import { isProceduralAvatarPack, PROCEDURAL_AVATAR_PACK } from "./avatarPacks";

export const AVATAR_SIZE_MIN = 0.6;
export const AVATAR_SIZE_MAX = 1.8;
export const AVATAR_PREVIEW_TEX_SIZE = 192;

const models = new Map<string, Promise<AvatarGlbModel | null>>();

/** Load (and cache) an imported GLB pack's bytes through the preload bridge. */
export function getAvatarModel(packId: string): Promise<AvatarGlbModel | null> {
	if (isProceduralAvatarPack(packId)) return Promise.resolve(null);
	const cached = models.get(packId);
	if (cached) return cached;
	const pending = (async () => {
		try {
			const bytes = await window.electronAPI?.readAvatarPack?.(packId);
			if (!bytes || bytes.byteLength === 0) return null;
			const model = parseAvatarGlb(bytes);
			if (!model) return null;
			return await decodeAvatarGlbTextures(model);
		} catch {
			return null;
		}
	})();
	models.set(packId, pending);
	return pending;
}

/** Clear the model cache — tests and re-imported packs. */
export function clearAvatarModelCache(): void {
	models.clear();
}

export function clampAvatarSize(size: number | undefined): number {
	if (typeof size !== "number" || !Number.isFinite(size)) return 1;
	return Math.min(AVATAR_SIZE_MAX, Math.max(AVATAR_SIZE_MIN, size));
}

/** Neutral idling pose for the self-view: a blink every few seconds and a soft smile. */
export function avatarPoseAt(timeMs: number): Required<AvatarRenderPose> {
	const cycle = timeMs % 4200;
	const blink = cycle > 3900 && cycle < 4040 ? Math.sin(((cycle - 3900) / 140) * Math.PI) : 0;
	return { yaw: 0, pitch: 0, roll: 0, blink, mouth: 0, smile: 0.24 };
}

const rgb = (r: number, g: number, b: number, a = 1) =>
	`rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;

function fillEllipse(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	color: string,
) {
	if (rx <= 0 || ry <= 0) return;
	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
	ctx.fill();
}

function fillRoundRect(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	halfW: number,
	halfH: number,
	radius: number,
	color: string,
) {
	ctx.fillStyle = color;
	ctx.beginPath();
	const r = Math.min(radius, halfW, halfH);
	const x = cx - halfW;
	const y = cy - halfH;
	const w = halfW * 2;
	const h = halfH * 2;
	ctx.moveTo(x + r, y);
	ctx.lineTo(x + w - r, y);
	ctx.quadraticCurveTo(x + w, y, x + w, y + r);
	ctx.lineTo(x + w, y + h - r);
	ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
	ctx.lineTo(x + r, y + h);
	ctx.quadraticCurveTo(x, y + h, x, y + h - r);
	ctx.lineTo(x, y + r);
	ctx.quadraticCurveTo(x, y, x + r, y);
	ctx.closePath();
	ctx.fill();
}

/** The gradient behind the avatar for the plain (no camera background) mode. */
export function drawAvatarBackdrop(ctx: CanvasRenderingContext2D, width: number, height: number) {
	const gradient = ctx.createLinearGradient(0, 0, 0, height);
	gradient.addColorStop(0, "rgb(64, 87, 122)");
	gradient.addColorStop(0.52, "rgb(37, 52, 75)");
	gradient.addColorStop(1, "rgb(23, 36, 56)");
	ctx.fillStyle = gradient;
	ctx.fillRect(0, 0, width, height);
	const glow = ctx.createRadialGradient(
		width / 2,
		height * 0.47,
		0,
		width / 2,
		height * 0.47,
		Math.min(width, height) * 0.45,
	);
	glow.addColorStop(0, "rgba(92, 120, 158, 0.55)");
	glow.addColorStop(1, "rgba(92, 120, 158, 0)");
	ctx.fillStyle = glow;
	ctx.fillRect(0, 0, width, height);
}

/** Canvas2D rendition of the compositor's procedural toon avatar (`avatar_render`). */
export function drawProceduralAvatar(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	size: number,
	pose: Required<AvatarRenderPose>,
) {
	const scale = clampAvatarSize(size);
	const R = 0.17 * scale;
	const hc = { x: 0, y: -0.03 * scale };
	const skin: [number, number, number] = [0.94, 0.76, 0.64];
	const skinShadow: [number, number, number] = [0.8, 0.58, 0.48];
	const mix = (a: number[], b: number[], t: number) =>
		rgb(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
	const yaw = Math.max(-0.8, Math.min(0.8, pose.yaw));
	const pitch = Math.max(-0.6, Math.min(0.6, pose.pitch));
	const roll = Math.max(-0.8, Math.min(0.8, pose.roll));
	const mouth = Math.max(0, Math.min(1, pose.mouth));
	const blink = Math.max(0, Math.min(1, pose.blink));
	const smile = Math.max(0, Math.min(1, pose.smile));

	// Torso and neck are drawn in p-space: local = centre + height * p.
	ctx.save();
	ctx.translate(width / 2, height / 2);
	ctx.scale(height, height);
	const shirt = [0.15, 0.26, 0.36];
	const shirtHi = [0.23, 0.37, 0.48];
	fillRoundRect(ctx, 0, hc.y + R * 2.35, R * 1.6, R * 1.55, R * 0.55, mix(shirt, shirtHi, 0.35));
	fillRoundRect(ctx, 0, hc.y + R * 1.26, R * 0.3, R * 0.34, R * 0.18, mix(skinShadow, skin, 0.35));
	ctx.restore();

	// Head space: local = centre + height * (hc + R * rotate(roll) * h).
	ctx.save();
	ctx.translate(width / 2 + height * hc.x, height / 2 + height * hc.y);
	ctx.rotate(roll);
	ctx.scale(height * R, height * R);
	const hair = [0.2, 0.14, 0.13];
	const hairHi = [0.36, 0.25, 0.22];
	fillEllipse(ctx, 0, -0.1, 1.04, 1.14, mix(hair, hairHi, 0.15));
	const earShift = Math.sin(yaw) * 0.05;
	const earColor = mix(skinShadow, skin, 0.3);
	fillEllipse(ctx, -0.84 + earShift, 0.1, 0.16, 0.23, earColor);
	fillEllipse(ctx, 0.84 + earShift, 0.1, 0.16, 0.23, earColor);
	const faceOff = { x: Math.sin(yaw) * 0.06, y: 0 };
	fillEllipse(ctx, faceOff.x, 0.12, 0.82, 0.94, mix(skinShadow, skin, 0.7));
	fillEllipse(ctx, -0.44 + faceOff.x, 0.36, 0.19, 0.12, rgb(0.93, 0.58, 0.55, 0.2));
	fillEllipse(ctx, 0.44 + faceOff.x, 0.36, 0.19, 0.12, rgb(0.93, 0.58, 0.55, 0.2));
	const hairCol = mix(hair, hairHi, 0.25);
	fillEllipse(ctx, -0.1, -0.48, 0.78, 0.5, hairCol);
	fillEllipse(ctx, -0.72, -0.22, 0.22, 0.54, hairCol);
	fillEllipse(ctx, 0.72, -0.22, 0.2, 0.5, hairCol);

	const gazeX = Math.sin(yaw) * 0.24;
	const gazeY = Math.sin(pitch) * 0.18;
	const open = 1 - blink;
	const eh = 0.016 + (0.105 - 0.016) * open;
	for (const side of [-1, 1]) {
		const ex = side * 0.33 + gazeX;
		const ey = 0.03 + gazeY;
		fillEllipse(ctx, ex, ey, 0.155, eh, rgb(0.985, 0.975, 0.955));
		const ix = ex + Math.sin(yaw) * 0.045;
		const iy = ey + Math.sin(pitch) * 0.035;
		fillEllipse(ctx, ix, iy, 0.074, 0.074, rgb(0.23, 0.16, 0.11));
		fillEllipse(ctx, ix, iy, 0.038, 0.038, rgb(0.05, 0.04, 0.04));
		if (open > 0.05) fillEllipse(ctx, ix - 0.024, iy - 0.026, 0.017, 0.017, rgb(1, 1, 1, open));
		fillEllipse(ctx, ex, ey - eh * 0.72, 0.168, Math.max(0.024, eh * 0.28), rgb(0.17, 0.12, 0.11));
		fillEllipse(ctx, ex, ey - 0.255 - blink * 0.02, 0.19, 0.045, rgb(0.21, 0.15, 0.13, 0.88));
	}

	const nx = gazeX * 1.25;
	const ny = 0.2 + gazeY * 1.3;
	fillEllipse(ctx, nx + 0.035, ny + 0.02, 0.075, 0.115, rgb(...skinShadow, 0.35));
	fillEllipse(ctx, nx - 0.02, ny - 0.03, 0.07, 0.1, rgb(...skin, 0.55));
	fillEllipse(ctx, nx - 0.055, ny + 0.085, 0.032, 0.022, rgb(0.48, 0.29, 0.24, 0.55));
	fillEllipse(ctx, nx + 0.055, ny + 0.085, 0.032, 0.022, rgb(0.48, 0.29, 0.24, 0.55));

	const mx = gazeX * 0.85;
	const my = 0.56 + gazeY * 0.95 - smile * 0.025;
	const mw = 0.25 + 0.045 * smile;
	const lipH = 0.062 + (0.2 - 0.062) * mouth;
	fillEllipse(ctx, mx, my, mw, lipH, rgb(0.7, 0.32, 0.35));
	const innerH = 0.01 + (0.13 - 0.01) * mouth;
	fillEllipse(ctx, mx, my + 0.006, mw * 0.58, innerH, rgb(0.25, 0.08, 0.1));
	if (mouth > 0.1) {
		const toothH = Math.min(0.045, innerH * 0.55);
		fillEllipse(ctx, mx, my + 0.006 - innerH * 0.38, mw * 0.45, toothH, rgb(0.96, 0.94, 0.9));
	}
	if (smile > 0.12) {
		const cy = my - 0.035 - 0.02 * smile;
		fillEllipse(ctx, mx - mw * 0.92, cy, 0.035, 0.022, rgb(0.52, 0.22, 0.25, 0.55));
		fillEllipse(ctx, mx + mw * 0.92, cy, 0.035, 0.022, rgb(0.52, 0.22, 0.25, 0.55));
	}
	ctx.restore();
}

let scratch: HTMLCanvasElement | null = null;

function scratchCanvas(): HTMLCanvasElement | null {
	if (typeof document === "undefined") return null;
	if (!scratch) scratch = document.createElement("canvas");
	return scratch;
}

/** Draw just the avatar figure (transparent background) for a camera-sized frame. */
export function drawAvatarFigure(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	options: {
		packId: string;
		model: AvatarGlbModel | null;
		size: number;
		pose: Required<AvatarRenderPose>;
	},
) {
	const size = clampAvatarSize(options.size);
	if (isProceduralAvatarPack(options.packId) || !options.model) {
		drawProceduralAvatar(ctx, width, height, size, options.pose);
		return;
	}
	const tex = AVATAR_PREVIEW_TEX_SIZE;
	const pixels = renderAvatarGlbFrame(options.model, tex, tex, options.pose);
	const canvas = scratchCanvas();
	if (!canvas) return;
	canvas.width = tex;
	canvas.height = tex;
	const off = canvas.getContext("2d");
	if (!off) return;
	const data = new Uint8ClampedArray(tex * tex * 4);
	data.set(pixels);
	off.putImageData(new ImageData(data, tex, tex), 0, 0);
	// The shader samples the avatar texture across size-scaled p-space around the centre.
	const dest = height * size;
	ctx.drawImage(canvas, width / 2 - dest / 2, height / 2 - dest / 2, dest, dest);
}

/** Draw a complete avatar self-view frame (backdrop + figure). */
export function drawAvatarFrame(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	options: {
		packId: string;
		model: AvatarGlbModel | null;
		size: number;
		pose: Required<AvatarRenderPose>;
		backdrop: boolean;
	},
) {
	if (options.backdrop) drawAvatarBackdrop(ctx, width, height);
	drawAvatarFigure(ctx, width, height, options);
}

export function isProceduralPackId(packId: string): boolean {
	return packId === PROCEDURAL_AVATAR_PACK || isProceduralAvatarPack(packId);
}
