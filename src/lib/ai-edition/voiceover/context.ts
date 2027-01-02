// Read-only voiceover project context shared by the CLI, MCP and the editor.
// Everything here is pure (no IO, no DOM): the document is the only input.
import type { AxcutDocument, VoiceoverScreenClip, VoiceoverState } from "../schema";
import { auditVoiceover } from "./audit";
import type { ScreenGap } from "./screen";
import { resolveScreenGaps, screenClipDurationMs } from "./screen";

export interface ScreenClipOverlap {
	firstId: string;
	secondId: string;
	overlapMs: number;
}

export interface ScreenDiagnostics {
	programmeEndMs: number;
	mainlineDurationMs: number;
	/** End of the latest screen clip on the output clock. */
	screenClipsEndMs: number;
	/** Sum of screen clip durations (duplicates from overlaps counted). */
	screenClipTotalMs: number;
	/** Time actually covered by at least one screen clip. */
	coveredMs: number;
	gaps: ScreenGap[];
	uncoveredMs: number;
	overlaps: ScreenClipOverlap[];
	/** screenClipsEndMs - mainlineDurationMs; negative when the rail ends early. */
	durationMismatchMs: number;
}

/** Measures the screen-clip rail against the mainline programme clock. Pure. */
export function screenDiagnostics(
	clips: VoiceoverScreenClip[] = [],
	programmeEndMs = 0,
): ScreenDiagnostics {
	const ordered = [...clips].sort(
		(a, b) => a.outputStartMs - b.outputStartMs || a.id.localeCompare(b.id),
	);
	const overlaps: ScreenClipOverlap[] = [];
	let totalMs = 0;
	let screenClipsEndMs = 0;
	for (let i = 0; i < ordered.length; i++) {
		const clip = ordered[i];
		totalMs += screenClipDurationMs(clip);
		screenClipsEndMs = Math.max(screenClipsEndMs, clip.outputEndMs);
		const next = ordered[i + 1];
		if (next && next.outputStartMs < clip.outputEndMs - 0.5) {
			overlaps.push({
				firstId: clip.id,
				secondId: next.id,
				overlapMs: Math.round(clip.outputEndMs - next.outputStartMs),
			});
		}
	}
	const gaps = resolveScreenGaps(ordered, programmeEndMs);
	const uncoveredMs = gaps.reduce((sum, gap) => sum + (gap.endMs - gap.startMs), 0);
	const coveredMs = Math.max(0, programmeEndMs - uncoveredMs);
	const mainlineDurationMs = Math.max(0, programmeEndMs);
	return {
		programmeEndMs: Math.round(mainlineDurationMs),
		mainlineDurationMs: Math.round(mainlineDurationMs),
		screenClipsEndMs: Math.round(screenClipsEndMs),
		screenClipTotalMs: Math.round(totalMs),
		coveredMs: Math.round(coveredMs),
		gaps: gaps.map((gap) => ({
			startMs: Math.round(gap.startMs),
			endMs: Math.round(gap.endMs),
		})),
		uncoveredMs: Math.round(uncoveredMs),
		overlaps,
		durationMismatchMs: Math.round(screenClipsEndMs - mainlineDurationMs),
	};
}

export interface VoiceoverProjectContext {
	fingerprint: string;
	presentationMode: "screen" | "voiceover";
	voiceOver: VoiceoverState | null;
	screenClips: VoiceoverScreenClip[];
	screenGaps: ScreenGap[];
	screenDiagnostics: ScreenDiagnostics;
	programmeEndMs: number;
}

function canonicalize(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(canonicalize);
	if (!value || typeof value !== "object") return value;
	const record = value as Record<string, unknown>;
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(record).sort()) {
		const item = record[key];
		if (item !== undefined) result[key] = canonicalize(item);
	}
	return result;
}

/** Stable JSON: object keys sorted recursively, arrays kept in order. */
export function canonicalJson(value: unknown): string {
	return JSON.stringify(canonicalize(value));
}

