import {
	cameraColorLookup,
	detectCameraFace,
	SEGMENTATION_HEIGHT,
	SEGMENTATION_WIDTH,
	segmentCameraFrame,
} from "../native/compositorViewClient";
import type { AvatarGlbModel, AvatarRenderPose } from "./avatarGlbPreview";
import { isProceduralAvatarPack } from "./avatarPacks";
import {
	avatarPoseAt,
	drawAvatarBackdrop,
	drawAvatarFigure,
	getAvatarModel,
} from "./avatarPreview";
import {
	type CameraLook,
	cameraLookFromRecordingPrefs,
	type RecordingCameraLookSource,
} from "./cameraLook";
import {
	getLinearGradientPoints,
	parseCssGradient,
	resolveLinearGradientAngle,
} from "./exporter/gradientParser";
import { classifyWallpaper, resolveImageWallpaperUrl } from "./wallpaper";

/**
 * Live camera look processor for the recording UI (settings preview, HUD self-view).
 *
 * Runs one WebGL2 pass over the raw camera stream with the same Oil-style pipeline the
 * native editor compositor uses: B-spline face slimming, bilateral skin smoothing, Lab
 * tone, eye/lip clarity, and linear-light background-only blur/custom backdrop. Vision
 * supplies person masks + face/eye/mouth boxes (via the native bridge).
 *
 * The processed MediaStream is marked so preview components draw it as-is instead of
 * applying a second, different approximation. On macOS the recorder stores the raw
 * camera file alongside the look snapshot so the native editor compositor replays
 * (and lets the user edit) the look non-destructively; on Windows and Linux the processed
 * stream itself is recorded because those compositors do not yet implement the full
 * beauty/avatar/face-tracking look.
 */

export interface CameraLookPrefs {
	bgMode: 0 | 1 | 2;
	blur: number;
	wallpaper: string | null;
	beauty: boolean;
	smooth: number;
	brighten: number;
	tone: number;
	slim: number;
	clarity: number;
	avatarEnabled: boolean;
	avatarPackId: string;
	avatarSize: number;
}

export interface CameraEffectsProcessor {
	stream: MediaStream;
	/** Resolves once the camera frame size and the first prefs have loaded. */
	ready: Promise<void>;
	stop(): void;
}

const processedStreams = new WeakSet<MediaStream>();

export function isProcessedCameraStream(stream: MediaStream | null | undefined): boolean {
	return !!stream && processedStreams.has(stream);
}

/**
 * The live RGB output behind a processed stream. Previews draw this canvas directly at
 * their own physical pixel size instead of round-tripping through captureStream (I420
 * subsampling) and a second `<video>` decode, so the preview keeps the processor's full
 * chroma and sharpness.
 */
export interface ProcessedCameraFrame {
	readonly canvas: HTMLCanvasElement;
	hasFrame(): boolean;
	subscribe(listener: () => void): () => void;
}

const processedFrames = new WeakMap<MediaStream, ProcessedCameraFrame>();

export function processedCameraFrame(
	stream: MediaStream | null | undefined,
): ProcessedCameraFrame | null {
	return stream ? (processedFrames.get(stream) ?? null) : null;
}

/**
 * Turn the extended Vision face payload into an avatar pose. Indices 0..64 match the
 * base box/contour layout; 65..70 are roll, yaw, pitch, blink, mouth, smile added by
 * the macOS tracker. Old 65-float payloads (or no face) fall back to the idle pose.
 */
export function avatarPoseFromFace(
	face: Float32Array | null,
	timeMs: number,
): Required<AvatarRenderPose> {
	const idle = avatarPoseAt(timeMs);
	if (!face || face.length < 71) return idle;
	if (!(face[2] > face[0] + 0.02 && face[3] > face[1] + 0.02)) return idle;
	for (let i = 65; i < 71; i += 1) {
		if (!Number.isFinite(face[i])) return idle;
	}
	const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
	return {
		roll: clamp(face[65], -0.85, 0.85),
		yaw: clamp(face[66], -0.85, 0.85),
		pitch: clamp(face[67], -0.6, 0.6),
		blink: clamp(face[68], 0, 1),
		mouth: clamp(face[69], 0, 1),
		smile: clamp(face[70], 0, 1),
	};
}

/**
 * Adapt the shared camera look to the processor's flattened uniform layout. This is the
 * only translation between recording preferences and the live WebGL2 pipeline, so the
 * preview and recorder cannot drift from the editor/native camera contract.
 */
export function cameraLookPrefsFromLook(look: CameraLook): CameraLookPrefs {
	return {
		bgMode: look.backgroundMode === "blur" ? 1 : look.backgroundMode === "custom" ? 2 : 0,
		blur: look.blurIntensity,
		wallpaper: look.wallpaper || null,
		beauty: look.beautyEnabled,
		smooth: look.beauty.smooth,
		brighten: look.beauty.brighten,
		tone: look.beauty.tone,
		slim: look.beauty.slim,
		clarity: look.beauty.clarity,
		avatarEnabled: look.avatarEnabled,
		avatarPackId: look.avatarPackId,
		avatarSize: look.avatarSize,
	};
}

export function cameraLookPrefsFromRecordingPrefs(
	prefs: RecordingCameraLookSource | null | undefined,
): CameraLookPrefs {
	return cameraLookPrefsFromLook(cameraLookFromRecordingPrefs(prefs ?? {}));
}

/** Vision jitter at the 256-wide analysis grid is ~1–1.5 px = 0.004–0.006 uv. */
const FACE_GEOMETRY_DEADBAND = 0.0065;
/** Vertical pixels cover 1.78x the uv span of horizontal pixels on a 16:9 grid. */
const FACE_VERTICAL_JITTER_RATIO = 1.5;
/** Contour points feed the slimming grid and need extra damping over raw box geometry. */
const FACE_CONTOUR_DAMPING = 1.75;
/** Dead-band while the face is moving: hides Vision jitter without freezing real motion. */
const FACE_GEOMETRY_MOVING_DEADBAND = 0.0045;
const FACE_EXPRESSION_GAIN = 0.5;
/** Below this speed (uv/s) the tracked face is treated as still and jitter is held. */
const FACE_VELOCITY_MIN_SPEED = 0.12;
const FACE_PREDICTION_MAX_MS = 50;
const FACE_PREDICTION_MAX_OFFSET = 0.06;
/** A transient Vision miss must never dim the beauty mask; only sustained loss fades. */
const FACE_MISS_HOLD = 5;
/** Temporal smoothing of the slimming grid, so contour noise never warps the face. */
const SLIM_GRID_SMOOTHING = 0.35;

export interface FaceVelocity {
	x: number;
	y: number;
}

/**
 * A constant dead-band follower: for any real movement the remaining lag stays at the
 * jitter dead-band instead of growing with speed (the old 25%/45% gains lagged a fast
 * head by tens of pixels), while stationary jitter inside the dead-band is held exactly.
 */
function stableGeometry(current: number, next: number, deadband = FACE_GEOMETRY_DEADBAND): number {
	const delta = next - current;
	const distance = Math.abs(delta);
	if (distance <= deadband) return current;
	const gain = 1 - deadband / distance;
	return current + delta * gain;
}

function faceCenter(face: Float32Array): [number, number] | null {
	if (face.length < 4) return null;
	const cx = (face[0] + face[2]) * 0.5;
	const cy = (face[1] + face[3]) * 0.5;
	if (!(face[2] > face[0]) || !(face[3] > face[1])) return null;
	return [cx, cy];
}

/**
 * Estimate the face translation speed from consecutive raw observations. Smoothing the
 * signed velocity cancels alternating Vision jitter; the threshold drops noise to zero so
 * a still face is never extrapolated.
 */
