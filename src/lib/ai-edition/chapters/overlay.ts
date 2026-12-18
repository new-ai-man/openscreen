// The chapter progress bar, drawn from the stored chapters as synthetic annotations.
//
// Chapters themselves live on the EXPORTED programme's clock (see ./index.ts). The bar is
// built on that same clock and handed to the scene builder as ordinary image/text
// annotations, which the compositor already rasterizes on every backend — so the bar shows
// in the preview and in every export without a second rendering path.

import type { ChapterProgressPosition } from "@/lib/projectDefaults";
import type { AxcutDocument } from "../schema";
import { chaptersForDocument, programmeDurationSec } from "./index";

/** Above ordinary annotations, below captions (`CAPTION_Z_INDEX_BASE = 100_000`). */
export const CHAPTER_OVERLAY_Z_INDEX_BASE = 90_000;

export interface ChapterProgressOverlay {
	id: string;
	startMs: number;
	endMs: number;
	type: "text" | "image";
	content: string;
	position: { x: number; y: number };
	size: { width: number; height: number };
	style: {
		color: string;
		backgroundColor: string;
		fontSize: number;
		fontFamily: string;
		fontWeight: "bold";
		fontStyle: "normal";
		textDecoration: "none";
		textAlign: "center";
		textAnimation: "none";
	};
	zIndex: number;
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
	let a = 1;
	let b = 0;
	for (const byte of bytes) {
		a = (a + byte) % 65521;
		b = (b + a) % 65521;
	}
	return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length, false);
	for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	const crcInput = new Uint8Array(4 + data.length);
	crcInput.set(out.subarray(4, 8), 0);
	crcInput.set(data, 4);
	view.setUint32(8 + data.length, crc32(crcInput), false);
	return out;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
	let out = "";
	for (let i = 0; i < bytes.length; i += 3) {
		const a = bytes[i];
		const hasB = i + 1 < bytes.length;
		const hasC = i + 2 < bytes.length;
		const b = hasB ? bytes[i + 1] : 0;
		const c = hasC ? bytes[i + 2] : 0;
		out += BASE64[a >> 2];
		out += BASE64[((a & 3) << 4) | (b >> 4)];
		out += hasB ? BASE64[((b & 15) << 2) | (c >> 6)] : "=";
		out += hasC ? BASE64[c & 63] : "=";
	}
	return out;
}

/**
 * A 1×1 RGBA PNG of one solid colour, as a data URI. The image annotations stretch it to
 * their box, so a single pixel is enough to paint a bar segment on every compositor backend
 * (macOS, Windows and Linux all decode base64 data URIs for image annotations).
 */
export function solidColorDataUri(rgba: readonly [number, number, number, number]): string {
	const [r, g, b, a] = rgba.map((value) => Math.min(255, Math.max(0, Math.round(value))));
	const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
	const ihdr = new Uint8Array(13);
	const ihdrView = new DataView(ihdr.buffer);
	ihdrView.setUint32(0, 1, false);
	ihdrView.setUint32(4, 1, false);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	const scanline = new Uint8Array([0, r, g, b, a]);
	const checksum = adler32(scanline);
	const zlib = new Uint8Array([
		0x78,
		0x01,
		0x01,
		scanline.length & 0xff,
		(scanline.length >> 8) & 0xff,
		~scanline.length & 0xff,
		(~scanline.length >> 8) & 0xff,
		...scanline,
		(checksum >>> 24) & 0xff,
		(checksum >>> 16) & 0xff,
		(checksum >>> 8) & 0xff,
		checksum & 0xff,
	]);
	const chunks = [
		signature,
		pngChunk("IHDR", ihdr),
		pngChunk("IDAT", zlib),
		pngChunk("IEND", new Uint8Array()),
	];
	const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
	const png = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		png.set(chunk, offset);
		offset += chunk.length;
	}
	return `data:image/png;base64,${base64(png)}`;
}

const TRACK_COLOR = solidColorDataUri([15, 23, 42, 140]);
const SEGMENT_COLOR = solidColorDataUri([59, 130, 246, 235]);

const BAR_X = 3;
const BAR_WIDTH = 94;
const BAR_HEIGHT = 2.4;

function metrics(position: Exclude<ChapterProgressPosition, "off">) {
	return position === "bottom" ? { barY: 95.4, titleY: 90.4 } : { barY: 2.2, titleY: 5.2 };
}

/**
 * Synthetic annotations for the chapter progress bar, timed on the EXPORTED programme's
 * clock in milliseconds (the same clock stored chapter `startSec` uses). The scene builder
 * converts them to the raw ruler before projecting onto each clip.
 */
export function chapterProgressAnnotations(
	document: AxcutDocument,
	position: ChapterProgressPosition,
): ChapterProgressOverlay[] {
	if (position === "off") return [];
	const chapters = chaptersForDocument(document);
	if (chapters.length === 0) return [];
	const duration = programmeDurationSec(document);
	if (duration <= 0) return [];
	const { barY, titleY } = metrics(position);
	const totalMs = Math.round(duration * 1000);
	const style = {
		color: "rgb(255, 255, 255)",
		backgroundColor: "rgba(15, 23, 42, 0.42)",
		fontSize: 26,
		fontFamily: "Inter",
		fontWeight: "bold" as const,
		fontStyle: "normal" as const,
		textDecoration: "none" as const,
		textAlign: "center" as const,
		textAnimation: "none" as const,
	};
	const overlays: ChapterProgressOverlay[] = [
		{
			id: "chapter-progress-track",
			startMs: 0,
			endMs: totalMs,
			type: "image",
			content: TRACK_COLOR,
			position: { x: BAR_X, y: barY },
			size: { width: BAR_WIDTH, height: BAR_HEIGHT },
			style,
			zIndex: CHAPTER_OVERLAY_Z_INDEX_BASE,
		},
	];
	chapters.forEach((chapter, index) => {
		const nextStart = chapters[index + 1]?.startSec ?? duration;
		const start = Math.min(duration, Math.max(0, chapter.startSec));
		const end = Math.min(duration, Math.max(start, nextStart));
		if (end <= start) return;
		const startFraction = start / duration;
		const endFraction = end / duration;
		const x = BAR_X + BAR_WIDTH * startFraction;
		const width = Math.max(0.2, BAR_WIDTH * (endFraction - startFraction));
		overlays.push({
			id: `chapter-progress-segment-${index}`,
			startMs: Math.round(start * 1000),
			endMs: Math.round(end * 1000),
			type: "image",
			content: SEGMENT_COLOR,
			position: { x, y: barY },
			size: { width: Math.min(width, BAR_X + BAR_WIDTH - x), height: BAR_HEIGHT },
			style,
			zIndex: CHAPTER_OVERLAY_Z_INDEX_BASE + 1 + index,
		});
		overlays.push({
			id: `chapter-progress-title-${index}`,
			startMs: Math.round(start * 1000),
			endMs: Math.round(end * 1000),
			type: "text",
			content: chapter.title,
			position: { x: 15, y: titleY },
			size: { width: 70, height: 4.2 },
			style,
			zIndex: CHAPTER_OVERLAY_Z_INDEX_BASE + 100 + index,
		});
	});
	return overlays;
}
