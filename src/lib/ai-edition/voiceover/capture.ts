// Capture-side rules for a voiceover take: real PCM measurement, the short
// pre-recording checklist, 3-attempt retake policy and clean trim/slip.

import { formatPreset } from "./formats";
import type {
	VoiceoverChecklist,
	VoiceoverFormat,
	VoiceoverMeasurements,
	VoiceoverTakeVerdict,
} from "./schema";

export const VOICEOVER_MAX_ATTEMPTS = 3;
/** Take longer than this reads as "long pausing" and is trimmed in clean-up. */
export const VOICEOVER_LONG_SPAN_SEC = 2.4;
/** Quiet floor below this interval is treated as silence. */
export const VOICEOVER_SILENCE_DB = -45;
/** Speech peak above this is flagged as clipping risk. */
export const VOICEOVER_CLIP_DB = -1;
const DEFAULT_SAMPLE_RATE = 48_000;

function toDb(amplitude: number): number {
	if (!Number.isFinite(amplitude) || amplitude <= 0) return -120;
	return Math.max(-120, 20 * Math.log10(amplitude));
}

function parseWav(buffer: Uint8Array): {
	sampleRate: number;
	channels: number;
	bits: number;
	float: boolean;
	data: { start: number; end: number };
} {
	const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
	const tag = (offset: number) =>
		String.fromCharCode(buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3]);
	if (buffer.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") {
		throw new Error("Not a PCM WAV file");
	}
	let sampleRate = 0;
	let channels = 0;
	let bits = 0;
	let float = false;
	let dataStart = -1;
	let dataEnd = -1;
	let offset = 12;
	while (offset + 8 <= buffer.byteLength) {
		const id = tag(offset);
		const size = view.getUint32(offset + 4, true);
		const body = offset + 8;
		if (id === "fmt ") {
			const format = view.getUint16(body, true);
			channels = view.getUint16(body + 2, true);
			sampleRate = view.getUint32(body + 4, true);
			bits = view.getUint16(body + 14, true);
			float = format === 3;
		} else if (id === "data") {
			dataStart = body;
			dataEnd = Math.min(buffer.byteLength, body + size);
			break;
		}
		offset = body + size + (size % 2);
	}
	if (dataStart < 0 || !sampleRate || !channels) {
		throw new Error("WAV file is missing a fmt or data chunk");
	}
	return { sampleRate, channels, bits, float, data: { start: dataStart, end: dataEnd } };
}