export function updateFaceVelocity(
	previousRaw: Float32Array | null,
	nextRaw: Float32Array,
	dtMs: number,
	current: FaceVelocity,
): FaceVelocity {
	const prev = previousRaw ? faceCenter(previousRaw) : null;
	const next = faceCenter(nextRaw);
	if (!prev || !next || !(dtMs > 0) || dtMs > 250) return { x: 0, y: 0 };
	const dt = Math.max(dtMs, 16) / 1000;
	const rawX = Math.max(-3, Math.min(3, (next[0] - prev[0]) / dt));
	const rawY = Math.max(-3, Math.min(3, (next[1] - prev[1]) / dt));
	const x = current.x * 0.82 + rawX * 0.18;
	const y = current.y * 0.82 + rawY * 0.18;
	// Keep accumulating slow coherent motion; extrapolation itself is gated by
	// FACE_VELOCITY_MIN_SPEED, so sub-threshold jitter is still never predicted.
	if (Math.hypot(x, y) < 0.03) return { x: 0, y: 0 };
	return { x, y };
}

/**
 * Extrapolate the last filtered face forward between detections (or across one missed
 * Vision frame) so a moving mask stays on the face instead of trailing a detection step
 * behind. The offset is capped so a stale velocity can never fling the mask off-screen.
 */
export function predictFaceTrack(
	face: Float32Array | null,
	velocity: FaceVelocity,
	elapsedMs: number,
): Float32Array | null {
	if (!face) return null;
	const speed = Math.hypot(velocity.x, velocity.y);
	if (speed < FACE_VELOCITY_MIN_SPEED || !(elapsedMs > 0)) return face;
	const elapsed = Math.min(elapsedMs, FACE_PREDICTION_MAX_MS) / 1000;
	let dx = velocity.x * elapsed;
	let dy = velocity.y * elapsed;
	const offset = Math.hypot(dx, dy);
	if (offset > FACE_PREDICTION_MAX_OFFSET) {
		const scale = FACE_PREDICTION_MAX_OFFSET / offset;
		dx *= scale;
		dy *= scale;
	}
	if (offset < 1e-5) return face;
	const out = new Float32Array(face);
	for (let i = 0; i < 16; i += 1) out[i] += i % 2 === 0 ? dx : dy;
	const count = Math.max(0, Math.min(24, Math.round(face[16] ?? 0)));
	for (let i = 0; i < count * 2; i += 1) out[17 + i] += i % 2 === 0 ? dx : dy;
	return out;
}

/**
 * Smooth a new Vision face reading into the previous one.
 *
 * The beauty brighten/smoothing masks are driven by the face ellipse and feature boxes, so
 * raw per-frame Vision jitter moves the mask edge and reads as a pulsing face. Geometry
 * (face/eye/mouth boxes + jaw contour) therefore ignores sub-pixel noise via a dead-band
 * while still following real head movement; expression channels stay responsive for the
 * avatar. The contour count is discrete and must never be blended as a float.
 */
export function smoothFaceTracking(
	previous: Float32Array | null,
	next: Float32Array,
	deadband = FACE_GEOMETRY_DEADBAND,
): Float32Array {
	const out = new Float32Array(next.length);
	if (!previous || previous.length !== next.length) {
		out.set(next);
		return out;
	}
	const nextCount = Math.max(0, Math.min(24, Math.round(next[16] ?? 0)));
	const prevCount = Math.max(0, Math.min(24, Math.round(previous[16] ?? 0)));
	for (let i = 0; i < 16; i += 1) {
		const axis = i % 2 === 1 ? FACE_VERTICAL_JITTER_RATIO : 1;
		out[i] = stableGeometry(previous[i], next[i], deadband * axis);
	}
	out[16] = nextCount;
	if (nextCount === prevCount && nextCount > 0) {
		for (let i = 0; i < nextCount * 2; i += 1) {
			const axis = (i % 2 === 1 ? FACE_VERTICAL_JITTER_RATIO : 1) * FACE_CONTOUR_DAMPING;
			out[17 + i] = stableGeometry(previous[17 + i], next[17 + i], deadband * axis);
		}
	} else {
		for (let i = 0; i < nextCount * 2; i += 1) {
			out[17 + i] = next[17 + i];
		}
	}
	for (let i = 65; i < next.length; i += 1) {
		out[i] = previous[i] + (next[i] - previous[i]) * FACE_EXPRESSION_GAIN;
	}
	return out;
}

/**
 * Beauty presence follows real detections softly: fade in on observed faces and fade out
 * after misses, so entering/leaving frame never switches the mask, slimming or smoothing
 * radius in a single visible step.
 */
export function advanceFacePresence(current: number, seen: boolean): number {
	if (seen) return Math.min(1, current + (1 - current) * 0.16);
	return current > 0.01 ? current * 0.75 : 0;
}

const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
	vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
	gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const CAMERA_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uVideo;
uniform sampler2D uMask;
uniform sampler2D uWallpaper;
uniform vec2 uSize;
uniform vec4 uLook;        // smooth, brighten, tone, slim
uniform float uClarity;
uniform float uBeautyEnabled;
uniform float uFacePresence;
uniform float uMaxDisp;
uniform vec4 uSlimPairs[112];
uniform vec4 uFace;
uniform vec4 uEyeL;
uniform vec4 uEyeR;
uniform vec4 uMouth;
uniform float uFaceActive;
uniform int uBgMode;       // 0 none, 1 blur, 2 custom
uniform float uBlur;
uniform float uMaskReady;
uniform float uHasWallpaper;
uniform sampler2D uCameraLookup;
uniform float uCameraLookupActive;

const int COLS = 14;
const int ROWS = 16;

// Camera working space: BT.709 codes from the camera (and from the recorded WebM) are
// converted through the same 256-entry ColorSync ramp the Metal compositor samples, so the
// live preview matches AVFoundation/Oil Studio instead of showing raw BT.709 as sRGB.
float cameraWorkingCode(float code) {
	float position = clamp(code, 0.0, 1.0) * 255.0;
	int low = int(floor(position));
	int high = min(low + 1, 255);
	float a = texelFetch(uCameraLookup, ivec2(low, 0), 0).r;
	float b = texelFetch(uCameraLookup, ivec2(high, 0), 0).r;
	return mix(a, b, position - float(low));
}

vec3 cameraWorkingRGB(vec3 c) {
	return vec3(cameraWorkingCode(c.r), cameraWorkingCode(c.g), cameraWorkingCode(c.b));
}

