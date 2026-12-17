import { useEffect, useState } from "react";

/** Frames per strip: enough to read as footage across a wide clip without a
 *  long seek chain when a clip first mounts. */
const STRIP_FRAMES = 8;
/** Height each frame is drawn at before CSS scales the strip to the clip card. */
const FRAME_HEIGHT_PX = 72;
/**
 * Wait for the preview's own video load to settle before opening hidden decoders and
 * seeking through the same file for thumbnails; otherwise the clip card steals decoder
 * time from the first frame the user is waiting to see.
 */
const STRIP_START_DELAY_MS = 1200;
/** Media events a corrupt or unreadable file never fires. */
const LOAD_TIMEOUT_MS = 8000;
const SEEK_TIMEOUT_MS = 4000;

/**
 * Filmstrip images are keyed by source URL and the clip's source range, at module scope so
 * switching clips or remounting the timeline reuses them instead of seeking again. `null`
 * records "this source has no extractable frames" so a failure is never retried in a loop.
 */
const stripCache = new Map<string, string | null>();
const stripInFlight = new Map<string, Promise<string | null>>();

/** Decoding several clips at once would spin up one decoder each; run them two at a time. */
const MAX_CONCURRENT_STRIPS = 2;
let activeStrips = 0;
const stripQueue: Array<() => void> = [];

async function withStripSlot<T>(task: () => Promise<T>): Promise<T> {
	if (activeStrips >= MAX_CONCURRENT_STRIPS) {
		await new Promise<void>((resolve) => stripQueue.push(resolve));
	}
	activeStrips += 1;
	try {
		return await task();
	} finally {
		activeStrips -= 1;
		stripQueue.shift()?.();
	}
}

/** Bound the module-scope cache so long editing sessions do not accumulate every clip's strip. */
const MAX_CACHED_STRIPS = 80;
function rememberStrip(key: string, value: string | null): void {
	if (stripCache.size >= MAX_CACHED_STRIPS && !stripCache.has(key)) {
		const oldest = stripCache.keys().next().value;
		if (oldest !== undefined) stripCache.delete(oldest);
	}
	stripCache.set(key, value);
}

function canExtractFrames(): boolean {
	if (typeof document === "undefined" || typeof HTMLVideoElement === "undefined") return false;
	// jsdom has no media pipeline: `loadedmetadata`/`seeked` never fire, so unit tests skip it.
	return typeof navigator === "undefined" || !/jsdom/i.test(navigator.userAgent);
}

function waitForMediaEvent(
	video: HTMLVideoElement,
	event: "loadedmetadata" | "seeked",
	timeoutMs: number,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const cleanup = () => {
			clearTimeout(timer);
			video.removeEventListener(event, onDone);
			video.removeEventListener("error", onError);
		};
		const onDone = () => {
			cleanup();
			resolve();
		};
		const onError = () => {
			cleanup();
			reject(new Error(`video ${event} failed`));
		};
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error(`video ${event} timed out`));
		}, timeoutMs);
		video.addEventListener(event, onDone, { once: true });
		video.addEventListener("error", onError, { once: true });
	});
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
	if (Math.abs(video.currentTime - timeSec) < 0.005 && video.readyState >= 2) {
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const cleanup = () => {
			clearTimeout(timer);
			video.removeEventListener("seeked", onDone);
			video.removeEventListener("error", onError);
		};
		const onDone = () => {
			cleanup();
			resolve();
		};
		const onError = () => {
			cleanup();
			reject(new Error("video seek failed"));
		};
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error("video seek timed out"));
		}, SEEK_TIMEOUT_MS);
		video.addEventListener("seeked", onDone, { once: true });
		video.addEventListener("error", onError, { once: true });
		video.currentTime = timeSec;
	});
}

async function extractStrip(src: string, startSec: number, endSec: number): Promise<string | null> {
	if (!canExtractFrames()) return null;
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.preload = "auto";
	video.src = src;
	try {
		if (video.readyState < 1) await waitForMediaEvent(video, "loadedmetadata", LOAD_TIMEOUT_MS);
		const duration =
			Number.isFinite(video.duration) && video.duration > 0 ? video.duration : endSec;
		const from = Math.max(0, Math.min(startSec, Math.max(0, duration - 0.05)));
		const to = Math.max(from + 0.05, Math.min(endSec, duration));
		const aspect =
			video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
		const tileWidth = Math.max(2, Math.round(FRAME_HEIGHT_PX * aspect));
		const canvas = document.createElement("canvas");
		canvas.width = tileWidth * STRIP_FRAMES;
		canvas.height = FRAME_HEIGHT_PX;
		const context = canvas.getContext("2d");
		if (!context) return null;
		for (let i = 0; i < STRIP_FRAMES; i++) {
			const at = from + ((i + 0.5) / STRIP_FRAMES) * (to - from);
			const target = Math.min(Math.max(0, at), Math.max(0, duration - 0.01));
			await seekVideo(video, target);
			context.drawImage(video, i * tileWidth, 0, tileWidth, FRAME_HEIGHT_PX);
		}
		return canvas.toDataURL("image/jpeg", 0.72);
	} catch {
		return null;
	} finally {
		video.removeAttribute("src");
		video.load();
	}
}

/**
 * One horizontal filmstrip image (data URL) for the source range `[startSec, endSec]`,
 * or `null` while extracting / when frames cannot be read.
 */
export function useVideoFilmstrip(
	src: string | undefined,
	startSec: number,
	endSec: number,
): string | null {
	const key =
		src && endSec > startSec ? `${src}#${startSec.toFixed(3)}-${endSec.toFixed(3)}` : null;
	const [strip, setStrip] = useState<string | null>(() =>
		key ? (stripCache.get(key) ?? null) : null,
	);

	useEffect(() => {
		if (!key || !src) {
			setStrip(null);
			return;
		}
		if (stripCache.has(key)) {
			setStrip(stripCache.get(key) ?? null);
			return;
		}
		if (!canExtractFrames()) {
			setStrip(null);
			return;
		}
		let cancelled = false;
		setStrip(null);
		const timer = setTimeout(() => {
			if (cancelled) return;
			let pending = stripInFlight.get(key);
			if (!pending) {
				pending = withStripSlot(() => extractStrip(src, startSec, endSec))
					.then((result) => {
						rememberStrip(key, result);
						return result;
					})
					.finally(() => {
						stripInFlight.delete(key);
					});
				stripInFlight.set(key, pending);
			}
			void pending.then((result) => {
				if (!cancelled) setStrip(result);
			});
		}, STRIP_START_DELAY_MS);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [key, src, startSec, endSec]);

	return strip;
}