/** Measures peak / RMS / noise floor / clipping and speech/silence spans. */
export function analyzePcmWav(
	buffer: Uint8Array,
	options: { frameSec?: number; silenceDb?: number } = {},
): VoiceoverMeasurements & { durationSec: number } {
	const parsed = parseWav(buffer);
	const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
	const bytesPerSample = parsed.bits / 8;
	if (bytesPerSample <= 0 || !Number.isInteger(bytesPerSample)) {
		throw new Error(`Unsupported WAV bit depth: ${parsed.bits}`);
	}
	const frameBytes = bytesPerSample * parsed.channels;
	const frames = Math.floor((parsed.data.end - parsed.data.start) / frameBytes);
	const durationSec = frames / parsed.sampleRate;
	const readSample = (offset: number): number => {
		if (parsed.float && parsed.bits === 32) return view.getFloat32(offset, true);
		if (parsed.bits === 16) return view.getInt16(offset, true) / 32768;
		if (parsed.bits === 24) {
			const b0 = buffer[offset];
			const b1 = buffer[offset + 1];
			const b2 = buffer[offset + 2];
			let value = b0 | (b1 << 8) | (b2 << 16);
			if (value & 0x800000) value |= ~0xffffff;
			return value / 8388608;
		}
		if (parsed.bits === 8) return (buffer[offset] - 128) / 128;
		throw new Error(`Unsupported WAV bit depth: ${parsed.bits}`);
	};
	const frameSec = options.frameSec ?? 0.02;
	const framesPerWindow = Math.max(1, Math.round(frameSec * parsed.sampleRate));
	const silenceDb = options.silenceDb ?? VOICEOVER_SILENCE_DB;
	let peak = 0;
	let sumSquares = 0;
	let clipped = 0;
	const windowDbs: number[] = [];
	const speechSpans: Array<{ startSec: number; endSec: number }> = [];
	const silenceSpans: Array<{ startSec: number; endSec: number }> = [];
	let winStart = 0;
	let winSquares = 0;
	let winCount = 0;
	const flushWindow = (endFrame: number) => {
		const rms = winCount > 0 ? Math.sqrt(winSquares / winCount) : 0;
		const db = toDb(rms);
		windowDbs.push(db);
		const span = { startSec: winStart / parsed.sampleRate, endSec: endFrame / parsed.sampleRate };
		if (rms > 0 && db >= silenceDb) {
			speechSpans.push(span);
		} else {
			silenceSpans.push(span);
		}
		winStart = endFrame;
		winSquares = 0;
		winCount = 0;
	};
	for (let frame = 0; frame < frames; frame++) {
		let framePeak = 0;
		for (let channel = 0; channel < parsed.channels; channel++) {
			const value = readSample(parsed.data.start + frame * frameBytes + channel * bytesPerSample);
			const abs = Math.abs(value);
			if (abs > framePeak) framePeak = abs;
			if (abs >= 0.999) clipped++;
			sumSquares += value * value;
			winSquares += value * value;
			winCount++;
		}
		if (framePeak > peak) peak = framePeak;
		if ((frame + 1) % framesPerWindow === 0 || frame + 1 === frames) {
			flushWindow(frame + 1);
		}
	}
	const mergedSpeech = mergeSpans(speechSpans);
	const mergedSilence = mergeSpans(silenceSpans);
	const sortedWindows = [...windowDbs].sort((a, b) => a - b);
	const floorIndex = Math.max(0, Math.floor(sortedWindows.length * 0.1) - 1);
	const floorDb = sortedWindows.length ? sortedWindows[floorIndex] : -120;
	const rmsDb = toDb(frames > 0 ? Math.sqrt(sumSquares / (frames * parsed.channels)) : 0);
	return {
		durationSec,
		peakDb: toDb(peak),
		rmsDb,
		floorDb,
		clippedSamples: clipped,
		speechSpans: mergedSpeech,
		silenceSpans: mergedSilence,
	};
}

function mergeSpans(
	spans: Array<{ startSec: number; endSec: number }>,
): Array<{ startSec: number; endSec: number }> {
	const sorted = [...spans].sort((a, b) => a.startSec - b.startSec);
	const result: Array<{ startSec: number; endSec: number }> = [];
	for (const span of sorted) {
		const last = result[result.length - 1];
		if (last && span.startSec <= last.endSec + 0.021) {
			last.endSec = Math.max(last.endSec, span.endSec);
		} else {
			result.push({ ...span });
		}
	}
	return result;
}

export interface TakeAssessment {
	verdict: VoiceoverTakeVerdict;
	attempt: number;
	reason: string;
	/** True when the take should be kept but flagged for a softer polish. */
	softRetake: boolean;
	muted: boolean;
	trimStartSec: number;
	trimEndSec: number;
	suggestedSlipSec: number;
}

export interface AttemptContext {
	priorAttempts: number;
	format: VoiceoverFormat;
	/** Existing best attempt's clean speech length, if any. */
	bestDurationSec?: number;
}

/**
 * Hard failures are technical (clipping, no speech) and never count as an
 * accepted take. Soft failures are content-related: up to 3 attempts, then a
 * decision is left to the user rather than silently muting them.
 */