// SHA-256 over the UTF-8 bytes of a string. Synchronous and dependency-free so
// the renderer, Electron main and plain CLI tests all produce the same digest.
const K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function sha256Hex(input: string): string {
	const data = new TextEncoder().encode(input);
	const bitLength = data.length * 8;
	const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
	const bytes = new Uint8Array(paddedLength);
	bytes.set(data);
	bytes[data.length] = 0x80;
	const view = new DataView(bytes.buffer);
	view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
	view.setUint32(paddedLength - 4, bitLength >>> 0, false);
	const hash = new Uint32Array([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
	]);
	const w = new Uint32Array(64);
	for (let offset = 0; offset < paddedLength; offset += 64) {
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) {
			const s0 =
				((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
				((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
				(w[i - 15] >>> 3);
			const s1 =
				((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
				((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
				(w[i - 2] >>> 10);
			w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
		}
		let [a, b, c, d, e, f, g, h] = hash;
		for (let i = 0; i < 64; i++) {
			const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
			const ch = (e & f) ^ (~e & g);
			const t1 = (h + s1 + ch + K[i] + w[i]) >>> 0;
			const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const t2 = (s0 + maj) >>> 0;
			h = g;
			g = f;
			f = e;
			e = (d + t1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (t1 + t2) >>> 0;
		}
		hash[0] = (hash[0] + a) >>> 0;
		hash[1] = (hash[1] + b) >>> 0;
		hash[2] = (hash[2] + c) >>> 0;
		hash[3] = (hash[3] + d) >>> 0;
		hash[4] = (hash[4] + e) >>> 0;
		hash[5] = (hash[5] + f) >>> 0;
		hash[6] = (hash[6] + g) >>> 0;
		hash[7] = (hash[7] + h) >>> 0;
	}
	return [...hash].map((value) => value.toString(16).padStart(8, "0")).join("");
}
/**
 * Content fingerprint for stale-context checks. Volatile save timestamps are
 * excluded so an unchanged project keeps the same fingerprint across saves.
 */
export function documentFingerprint(document: AxcutDocument): string {
	const { project, ...rest } = document;
	const stableProject = { ...project };
	delete (stableProject as { updatedAt?: string }).updatedAt;
	return `sha256:${sha256Hex(canonicalJson({ ...rest, project: stableProject }))}`;
}

export function programmeEndMsOf(document: AxcutDocument): number {
	const fromVoiceover = document.voiceover
		? Math.round((auditVoiceover(document)?.programmeEndSec ?? 0) * 1000)
		: 0;
	const fromAudio = document.audioTracks.reduce((max, track) => Math.max(max, track.endMs ?? 0), 0);
	const fromPlacements = document.voiceover
		? Math.round(
				Math.max(0, ...document.voiceover.placements.map((placement) => placement.endSec)) * 1000,
			)
		: 0;
	return Math.max(fromVoiceover, fromPlacements, fromAudio);
}

export function buildVoiceoverContext(document: AxcutDocument): VoiceoverProjectContext {
	const programmeEndMs = programmeEndMsOf(document);
	const screenClips = [...(document.screenClips ?? [])].sort(
		(a, b) => a.outputStartMs - b.outputStartMs || a.id.localeCompare(b.id),
	);
	const diagnostics = screenDiagnostics(screenClips, programmeEndMs);
	return {
		fingerprint: documentFingerprint(document),
		presentationMode: document.project.presentationMode ?? "screen",
		voiceOver: document.voiceover ?? null,
		screenClips,
		screenGaps: diagnostics.gaps,
		screenDiagnostics: diagnostics,
		programmeEndMs,
	};
}

/** True when the document carries either voiceover state or a screen-clip rail. */
export function isVoiceoverProject(document: AxcutDocument): boolean {
	return (
		document.project.presentationMode === "voiceover" || (document.screenClips?.length ?? 0) > 0
	);
}
