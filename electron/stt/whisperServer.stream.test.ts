import { afterEach, describe, expect, it, vi } from "vitest";
import { floatSamplesToPcm16 } from "./wav";
import { WhisperServerManager } from "./whisperServer";

function attached(): {
	mgr: WhisperServerManager;
	calls: Array<{ url: string; init?: RequestInit }>;
} {
	const mgr = new WhisperServerManager();
	const internals = mgr as unknown as { process: unknown; port: number | null };
	internals.process = {};
	internals.port = 43210;
	return { mgr, calls: [] };
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function transcriptJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		segments: [
			{
				text: " hello world",
				start: 0,
				end: 1,
				words: [
					{ word: " hello", start: 0, end: 0.4, anchor: 0.1, probability: 0.9 },
					{ word: " world", start: 0.5, end: 1, anchor: 0.6, probability: 0.8 },
				],
			},
		],
		detected_language: "en",
		language_probability: 0.97,
		backend: "whispercpp-metal",
		timing: { elapsed_s: 0.2, audio_s: 1, rtf: 0.2 },
		...overrides,
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("floatSamplesToPcm16", () => {
	it("converts mono samples to little-endian signed 16-bit PCM with clamping", () => {
		const bytes = floatSamplesToPcm16(new Float32Array([0, 0.5, -0.5, 1, -1, 2, -2]));
		const view = new DataView(bytes.buffer);
		const values = Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true));
		expect(values).toEqual([0, 16384, -16383, 32767, -32767, 32767, -32767]);
		expect(bytes.length).toBe(14);
	});
});

describe("WhisperServerManager streaming PCM", () => {
	it("opens a stream and parses the helper reply", async () => {
		const { mgr, calls } = attached();
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			calls.push({ url, init });
			return jsonResponse({
				stream_id: "s7",
				sample_rate: 16000,
				format: "pcm16le",
				max_window_s: 2.8,
			});
		});
		vi.stubGlobal("fetch", fetchMock);
		const started = await mgr.startStream({ language: "zh", prompt: "甲" });
		expect(started).toEqual({
			streamId: "s7",
			sampleRate: 16000,
			format: "pcm16le",
			maxWindowSec: 2.8,
		});
		expect(calls[0]?.url).toBe("http://127.0.0.1:43210/stream/start");
		expect(calls[0]?.init?.method).toBe("POST");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ language: "zh", prompt: "甲" });
	});

	it("pushes raw PCM16 as octet-stream with query params and no multipart upload", async () => {
		const { mgr, calls } = attached();
		const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
			calls.push({ url, init });
			return jsonResponse({
				...transcriptJson(),
				stream_id: "s7",
				buffered_s: 1.5,
				partial: true,
			});
		});
		vi.stubGlobal("fetch", fetchMock);
		const pushed = await mgr.pushStream("s7", {
			samples: new Float32Array([0.5, -0.5, 0]),
			reset: true,
			language: "en",
			prompt: "OpenScreen..",
		});
		const url = new URL(calls[0]?.url ?? "");
		expect(url.origin + url.pathname).toBe("http://127.0.0.1:43210/stream/pcm");
		expect(url.searchParams.get("id")).toBe("s7");
		expect(url.searchParams.get("reset")).toBe("1");
		expect(url.searchParams.get("language")).toBe("en");
		expect(url.searchParams.get("prompt")).toBe("Glossary: OpenScreen.");
		expect(calls[0]?.init?.headers).toEqual({ "content-type": "application/octet-stream" });
		const body = calls[0]?.init?.body as Uint8Array;
		expect(Buffer.isBuffer(body)).toBe(true);
		const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
		expect(Array.from({ length: 3 }, (_, i) => view.getInt16(i * 2, true))).toEqual([
			16384, -16383, 0,
		]);
		expect(pushed).toEqual({
			streamId: "s7",
			bufferedSec: 1.5,
			partial: true,
			transcript: {
				segments: [{ text: "hello world", startSec: 0, endSec: 1 }],
				wordSegments: [
					{
						word: "hello",
						startSec: 0,
						endSec: 0.4,
						confidence: 0.9,
					},
					{
						word: "world",
						startSec: 0.5,
						endSec: 1,
						confidence: 0.8,
					},
				],
				detectedLanguage: "en",
				languageProbability: 0.97,
				backend: "whispercpp-metal",
				timing: { elapsedSec: 0.2, audioSec: 1, rtf: 0.2 },
			},
		});
	});

	it("passes pre-encoded PCM bytes straight through and normalizes auto language", async () => {
		const { mgr, calls } = attached();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				return jsonResponse({ ...transcriptJson(), stream_id: "s1", buffered_s: 0.1 });
			}),
		);
		const pcm = new Uint8Array([1, 0, 255, 255]);
		await mgr.pushStream("s1", { pcm, language: "auto", samples: new Float32Array([0.5]) });
		const url = new URL(calls[0]?.url ?? "");
		expect(url.searchParams.get("reset")).toBeNull();
		expect(url.searchParams.get("language")).toBe("auto");
		expect(Array.from(calls[0]?.init?.body as Uint8Array)).toEqual([1, 0, 255, 255]);
	});

	it("skips the CTC aligner on streaming pushes", async () => {
		const { mgr } = attached();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				if (url.includes("/emissions")) throw new Error("aligner must not be called");
				return jsonResponse({
					...transcriptJson({
						speech: [{ start: 0, end: 1 }],
						backend: "whispercpp-metal",
					}),
					stream_id: "s1",
					buffered_s: 1,
				});
			}),
		);
		const pushed = await mgr.pushStream("s1", {
			samples: new Float32Array(16_000),
		});
		expect(pushed.transcript.wordSegments[0]?.word).toBe("hello");
	});

	it("ends a stream with a plain POST and reports HTTP errors by endpoint", async () => {
		const { mgr, calls } = attached();
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string, init?: RequestInit) => {
				calls.push({ url, init });
				return jsonResponse({ ok: true });
			}),
		);
		await mgr.endStream("s 7");
		expect(calls[0]?.url).toBe("http://127.0.0.1:43210/stream/end?id=s%207");
		expect(calls[0]?.init?.method).toBe("POST");

		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("unknown stream_id", { status: 404 })),
		);
		await expect(mgr.pushStream("nope", { samples: new Float32Array(1) })).rejects.toThrow(
			"whisper-stt-server /stream/pcm HTTP 404",
		);
	});

	it("serializes pushes with whole-file inference so they share the helper's queue", async () => {
		const { mgr } = attached();
		const order: string[] = [];
		let releaseFirst = (): void => undefined;
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});
		let n = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn(async (url: string) => {
				const id = ++n;
				order.push(`start-${id}:${url.includes("/stream/") ? "stream" : "infer"}`);
				if (id === 1) await firstGate;
				order.push(`end-${id}`);
				if (url.includes("/stream/")) {
					return jsonResponse({ ...transcriptJson(), stream_id: "s1", buffered_s: 0.1 });
				}
				return jsonResponse(transcriptJson());
			}),
		);
		const push = mgr.pushStream("s1", { samples: new Float32Array(1600) });
		const infer = mgr.transcribe({
			samples: new Float32Array(1600),
			alignerFor: undefined,
		});
		await Promise.resolve();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(order).toEqual(["start-1:stream"]);
		releaseFirst();
		await Promise.all([push, infer]);
		expect(order).toEqual(["start-1:stream", "end-1", "start-2:infer", "end-2"]);
	});
});