export function assessTake(
	measurements: VoiceoverMeasurements,
	durationSec: number,
	checklist: VoiceoverChecklist,
	context: AttemptContext,
): TakeAssessment {
	const attempt = context.priorAttempts + 1;
	const trimStartSec = measurements.speechSpans[0]?.startSec ?? 0;
	const trimEndSec =
		measurements.speechSpans[measurements.speechSpans.length - 1]?.endSec ?? durationSec;
	const hasSpeech = trimEndSec > trimStartSec && measurements.rmsDb > -55;
	const clipping = measurements.clippedSamples > 0 || measurements.peakDb > VOICEOVER_CLIP_DB;
	const technical = !hasSpeech ? "no speech detected" : clipping ? "clipping detected" : "";
	if (technical) {
		return {
			verdict: "rejected",
			attempt,
			reason: technical,
			softRetake: false,
			muted: true,
			trimStartSec,
			trimEndSec,
			suggestedSlipSec: 0,
		};
	}

	const contentIssues: string[] = [];
	if (!checklist.cleanlySpoken) contentIssues.push("not cleanly spoken");
	if (checklist.botchedOrRepeated) contentIssues.push("botched or repeated line");
	if (checklist.longPausing) contentIssues.push("long pausing");
	if (!checklist.laneReadable) contentIssues.push("line hard to read");
	if (!checklist.promiseDelivered) contentIssues.push("promise not delivered");
	const longSilences = measurements.silenceSpans.filter(
		(span) => span.endSec - span.startSec >= VOICEOVER_LONG_SPAN_SEC,
	);
	const hasLongSilence = longSilences.length > 0;

	if (contentIssues.length === 0 && !hasLongSilence) {
		return {
			verdict: "accept",
			attempt,
			reason: "",
			softRetake: false,
			muted: false,
			trimStartSec,
			trimEndSec,
			suggestedSlipSec: 0,
		};
	}

	// Slow down >= 2.4s is worth keeping when the rest of the take is usable;
	// it becomes a soft re-record target rather than being cut away.
	const severity = contentIssues.length + (hasLongSilence ? 1 : 0);
	if (attempt >= VOICEOVER_MAX_ATTEMPTS) {
		return {
			verdict: "needs-decision",
			attempt,
			reason: [...contentIssues, ...(hasLongSilence ? ["long silence"] : [])].join("; "),
			softRetake: false,
			muted: false,
			trimStartSec,
			trimEndSec,
			suggestedSlipSec: 0,
		};
	}
	if (severity >= 3 || checklist.botchedOrRepeated || hasLongSilence) {
		return {
			verdict: "retake",
			attempt,
			reason: [...contentIssues, ...(hasLongSilence ? ["long silence"] : [])].join("; "),
			softRetake: false,
			muted: true,
			trimStartSec,
			trimEndSec,
			suggestedSlipSec: 0,
		};
	}
	// One or two soft content issues: keep the take but flag it; clean-up can
	// remove fillers and tighten pauses. Never auto-mute a soft take.
	return {
		verdict: "soft-retake",
		attempt,
		reason: contentIssues.join("; ") || "long pause to tighten",
		softRetake: true,
		muted: false,
		trimStartSec,
		trimEndSec,
		suggestedSlipSec: 0,
	};
}

/** Clean-up trim: one leading/trailing removal plus optional slip, applied in
 *  clean-up only, not during recording. Keeps slow pauses >= 2.4s. */
export function cleanTakeBounds(
	take: { durationSec: number; measurements: VoiceoverMeasurements; slipSec?: number },
	preset: VoiceoverFormat,
): { trimStartSec: number; trimEndSec: number; slipSec: number } {
	const format = formatPreset(preset);
	const speech = take.measurements.speechSpans;
	if (!speech.length) return { trimStartSec: 0, trimEndSec: take.durationSec, slipSec: 0 };
	const first = speech[0];
	const last = speech[speech.length - 1];
	// Preserve an intentional long slow-down inside the speech envelope, but drop
	// dead leading/trailing silence. Internal gaps are kept in the source window;
	// the slider schedule can tighten them later without touching source audio.
	const tailPad = Math.min(0.25, format.maxInternalPauseSec / 4);
	return {
		trimStartSec: Math.max(0, first.startSec - 0.06),
		trimEndSec: Math.min(take.durationSec, last.endSec + tailPad),
		slipSec: take.slipSec ?? 0,
	};
}

/** Deterministic low-level room tone WAV (16-bit mono, 0.5 s). */
export function createRoomToneWav(durationSec = 0.5, sampleRate = DEFAULT_SAMPLE_RATE): Uint8Array {
	const frames = Math.max(1, Math.round(durationSec * sampleRate));
	const bytes = new Uint8Array(44 + frames * 2);
	const view = new DataView(bytes.buffer);
	const writeAscii = (offset: number, text: string) => {
		for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
	};
	writeAscii(0, "RIFF");
	view.setUint32(4, 36 + frames * 2, true);
	writeAscii(8, "WAVE");
	writeAscii(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	writeAscii(36, "data");
	view.setUint32(40, frames * 2, true);
	// Mulberry32: stable across runs and platforms.
	let state = 0x9e3779b9;
	const rand = () => {
		state |= 0;
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	for (let i = 0; i < frames; i++) {
		const sample = (rand() - 0.5) * 0.012;
		view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32767))), true);
	}
	return bytes;
}