float luma(vec3 c) {
	return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 toLinear(vec3 c) {
	return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

vec3 toGamma(vec3 c) {
	c = max(c, vec3(0.0));
	return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

vec3 rgbToLab(vec3 rgb) {
	vec3 c = toLinear(rgb);
	vec3 xyz = vec3(
		dot(c, vec3(0.4124564, 0.3575761, 0.1804375)) / 0.95047,
		dot(c, vec3(0.2126729, 0.7151522, 0.0721750)),
		dot(c, vec3(0.0193339, 0.1191920, 0.9503041)) / 1.08883
	);
	vec3 f = mix(7.787037 * xyz + 16.0 / 116.0, pow(max(xyz, vec3(0.0)), vec3(1.0 / 3.0)), step(vec3(0.008856), xyz));
	return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}

vec3 labToRgb(vec3 lab) {
	float y = (lab.x + 16.0) / 116.0;
	vec3 f = vec3(y + lab.y / 500.0, y, y - lab.z / 200.0);
	vec3 xyz = mix((f - 16.0 / 116.0) / 7.787037, f * f * f, step(vec3(6.0 / 29.0), f)) * vec3(0.95047, 1.0, 1.08883);
	vec3 rgb = vec3(
		dot(xyz, vec3(3.2404542, -1.5371385, -0.4985314)),
		dot(xyz, vec3(-0.9692660, 1.8760108, 0.0415560)),
		dot(xyz, vec3(0.0556434, -0.2040259, 1.0572252))
	);
	return clamp(toGamma(rgb), 0.0, 1.0);
}

float rectMask(vec4 rect, vec2 uv, float expand) {
	if (rect.z <= rect.x + 1e-4 || rect.w <= rect.y + 1e-4) return 0.0;
	vec2 c = (rect.xy + rect.zw) * 0.5;
	vec2 h = abs(rect.zw - rect.xy) * 0.5 * expand;
	vec2 d = abs(uv - c) / max(h, vec2(1e-4));
	return 1.0 - smoothstep(0.72, 1.15, max(d.x, d.y));
}

// Soft lip ellipse used only to pull back the warm/bright tone on the mouth: a full
// tint turns lips orange and reads as makeup rather than skin.
float lipAttenuation(vec4 rect, vec2 uv) {
	if (rect.z <= rect.x + 1e-4 || rect.w <= rect.y + 1e-4) return 1.0;
	vec2 c = (rect.xy + rect.zw) * 0.5;
	vec2 r = max((rect.zw - rect.xy) * vec2(0.65, 0.75), vec2(1e-4));
	float d = length((uv - c) / r);
	return 1.0 - 0.45 * (1.0 - smoothstep(0.35, 1.10, d));
}

// Face roll from the two eye boxes, in face-normalized units (same convention as the
// slimming grid builder). Keeps the mask ellipse and warp aligned with a tilted head.
float faceRoll(vec4 eyeL, vec4 eyeR, vec2 fc, vec2 fh) {
	if (eyeL.z <= eyeL.x + 1e-4 || eyeR.z <= eyeR.x + 1e-4 || eyeL.w <= eyeL.y + 1e-4 || eyeR.w <= eyeR.y + 1e-4) return 0.0;
	vec2 a = ((eyeL.xy + eyeL.zw) * 0.5 - fc) / max(fh, vec2(1e-4));
	vec2 b = ((eyeR.xy + eyeR.zw) * 0.5 - fc) / max(fh, vec2(1e-4));
	if (a.x > b.x) { vec2 t = a; a = b; b = t; }
	vec2 d = b - a;
	if (dot(d, d) < 1e-5) return 0.0;
	return clamp(atan(d.y, d.x), -0.8, 0.8);
}

float basis4(float t, int i) {
	float c = clamp(t, 0.0, 1.0);
	float om = 1.0 - c;
	float c2 = c * c;
	float c3 = c2 * c;
	if (i == 0) return om * om * om / 6.0;
	if (i == 1) return (3.0 * c3 - 6.0 * c2 + 4.0) / 6.0;
	if (i == 2) return (-3.0 * c3 + 3.0 * c2 + 3.0 * c + 1.0) / 6.0;
	return c3 / 6.0;
}

vec3 videoAt(vec2 uv) {
	vec3 c = texture(uVideo, clamp(uv, 0.0, 1.0)).rgb;
	if (uCameraLookupActive > 0.5) c = cameraWorkingRGB(c);
	return c;
}

void main() {
	vec2 uv = vUv;
	vec2 q = max(uSize, vec2(1.0));
	vec2 sampleUv = uv;
	vec3 outRgb = videoAt(uv);

	bool hasFace = uFaceActive > 0.5 && uFace.z > uFace.x + 0.02 && uFace.w > uFace.y + 0.02;
	vec2 faceCenter = vec2(0.5, 0.45);
	vec2 faceHalf = vec2(0.16, 0.20);
	if (hasFace) {
		faceCenter = (uFace.xy + uFace.zw) * 0.5;
		faceHalf = max((uFace.zw - uFace.xy) * 0.5, vec2(0.03));
	}
	float roll = hasFace ? faceRoll(uEyeL, uEyeR, faceCenter, faceHalf) : 0.0;
	float rollC = cos(roll);
	float rollS = sin(roll);

	if (uBeautyEnabled > 0.5) {
		// 1. B-spline slimming grid (14x16 control grid, evaluated in the face-aligned
		//    roll frame so an inclined head slims along its cheeks, not the screen axes).
		if (uLook.w > 0.001 && uFacePresence > 0.001) {
			vec2 raw = (uv - faceCenter) / max(faceHalf, vec2(1e-4));
			vec2 f = vec2(rollC * raw.x + rollS * raw.y, -rollS * raw.x + rollC * raw.y);
			vec2 dom = (f + 1.25) / 2.5;
			if (dom.x > 0.0 && dom.x < 1.0 && dom.y > 0.0 && dom.y < 1.0) {
				vec2 s = dom * vec2(float(COLS - 3), float(ROWS - 3));
				ivec2 i0 = ivec2(clamp(floor(s), vec2(0.0), vec2(float(COLS - 4), float(ROWS - 4))));
				float tx = s.x - float(i0.x);
				float ty = s.y - float(i0.y);
				float bx[4];
				float by[4];
				for (int k = 0; k < 4; k++) {
					bx[k] = basis4(tx, k);
					by[k] = basis4(ty, k);
				}
				vec2 disp = vec2(0.0);
				for (int dj = 0; dj < 4; dj++) {
					for (int di = 0; di < 4; di++) {
						int idx = (i0.y + dj) * COLS + (i0.x + di);
						vec4 pair = uSlimPairs[idx >> 1];
						vec2 delta = ((idx & 1) == 0) ? pair.xy : pair.zw;
						disp += delta * (bx[di] * by[dj]);
					}
				}
				// Taper the warp to zero at the domain border; without this the sampling
				// offset jumped from full strength to zero at the edge of the face box and
				// drew a moving seam across the background as the tracked face drifted.
				float edge = smoothstep(0.0, 0.16, dom.x) * (1.0 - smoothstep(0.84, 1.0, dom.x))
					* smoothstep(0.0, 0.16, dom.y) * (1.0 - smoothstep(0.84, 1.0, dom.y));
				disp *= uLook.w * clamp(uFacePresence, 0.0, 1.0) * edge;
				float mag = length(disp);
				if (mag > uMaxDisp && mag > 1e-6) disp *= uMaxDisp / mag;
				vec2 dispWorld = vec2(rollC * disp.x - rollS * disp.y, rollS * disp.x + rollC * disp.y);
				sampleUv = uv + dispWorld * faceHalf;
			}
		}

		vec3 c0 = videoAt(sampleUv);
		vec3 cc = clamp(c0, 0.0, 1.0);
		float yl = luma(cc);
		float cb = -0.168736 * cc.r - 0.331264 * cc.g + 0.5 * cc.b + 0.5;
		float cr = 0.5 * cc.r - 0.418688 * cc.g - 0.081312 * cc.b + 0.5;
		vec2 skinDelta = (vec2(cb, cr) - vec2(0.415, 0.61)) / 0.085;
		float skin = exp(-0.5 * dot(skinDelta, skinDelta));
		vec2 fbDelta = (vec2(cb, cr) - vec2(0.46, 0.59)) / 0.12;
		float fallback = exp(-0.5 * dot(fbDelta, fbDelta));
		float light = smoothstep(0.12, 0.28, yl) * (1.0 - smoothstep(0.92, 1.0, yl)) * smoothstep(0.04, 0.09, cr - cb);
		skin *= light;
		fallback *= light;

		// Keep the tone/smoothing gain continuous whether or not Vision has a face box yet:
		// without a face the whole skin mask gets the same weight a tracked face gets inside
		// its ellipse, so face detection appearing/disappearing does not step brightness.
		// Masks follow the warped source coordinate so the face ellipse and feature guard stay
		// glued to the displayed face at every slimming strength instead of sliding off it.
		vec2 maskUv = sampleUv;
		float faceMask = 1.0;
		if (hasFace) {
			// Same 0.48 vertical anchor and 1.6x/2.0x expansion as the Oil-style mask, rotated
			// with the face so the ellipse follows a tilted head instead of clipping a cheek.
			vec2 raw = (maskUv - faceCenter) / max(faceHalf, vec2(1e-4));
			vec2 rot = vec2(rollC * raw.x + rollS * raw.y, -rollS * raw.x + rollC * raw.y);
			float ellipse = length((rot - vec2(0.0, -0.04)) / vec2(1.60, 2.00));
			faceMask = 1.0 - smoothstep(0.60, 1.0, ellipse);
		}
		float baseSkin = mix(fallback, skin, 0.72);
		// Inside the tracked face ellipse the chroma skin probability still gates the mask:
		// hair, eyes and dark clothes inside the ellipse are never blurred or brightened.
		// presence blends the tracked mask in/out smoothly so the entrance never pops.
		float regionMask = mix(baseSkin, skin * faceMask, clamp(uFacePresence, 0.0, 1.0));
		// Softly protect the eyes and lips from the smoothing pass: a wide feathered guard
		// keeps lashes, pupils and lip edges crisp without leaving a visible selection box.
		float featureGuard = max(
			max(rectMask(uEyeL, maskUv, 1.35), rectMask(uEyeR, maskUv, 1.35)),
			rectMask(uMouth, maskUv, 1.25));
		float smoothMask = regionMask * (1.0 - featureGuard);
		// Tone only pulls back on the lips; the eyes may brighten slightly with the skin.
		float toneMask = regionMask * lipAttenuation(uMouth, maskUv);

		outRgb = c0;
		// 2. Bilateral skin smoothing: an Oil-style 9x9 lattice on a tight face-relative
		//    radius (~4-5 px on a 1080p face) so pore-scale texture is evened out while
		//    eyes, lips and hair keep their edges. The same kernel constants are shared by
		//    the native Metal/HLSL/WGSL shaders, the CPU fallback and the live preview.
		vec2 kernelHalf = mix(vec2(0.16, 0.20), faceHalf, clamp(uFacePresence, 0.0, 1.0));
		float faceWpx = max(kernelHalf.x * 2.0 * q.x, 24.0);
		float smoothStrength = clamp(uLook.x, 0.0, 1.0);
		if (smoothStrength > 0.001 && smoothMask > 0.001) {
			float rad = max(faceWpx * 0.008, 1.0);
			float stepPx = rad * 0.25;
			vec3 sum = c0;
			float wsum = 1.0;
			for (int dy = -4; dy <= 4; dy++) {
				for (int dx = -4; dx <= 4; dx++) {
					if (dx == 0 && dy == 0) continue;
					vec2 off = vec2(float(dx), float(dy)) * stepPx / q;
					vec3 s = videoAt(sampleUv + off);
					vec3 delta = s - c0;
					float spatial = float(dx * dx + dy * dy) / 16.0;
					float w = exp(-0.5 * (spatial + dot(delta, delta) / (0.22 * 0.22)));
					sum += s * w;
					wsum += w;
				}
			}
			float retain = mix(0.35, 0.05, smoothStrength);
			outRgb = mix(c0, sum / wsum, smoothMask * smoothStrength * (1.0 - retain));
		}
		// 3. Lab tone: linear brighten with shadow preservation (L 24-54) and highlight
		//    roll-off (68-96), plus warm/rosy skin tint with lips pulled back.
		if (uLook.y > 0.001 || uLook.z > 0.001) {
			vec3 lab = rgbToLab(outRgb);
			float eb = clamp(uLook.y, 0.0, 1.0);
			float et = clamp(uLook.z, 0.0, 1.0);
			float shadow = smoothstep(24.0, 54.0, lab.x);
			float peak = max(lab.x, max(outRgb.r, max(outRgb.g, outRgb.b)) * 100.0 * 0.86);
			float roll = 1.0 - smoothstep(68.0, 96.0, peak);
			float lift = eb * 16.0 * shadow * roll;
			float chromaScale = 1.0 - 0.08 * clamp(lift / 16.0, 0.0, 1.0);
			lab.x += lift;
			lab.y = lab.y * chromaScale + et * 4.5 * shadow * roll;
			lab.z = lab.z * chromaScale + et * 11.0 * shadow * roll;
			outRgb = mix(outRgb, labToRgb(lab), toneMask);
		}
		// 4. Clarity: a soft-clipped highlight sharpen on the eyes and lips only, sampled at
		//    a face-scaled pitch so PiP and full-frame sharpening match. Skin stays smooth
		//    instead of having pores and blemishes amplified across the whole face.
		if (uClarity > 0.001) {
			float ec = clamp(uClarity, 0.0, 1.0);
			float clarityMask = featureGuard * clamp(uFacePresence, 0.0, 1.0);
			if (clarityMask > 0.001) {
				float detailPx = max(faceWpx * 0.003, 0.75);
				vec2 px = vec2(detailPx) / q;
				vec3 n = 0.25 * (
					videoAt(sampleUv + vec2(-px.x, 0.0)) +
					videoAt(sampleUv + vec2(px.x, 0.0)) +
					videoAt(sampleUv + vec2(0.0, -px.y)) +
					videoAt(sampleUv + vec2(0.0, px.y))
				);
				float detail = luma(c0 - n);
				float soft = detail / (1.0 + abs(detail) * 4.0);
				outRgb += vec3(soft * ec * 0.85 * clarityMask);
			}
		}
		outRgb = clamp(outRgb, 0.0, 1.0);
	}

	// 5. Background effect after beauty, linear light, background-only weighted blur.
	if (uBgMode != 0 && uMaskReady > 0.5) {
		vec2 maskUv = clamp(sampleUv, 0.0, 1.0);
		float person = clamp(texture(uMask, maskUv).r, 0.0, 1.0);
		float alpha = smoothstep(0.08, 0.88, person);
		vec3 fg = toLinear(outRgb);
		vec3 sourceBg = toLinear(videoAt(uv));
		vec3 targetBg = sourceBg;
		if (uBgMode == 1) {
			float qmin = min(q.x, q.y);
			float maxRPx = max(2.0, qmin * (0.02 + 0.10 * uBlur));
			vec3 bg = vec3(0.0);
			float wsum = 0.0;
			for (int k = 0; k < 24; k++) {
				float fk = float(k);
				float rk = sqrt((fk + 0.5) / 24.0);
				float ak = fk * 2.39996323;
				vec2 off = vec2(cos(ak), sin(ak)) * rk * maxRPx / q;
				vec2 suv = clamp(uv + off, 0.0, 1.0);
				float ps = clamp(texture(uMask, suv).r, 0.0, 1.0);
				float w = (1.0 - smoothstep(0.05, 0.35, ps)) * exp(-1.6 * rk * rk);
				if (w > 1e-4) {
					bg += toLinear(videoAt(suv)) * w;
					wsum += w;
				}
			}
			if (wsum < 1e-5) {
				bg = toLinear(videoAt(uv));
				wsum = 1.0;
			}
			bg /= wsum;
			sourceBg = bg;
			targetBg = bg;
		} else if (uBgMode == 2) {
			// Estimate what the background looks like right behind the person from a
			// small low-mask ring, so the foreground edge can be un-mixed from it.
			float qmin = min(q.x, q.y);
			float maxRPx = max(3.0, qmin * 0.018);
			vec3 sb = vec3(0.0);
			float sw = 0.0;
			for (int k = 0; k < 12; k++) {
				float fk = float(k);
				float rk = sqrt((fk + 0.5) / 12.0);
				float ak = fk * 2.39996323;
				vec2 off = vec2(cos(ak), sin(ak)) * rk * maxRPx / q;
				vec2 suv = clamp(uv + off, 0.0, 1.0);
				float ps = clamp(texture(uMask, suv).r, 0.0, 1.0);
				float w = 1.0 - smoothstep(0.05, 0.35, ps);
				if (w > 1e-4) {
					sb += toLinear(videoAt(suv)) * w;
					sw += w;
				}
			}
			if (sw > 1e-4) sourceBg = sb / sw;
			targetBg = uHasWallpaper > 0.5
				? toLinear(texture(uWallpaper, uv).rgb)
				: toLinear(vec3(0.07, 0.09, 0.15));
		}
		// Color decontamination: remove the old background contribution from edge
		// pixels before compositing them over the new backdrop.
		vec3 cleanFg = clamp((fg - (1.0 - alpha) * sourceBg) / max(alpha, 0.12), 0.0, 1.0);
		outRgb = toGamma(mix(targetBg, cleanFg, alpha));
	}

	outColor = vec4(clamp(outRgb, 0.0, 1.0), 1.0);
}`;

function compileShader(
	gl: WebGL2RenderingContext,
	type: number,
	source: string,
): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, source);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		console.error("[camera-fx] shader compile failed:", gl.getShaderInfoLog(shader));
		gl.deleteShader(shader);
		return null;
	}
	return shader;
}

/** Face roll from the eye boxes, in face-normalized units (same as the shader helper). */
export function faceRollFromBoxes(
	eyeL: ArrayLike<number> | null,
	eyeR: ArrayLike<number> | null,
	face: [number, number, number, number],
): number {
	if (!eyeL || !eyeR) return 0;
	if (
		eyeL[2] <= eyeL[0] + 1e-4 ||
		eyeL[3] <= eyeL[1] + 1e-4 ||
		eyeR[2] <= eyeR[0] + 1e-4 ||
		eyeR[3] <= eyeR[1] + 1e-4
	) {
		return 0;
	}
	const cx = (face[0] + face[2]) * 0.5;
	const cy = (face[1] + face[3]) * 0.5;
	const hx = (face[2] - face[0]) * 0.5 || 1;
	const hy = (face[3] - face[1]) * 0.5 || 1;
	let ax = ((eyeL[0] + eyeL[2]) * 0.5 - cx) / hx;
	let ay = ((eyeL[1] + eyeL[3]) * 0.5 - cy) / hy;
	let bx = ((eyeR[0] + eyeR[2]) * 0.5 - cx) / hx;
	let by = ((eyeR[1] + eyeR[3]) * 0.5 - cy) / hy;
	if (ax > bx) {
		[ax, ay, bx, by] = [bx, by, ax, ay];
	}
	const dx = bx - ax;
	const dy = by - ay;
	if (dx * dx + dy * dy < 1e-5) return 0;
	const roll = Math.atan2(dy, dx);
	return Math.max(-0.8, Math.min(0.8, roll));
}

/** Port of the native build_slim_pairs: 14×16 control displacements in face units. */
export function computeSlimGrid(faceData: Float32Array | null): {
	pairs: Float32Array;
	active: number;
} {
	const COLS = 14;
	const ROWS = 16;
	const pairs = new Float32Array((COLS * ROWS * 4) / 2);
	const smooth = (t: number) => {
		const c = Math.min(1, Math.max(0, t));
		return c * c * (3 - 2 * c);
	};
	const hasFace =
		!!faceData &&
		faceData.length >= 17 &&
		faceData[2] > faceData[0] + 0.01 &&
		faceData[3] > faceData[1] + 0.01;
	let face: [number, number, number, number];
	let pts: Array<[number, number]> = [];
	let gate = 1;
	let mouthValid = false;
	let mouthCenter: [number, number] = [0, 0];
	let mouthHalf: [number, number] = [0, 0];
	let cheekW = 0;
	let jawW = 0;
	if (hasFace && faceData) {
		face = [faceData[0], faceData[1], faceData[2], faceData[3]];
		const count = Math.max(0, Math.min(24, Math.round(faceData[16] || 0)));
		const cx = (face[0] + face[2]) * 0.5;
		const cy = (face[1] + face[3]) * 0.5;
		const hx = (face[2] - face[0]) * 0.5 || 1;
		const hy = (face[3] - face[1]) * 0.5 || 1;
		const eyeL = faceData.length >= 16 ? faceData.subarray(4, 8) : null;
		const eyeR = faceData.length >= 16 ? faceData.subarray(8, 12) : null;
		const roll = faceRollFromBoxes(eyeL, eyeR, face);
		const cr = Math.cos(roll);
		const sr = Math.sin(roll);
		for (let i = 0; i < count; i += 1) {
			const u = faceData[17 + i * 2];
			const v = faceData[17 + i * 2 + 1];
			const fx = (u - cx) / hx;
			const fy = (v - cy) / hy;
			if (Number.isFinite(u) && Number.isFinite(v) && fy > -0.6 && fy < 1.4) {
				// Rotate contour points into the face-aligned roll frame (same as the shader).
				const rx = cr * fx + sr * fy;
				const ry = -sr * fx + cr * fy;
				pts.push([rx, ry]);
				if (ry > -0.15 && ry < 0.45) cheekW = Math.max(cheekW, Math.abs(rx));
				if (ry >= 0.45 && ry < 1.15) jawW = Math.max(jawW, Math.abs(rx));
			}
		}
		// Mouth pin (keeps lips anchored while cheeks/jaw move) in the rotated frame.
		const mouth = faceData.subarray(12, 16);
		if (mouth.length === 4 && mouth[2] > mouth[0] + 1e-4 && mouth[3] > mouth[1] + 1e-4) {
			mouthValid = true;
			const mcx = ((mouth[0] + mouth[2]) * 0.5 - cx) / hx;
			const mcy = ((mouth[1] + mouth[3]) * 0.5 - cy) / hy;
			mouthCenter = [cr * mcx + sr * mcy, -sr * mcx + cr * mcy];
			const mhx = ((mouth[2] - mouth[0]) * 0.5) / hx;
			const mhy = ((mouth[3] - mouth[1]) * 0.5) / hy;
			mouthHalf = [
				(Math.abs(cr) * mhx + Math.abs(sr) * mhy) * 1.25,
				(Math.abs(sr) * mhx + Math.abs(cr) * mhy) * 1.25,
			];
		}
		// Oil-style gates: less slimming in profile, open mouth or when the jaw is already
		// narrow relative to the cheeks.
		const yaw = faceData.length > 66 ? faceData[66] : 0;
		const mouthOpen = faceData.length > 69 ? faceData[69] : 0;
		const yawRatio = Math.abs(yaw) / (Math.PI / 2);
		const yawVis = 1 - 0.85 * smooth((yawRatio - 0.35) / 0.43);
		const openSoft = 1 - 0.22 * Math.min(1, Math.max(0, mouthOpen));
		const shapeGain =
			cheekW > 0.05 && jawW > 0.05 ? 0.36 + 0.64 * smooth((jawW / cheekW - 0.66) / 0.22) : 1;
		gate = yawVis * openSoft * shapeGain;
	} else {
		face = [0.34, 0.25, 0.66, 0.65];
	}
	if (pts.length === 0) {
		pts = [
			[-0.72, 0.15],
			[-0.62, 0.65],
			[0.72, 0.15],
			[0.62, 0.65],
		];
	}
	const disp = new Float32Array(COLS * ROWS * 2);
	for (let j = 0; j < ROWS; j += 1) {
		for (let i = 0; i < COLS; i += 1) {
			const gx = -1.25 + 2.5 * (i / (COLS - 1));
			const gy = -1.25 + 2.5 * (j / (ROWS - 1));
			let w = 0;
			for (const p of pts) {
				const dx = (gx - p[0]) / 0.55;
				const dy = (gy - p[1]) / 0.65;
				const e = Math.exp(-0.5 * (dx * dx + dy * dy));
				if (e > w) w = e;
			}
			// Confine slimming to the outer cheeks and jaw line: the nose, eyes and mouth
			// must not drift sideways with the contour, or a strong slider reads as a warped
			// face instead of a slimmer one.
			const side = smooth((Math.abs(gx) - 0.4) / 0.45);
			const vert = smooth(gy / 0.4) * (1 - smooth((gy - 0.9) / 0.35));
			const taper = smooth((1.25 - Math.abs(gx)) / 0.35) * smooth((1.25 - Math.abs(gy)) / 0.35);
			const pin = mouthValid
				? 1 -
					smooth(
						(Math.max(
							Math.abs(gx - mouthCenter[0]) / Math.max(mouthHalf[0], 1e-4),
							Math.abs(gy - mouthCenter[1]) / Math.max(mouthHalf[1], 1e-4),
						) -
							0.65) /
							0.5,
					)
				: 0;
			const mag = 0.225 * w * side * vert * taper * gate * (1 - 0.92 * pin);
			const base = (j * COLS + i) * 2;
			disp[base] = (gx >= 0 ? 1 : -1) * mag;
			disp[base + 1] = 0;
		}
	}
	for (let pass = 0; pass < 2; pass += 1) {
		const prev = disp.slice();
		for (let j = 0; j < ROWS; j += 1) {
			for (let i = 0; i < COLS; i += 1) {
				let sx = 0;
				let sy = 0;
				let n = 0;
				for (let dj = -1; dj <= 1; dj += 1) {
					for (let di = -1; di <= 1; di += 1) {
						const ii = i + di;
						const jj = j + dj;
						if (ii >= 0 && ii < COLS && jj >= 0 && jj < ROWS) {
							const off = (jj * COLS + ii) * 2;
							sx += prev[off];
							sy += prev[off + 1];
							n += 1;
						}
					}
				}
				const out = (j * COLS + i) * 2;
				disp[out] = sx / n;
				disp[out + 1] = sy / n;
			}
		}
	}
	// Oil-style fixed border rings: the outer 3 control rings stay zero so the B-spline
	// field has no energy at the domain border.
	for (let j = 0; j < ROWS; j += 1) {
		for (let i = 0; i < COLS; i += 1) {
			if (i < 3 || i >= COLS - 3 || j < 3 || j >= ROWS - 3) {
				const out = (j * COLS + i) * 2;
				disp[out] = 0;
				disp[out + 1] = 0;
			}
		}
	}
	for (let idx = 0; idx < COLS * ROWS; idx += 1) {
		const vi = idx >> 1;
		const d0 = disp[idx * 2];
		const d1 = disp[idx * 2 + 1];
		if ((idx & 1) === 0) {
			pairs[vi * 4] = d0;
			pairs[vi * 4 + 1] = d1;
		} else {
			pairs[vi * 4 + 2] = d0;
			pairs[vi * 4 + 3] = d1;
		}
	}
	return { pairs, active: 1 };
}

export function createCameraEffectsProcessor(raw: MediaStream): CameraEffectsProcessor | null {
	if (typeof document === "undefined") return null;
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.autoplay = true;
	video.srcObject = raw;
	const canvas = document.createElement("canvas");
	canvas.width = 1920;
	canvas.height = 1080;
	const outCanvas = document.createElement("canvas");
	outCanvas.width = 1920;
	outCanvas.height = 1080;
	const outCtx = outCanvas.getContext("2d");
	if (!outCtx) return null;
	const gl = canvas.getContext("webgl2", {
		alpha: false,
		antialias: false,
		depth: false,
		stencil: false,
		preserveDrawingBuffer: false,
	});
	if (!gl) return null;

	const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
	const fs = compileShader(gl, gl.FRAGMENT_SHADER, CAMERA_FRAGMENT_SHADER);
	const program = gl.createProgram();
	if (!vs || !fs || !program) {
		if (vs) gl.deleteShader(vs);
		if (fs) gl.deleteShader(fs);
		video.srcObject = null;
		return null;
	}
	gl.attachShader(program, vs);
	gl.attachShader(program, fs);
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		console.error("[camera-fx] program link failed:", gl.getProgramInfoLog(program));
		gl.deleteProgram(program);
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		video.srcObject = null;
		return null;
	}
	const bindProgram = gl.useProgram.bind(gl);
	bindProgram(program);

	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const aPos = gl.getAttribLocation(program, "aPos");
	gl.enableVertexAttribArray(aPos);
	gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

	const makeTexture = (unit: number): WebGLTexture | null => {
		const tex = gl.createTexture();
		gl.activeTexture(gl.TEXTURE0 + unit);
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return tex;
	};
	const videoTex = makeTexture(0);
	const maskTex = makeTexture(1);
	const wallpaperTex = makeTexture(2);
	const lookupTex = makeTexture(3);
	if (!videoTex || !maskTex || !wallpaperTex || !lookupTex) return null;
	gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
	gl.bindTexture(gl.TEXTURE_2D, maskTex);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
	gl.bindTexture(gl.TEXTURE_2D, wallpaperTex);
	gl.texImage2D(
		gl.TEXTURE_2D,
		0,
		gl.RGBA,
		1,
		1,
		0,
		gl.RGBA,
		gl.UNSIGNED_BYTE,
		new Uint8Array([20, 24, 38, 255]),
	);
	// 256×1 R32F camera working-space ramp, filled asynchronously by the native builder.
	// R32F is not texture-filterable without OES_texture_float_linear: with the LINEAR
	// filter makeTexture() set, the texture is incomplete and texelFetch returns 0, which
	// turns every camera pixel black once the ramp is active. NEAREST keeps it readable.
	gl.activeTexture(gl.TEXTURE3);
	gl.bindTexture(gl.TEXTURE_2D, lookupTex);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([0]));
	gl.activeTexture(gl.TEXTURE0);

	const u = (name: string) => gl.getUniformLocation(program, name);
	const uniforms = {
		video: u("uVideo"),
		mask: u("uMask"),
		wallpaper: u("uWallpaper"),
		size: u("uSize"),
		look: u("uLook"),
		clarity: u("uClarity"),
		beauty: u("uBeautyEnabled"),
		facePresence: u("uFacePresence"),
		maxDisp: u("uMaxDisp"),
		slimPairs: u("uSlimPairs"),
		face: u("uFace"),
		eyeL: u("uEyeL"),
		eyeR: u("uEyeR"),
		mouth: u("uMouth"),
		faceActive: u("uFaceActive"),
		bgMode: u("uBgMode"),
		blur: u("uBlur"),
		maskReady: u("uMaskReady"),
		hasWallpaper: u("uHasWallpaper"),
		cameraLookup: u("uCameraLookup"),
		cameraLookupActive: u("uCameraLookupActive"),
	};
	gl.uniform1i(uniforms.video, 0);
	gl.uniform1i(uniforms.mask, 1);
	gl.uniform1i(uniforms.wallpaper, 2);
	gl.uniform1i(uniforms.cameraLookup, 3);
	gl.uniform1f(uniforms.cameraLookupActive, 0);

	let look: CameraLookPrefs = cameraLookPrefsFromRecordingPrefs({});
	let faceData: Float32Array | null = null;
	let faceObservedAt = 0;
	let faceVelocity: FaceVelocity = { x: 0, y: 0 };
	let faceRawPrevious: Float32Array | null = null;
	let facePresence = 0;
	let faceMisses = 0;
	let slimPairsSmoothed = new Float32Array(112 * 4);
	let slimPairsReady = false;
	let maskData: Uint8Array | null = null;
	let uploadedMask: Uint8Array | null = null;
	let maskReady = false;
	let wallpaperPainted = false;
	let wallpaperImage: HTMLImageElement | null = null;
	let wallpaperRequested = false;
	let wallpaperCanvas: HTMLCanvasElement | null = null;
	let avatarModel: AvatarGlbModel | null = null;
	let avatarModelId = "";
	let alive = true;
	// Same ColorSync ramp the native compositor binds for preview/export: preview and editor
	// show identical colors. Until it arrives (or where the bridge is absent) the shader
	// keeps the unconverted camera codes.
	void cameraColorLookup()
		.then((lut) => {
			if (!alive || !lut || lut.length !== 256) return;
			gl.activeTexture(gl.TEXTURE3);
			gl.bindTexture(gl.TEXTURE_2D, lookupTex);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 256, 1, 0, gl.RED, gl.FLOAT, lut);
			gl.activeTexture(gl.TEXTURE0);
			gl.uniform1f(uniforms.cameraLookupActive, 1);
		})
		.catch(() => undefined);
	let faceAnalysisBusy = false;
	let segmentAnalysisBusy = false;
	let analysisTimer: ReturnType<typeof setInterval> | null = null;
	let rafId = 0;
	let videoFrameId = 0;
	let frameLoopStarted = false;
	let framePainted = false;
	let lastDrawAt = 0;
	let drawWatchdog: ReturnType<typeof setInterval> | null = null;
	const frameListeners = new Set<() => void>();
	const notifyFrame = () => {
		for (const listener of frameListeners) {
			try {
				listener();
			} catch {
				// A preview listener failing must never break the recording stream.
			}
		}
	};

	const paintWallpaper = () => {
		if (!alive) return;
		const w = canvas.width;
		const h = canvas.height;
		if (!wallpaperCanvas) wallpaperCanvas = document.createElement("canvas");
		wallpaperCanvas.width = w;
		wallpaperCanvas.height = h;
		const wc = wallpaperCanvas;
		const ctx = wc.getContext("2d");
		if (!ctx) return;
		const paint = look.wallpaper ?? "";
		const piece = classifyWallpaper(paint);
		if (piece.kind === "color") {
			ctx.fillStyle = piece.value;
			ctx.fillRect(0, 0, w, h);
		} else if (piece.kind === "gradient") {
			const parsed = parseCssGradient(piece.value);
			if (parsed && parsed.type === "linear") {
				const angle = resolveLinearGradientAngle(parsed.descriptor);
				const points = getLinearGradientPoints(angle, w, h);
				const gradient = ctx.createLinearGradient(points.x0, points.y0, points.x1, points.y1);
				for (const stop of parsed.stops) gradient.addColorStop(stop.offset, stop.color);
				ctx.fillStyle = gradient;
			} else {
				ctx.fillStyle = "rgb(17, 24, 39)";
			}
			ctx.fillRect(0, 0, w, h);
		} else if (piece.kind === "image") {
			if (!wallpaperRequested) {
				wallpaperRequested = true;
				let url: string | null = null;
				try {
					url = resolveImageWallpaperUrl(piece.path);
				} catch {
					url = null;
				}
				if (url) {
					const image = new Image();
					image.onload = () => {
						if (!alive) return;
						wallpaperImage = image;
						paintWallpaper();
					};
					image.onerror = () => undefined;
					image.src = url;
				}
			}
			if (wallpaperImage && wallpaperImage.naturalWidth > 0) {
				const scale = Math.max(w / wallpaperImage.naturalWidth, h / wallpaperImage.naturalHeight);
				const dw = wallpaperImage.naturalWidth * scale;
				const dh = wallpaperImage.naturalHeight * scale;
				ctx.drawImage(wallpaperImage, (w - dw) / 2, (h - dh) / 2, dw, dh);
			} else {
				ctx.fillStyle = "rgb(17, 24, 39)";
				ctx.fillRect(0, 0, w, h);
			}
		} else {
			ctx.fillStyle = "rgb(17, 24, 39)";
			ctx.fillRect(0, 0, w, h);
		}
		if (!alive || !gl.isContextLost()) {
			gl.activeTexture(gl.TEXTURE2);
			gl.bindTexture(gl.TEXTURE_2D, wallpaperTex);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wc);
			wallpaperPainted = true;
		}
	};

	const applyPrefs = (prefs: RecordingCameraLookSource | null | undefined) => {
		const next = cameraLookPrefsFromRecordingPrefs(prefs);
		const wallpaperChanged = next.wallpaper !== look.wallpaper || next.bgMode !== look.bgMode;
		look = next;
		if (!look.beauty && !look.avatarEnabled) {
			faceData = null;
			facePresence = 0;
			faceMisses = 0;
			faceVelocity = { x: 0, y: 0 };
			faceRawPrevious = null;
			slimPairsReady = false;
		}
		if (look.bgMode === 2 && (wallpaperChanged || !wallpaperPainted)) {
			wallpaperImage = null;
			wallpaperRequested = false;
			paintWallpaper();
		}
		if (look.avatarEnabled && !isProceduralAvatarPack(look.avatarPackId)) {
			if (avatarModelId !== look.avatarPackId) {
				avatarModelId = look.avatarPackId;
				avatarModel = null;
				void getAvatarModel(look.avatarPackId)
					.then((loaded) => {
						if (alive && avatarModelId === look.avatarPackId) avatarModel = loaded;
					})
					.catch(() => undefined);
			}
		} else if (isProceduralAvatarPack(look.avatarPackId)) {
			avatarModel = null;
			avatarModelId = look.avatarPackId;
		}
	};

	const analyze = () => {
		if (!alive || video.readyState < 2) return;
		const wantFace = (look.beauty || look.avatarEnabled) && !faceAnalysisBusy;
		const wantSegment = !look.avatarEnabled && look.bgMode !== 0 && !segmentAnalysisBusy;
		if (!wantFace && !wantSegment) return;
		try {
			const analysisCanvas = analysisCanvasRef;
			if (!analysisCanvas || !analysisContext) return;
			analysisContext.drawImage(video, 0, 0, SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
			const image = analysisContext.getImageData(0, 0, SEGMENTATION_WIDTH, SEGMENTATION_HEIGHT);
			const rgba = new Uint8Array(image.data.buffer);
			if (wantSegment) {
				segmentAnalysisBusy = true;
				void segmentCameraFrame(rgba)
					.then((mask) => {
						if (alive && mask) maskData = mask;
					})
					.catch(() => undefined)
					.finally(() => {
						segmentAnalysisBusy = false;
					});
			}
			if (wantFace) {
				faceAnalysisBusy = true;
				void detectCameraFace(rgba)
					.then((face) => {
						if (!alive) return;
						const now = performance.now();
						if (face && face.length >= 17) {
							faceMisses = 0;
							const observedGap = now - faceObservedAt;
							const previousRaw = observedGap > 250 ? null : faceRawPrevious;
							const dtMs = faceRawPrevious ? observedGap : 0;
							faceVelocity = updateFaceVelocity(
								previousRaw,
								face,
								dtMs,
								previousRaw ? faceVelocity : { x: 0, y: 0 },
							);
							faceRawPrevious = new Float32Array(face.subarray(0, 4));
							// Extrapolate the previous filtered track to this observation before
							// filtering, then follow with a tighter (but still jitter-safe) dead-band
							// while moving so a steadily moving head stays locked.
							const previousPredicted = predictFaceTrack(faceData, faceVelocity, observedGap);
							const moving = Math.hypot(faceVelocity.x, faceVelocity.y) >= FACE_VELOCITY_MIN_SPEED;
							faceData = smoothFaceTracking(
								previousPredicted,
								face,
								moving ? FACE_GEOMETRY_MOVING_DEADBAND : FACE_GEOMETRY_DEADBAND,
							);
							faceObservedAt = now;
							facePresence = advanceFacePresence(facePresence, true);
						} else {
							faceRawPrevious = null;
							faceVelocity = { x: 0, y: 0 };
							faceMisses += 1;
							// Hold the last pose and full presence across a few transient Vision misses;
							// dimming on a single miss made the smoothing/brightening pulse every time
							// the detector blinked, which read as a flickering face.
							if (faceMisses > FACE_MISS_HOLD) {
								facePresence = advanceFacePresence(facePresence, false);
							}
							if (facePresence <= 0) {
								faceData = null;
								slimPairsReady = false;
							}
						}
					})
					.catch(() => undefined)
					.finally(() => {
						faceAnalysisBusy = false;
					});
			}
		} catch {
			// Analysis failures simply leave the previous mask/face in place.
		}
	};

	const analysisCanvasRef = document.createElement("canvas");
	analysisCanvasRef.width = SEGMENTATION_WIDTH;
	analysisCanvasRef.height = SEGMENTATION_HEIGHT;
	const analysisContext = analysisCanvasRef.getContext("2d", { willReadFrequently: true });

	const draw = () => {
		if (!alive) return;
		if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;
		lastDrawAt = performance.now();
		const targetW = Math.min(1920, video.videoWidth);
		const targetH = Math.max(1, Math.round((targetW * video.videoHeight) / video.videoWidth));
		if (outCanvas.width !== targetW || outCanvas.height !== targetH) {
			outCanvas.width = targetW;
			outCanvas.height = targetH;
		}
		if (canvas.width !== targetW || canvas.height !== targetH) {
			canvas.width = targetW;
			canvas.height = targetH;
			if (look.bgMode === 2) paintWallpaper();
		}
		const now = performance.now();
		const face = predictFaceTrack(faceData, faceVelocity, now - faceObservedAt);
		if (look.avatarEnabled) {
			// Virtual avatar replaces the camera person entirely: preview (and the baked
			// Windows/Linux recording) draws the same figure, driven by tracked expression.
			outCtx.clearRect(0, 0, targetW, targetH);
			if (look.bgMode === 2 && wallpaperCanvas) {
				outCtx.drawImage(wallpaperCanvas, 0, 0, targetW, targetH);
			} else {
				drawAvatarBackdrop(outCtx, targetW, targetH);
			}
			drawAvatarFigure(outCtx, targetW, targetH, {
				packId: look.avatarPackId,
				model: avatarModel,
				size: look.avatarSize,
				pose: avatarPoseFromFace(face, now),
			});
			framePainted = true;
			notifyFrame();
			return;
		}
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, videoTex);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
		if (maskData && maskData !== uploadedMask) {
			uploadedMask = maskData;
			gl.activeTexture(gl.TEXTURE1);
			gl.bindTexture(gl.TEXTURE_2D, maskTex);
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.R8,
				SEGMENTATION_WIDTH,
				SEGMENTATION_HEIGHT,
				0,
				gl.RED,
				gl.UNSIGNED_BYTE,
				maskData,
			);
			maskReady = true;
		}
		gl.uniform2f(uniforms.size, canvas.width, canvas.height);
		gl.uniform4f(uniforms.look, look.smooth, look.brighten, look.tone, look.slim);
		gl.uniform1f(uniforms.clarity, look.clarity);
		gl.uniform1f(uniforms.beauty, look.beauty ? 1 : 0);
		gl.uniform1f(uniforms.facePresence, facePresence);
		gl.uniform1f(uniforms.maxDisp, 0.32);
		// Rebuild the slim grid from the predicted face, then low-pass the grid itself: contour
		// points still carry sub-pixel Vision noise that would otherwise warp the cheeks a
		// different way on every detection.
		const hasFace = !!face && face.length >= 17 && face[2] > face[0] + 0.02;
		const nextGrid = computeSlimGrid(face).pairs;
		if (!slimPairsReady || !hasFace) {
			slimPairsSmoothed.set(nextGrid);
			slimPairsReady = true;
		} else {
			for (let i = 0; i < nextGrid.length; i += 1) {
				slimPairsSmoothed[i] += (nextGrid[i] - slimPairsSmoothed[i]) * SLIM_GRID_SMOOTHING;
			}
		}
		gl.uniform4fv(uniforms.slimPairs, slimPairsSmoothed);
		gl.uniform4f(uniforms.face, face?.[0] ?? 0, face?.[1] ?? 0, face?.[2] ?? 0, face?.[3] ?? 0);
		gl.uniform4f(uniforms.eyeL, face?.[4] ?? 0, face?.[5] ?? 0, face?.[6] ?? 0, face?.[7] ?? 0);
		gl.uniform4f(uniforms.eyeR, face?.[8] ?? 0, face?.[9] ?? 0, face?.[10] ?? 0, face?.[11] ?? 0);
		gl.uniform4f(
			uniforms.mouth,
			face?.[12] ?? 0,
			face?.[13] ?? 0,
			face?.[14] ?? 0,
			face?.[15] ?? 0,
		);
		gl.uniform1f(uniforms.faceActive, hasFace ? 1 : 0);
		gl.uniform1i(uniforms.bgMode, look.bgMode);
		gl.uniform1f(uniforms.blur, look.blur);
		gl.uniform1f(uniforms.maskReady, maskReady ? 1 : 0);
		gl.uniform1f(uniforms.hasWallpaper, wallpaperPainted ? 1 : 0);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		outCtx.drawImage(canvas, 0, 0, targetW, targetH);
		framePainted = true;
		notifyFrame();
	};

	type FrameCallbackVideo = {
		requestVideoFrameCallback?: (callback: (now: number, metadata: unknown) => void) => number;
		cancelVideoFrameCallback?: (handle: number) => void;
	};
	const frameVideo = video as unknown as FrameCallbackVideo;
	// Draw once per camera frame instead of at display refresh: the processed canvas is a
	// 30 fps capture stream, and redrawing a 30 fps source at 60 Hz made captureStream pick
	// frames on a drifting clock, which showed up as micro-judder in every live preview.
	const scheduleNextFrame = () => {
		if (!alive) return;
		if (frameVideo.requestVideoFrameCallback) {
			videoFrameId = frameVideo.requestVideoFrameCallback(() => {
				if (!alive) return;
				draw();
				scheduleNextFrame();
			});
			return;
		}
		rafId = requestAnimationFrame(() => {
			if (!alive) return;
			draw();
			scheduleNextFrame();
		});
	};

	let resolveReady: (() => void) | null = null;
	const ready = new Promise<void>((resolve) => {
		resolveReady = resolve;
	});
	let metadataReady = false;
	let prefsReady = false;
	const maybeReady = () => {
		if (metadataReady && prefsReady) resolveReady?.();
	};
	let prefsUnsubscribe: (() => void) | undefined;
	const initialPrefs = window.electronAPI?.getRecordingPrefs?.();
	if (initialPrefs && typeof initialPrefs.then === "function") {
		void initialPrefs
			.then((prefs) => applyPrefs(prefs as RecordingCameraLookSource))
			.catch(() => undefined)
			.finally(() => {
				prefsReady = true;
				maybeReady();
			});
	} else {
		prefsReady = true;
	}
	prefsUnsubscribe = window.electronAPI?.onRecordingPrefsChanged?.((prefs) =>
		applyPrefs(prefs as RecordingCameraLookSource),
	);

	const startPlayback = () => {
		if (!alive) return;
		const width = video.videoWidth || 1280;
		const height = video.videoHeight || 720;
		const targetW = Math.min(1920, width);
		const targetH = Math.max(1, Math.round((targetW * height) / width));
		if (outCanvas.width !== targetW || outCanvas.height !== targetH) {
			outCanvas.width = targetW;
			outCanvas.height = targetH;
		}
		if (canvas.width !== targetW || canvas.height !== targetH) {
			canvas.width = targetW;
			canvas.height = targetH;
		}
		metadataReady = true;
		maybeReady();
		if (!frameLoopStarted) {
			frameLoopStarted = true;
			scheduleNextFrame();
			// Paint immediately when the first frame is already decodable so the processed
			// stream never waits a full callback/watchdog tick before showing the camera.
			if (video.readyState >= 2) draw();
			// Safety net for the frame-callback path: if the runtime never delivers a frame
			// callback (or stops delivering one while the stream is alive), keep painting so
			// the recorded camera track and every preview never freeze on an old frame.
			if (frameVideo.requestVideoFrameCallback) {
				drawWatchdog = setInterval(() => {
					if (!alive) return;
					if (performance.now() - lastDrawAt > 60) draw();
				}, 33);
			}
		}
		// Detect at 30 Hz independently of segmentation so a slow mask pass can never
		// throttle face tracking; between detections draw() extrapolates the face.
		if (!analysisTimer) analysisTimer = setInterval(analyze, 33);
	};
	video.addEventListener("loadedmetadata", startPlayback);
	if (video.readyState >= 1) startPlayback();
	void video.play().catch(() => undefined);

	const stream = outCanvas.captureStream(30);
	processedStreams.add(stream);
	processedFrames.set(stream, {
		canvas: outCanvas,
		hasFrame: () => framePainted,
		subscribe(listener) {
			frameListeners.add(listener);
			return () => {
				frameListeners.delete(listener);
			};
		},
	});

	return {
		stream,
		ready,
		stop() {
			if (!alive) return;
			alive = false;
			if (rafId) cancelAnimationFrame(rafId);
			if (videoFrameId) frameVideo.cancelVideoFrameCallback?.(videoFrameId);
			if (drawWatchdog) clearInterval(drawWatchdog);
			if (analysisTimer) clearInterval(analysisTimer);
			video.removeEventListener("loadedmetadata", startPlayback);
			prefsUnsubscribe?.();
			stream.getTracks().forEach((track) => track.stop());
			processedStreams.delete(stream);
			processedFrames.delete(stream);
			frameListeners.clear();
			video.pause();
			video.srcObject = null;
			gl.deleteProgram(program);
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			gl.deleteTexture(videoTex);
			gl.deleteTexture(maskTex);
			gl.deleteTexture(wallpaperTex);
			gl.deleteTexture(lookupTex);
			analysisCanvasRef.width = 0;
			analysisCanvasRef.height = 0;
		},
	};
}
