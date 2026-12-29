// Text-to-speech narration (Oil Studio parity): synthesize the script with the
// macOS system voice and hand the renderer a WAV file to import as a voiceover
// track. No audio ever leaves the machine.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app, ipcMain } from "electron";
import { type NarrationVoice, parseSayVoices } from "../src/lib/ai-edition/narration";

const execFileAsync = promisify(execFile);
const MAX_SCRIPT_CHARS = 20_000;

export interface NarrationGenerateRequest {
	text: string;
	/** System voice name, e.g. "Tingting" or "Samantha". Omitted uses the system default. */
	voice?: string;
	/** Speaking rate in words per minute (say -r). */
	rate?: number;
}

export interface NarrationGenerateResult {
	success: boolean;
	path?: string;
	error?: string;
}

export interface NarrationVoiceListResult {
	success: boolean;
	voices: NarrationVoice[];
	error?: string;
}

/** Lists the macOS system voices (`say -v ?`) so the narration panel can suggest names. */
export async function listNarrationVoices(): Promise<NarrationVoiceListResult> {
	if (process.platform !== "darwin") {
		return {
			success: false,
			voices: [],
			error: "Voice listing currently uses the macOS system voices.",
		};
	}
	try {
		const { stdout } = await execFileAsync("say", ["-v", "?"], { timeout: 15_000 });
		return { success: true, voices: parseSayVoices(stdout) };
	} catch (error) {
		return {
			success: false,
			voices: [],
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

export async function generateNarration(
	request: NarrationGenerateRequest,
): Promise<NarrationGenerateResult> {
	const text = typeof request?.text === "string" ? request.text.trim() : "";
	if (!text) return { success: false, error: "Narration text is empty." };
	if (text.length > MAX_SCRIPT_CHARS) {
		return {
			success: false,
			error: `Narration text is too long (${text.length} characters; limit ${MAX_SCRIPT_CHARS}).`,
		};
	}
	if (process.platform !== "darwin") {
		return { success: false, error: "Narration TTS currently uses the macOS system voice." };
	}
	const dir = path.join(app.getPath("userData"), "narration");
	await fs.mkdir(dir, { recursive: true });
	const base = `narration-${Date.now()}`;
	const aiff = path.join(dir, `${base}.aiff`);
	const wav = path.join(dir, `${base}.wav`);
	const args = ["-o", aiff];
	if (typeof request.voice === "string" && request.voice.trim()) {
		args.push("-v", request.voice.trim());
	}
	if (typeof request.rate === "number" && Number.isFinite(request.rate) && request.rate > 0) {
		args.push("-r", String(Math.round(request.rate)));
	}
	args.push("--", text);
	try {
		await execFileAsync("say", args, { timeout: 180_000 });
		await execFileAsync("afconvert", ["-f", "WAVE", "-d", "LEI16@44100", "-c", "1", aiff, wav], {
			timeout: 180_000,
		});
		await fs.rm(aiff, { force: true });
		return { success: true, path: wav };
	} catch (error) {
		await fs.rm(aiff, { force: true }).catch(() => undefined);
		await fs.rm(wav, { force: true }).catch(() => undefined);
		return {
			success: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

export function registerNarrationIpc(): void {
	ipcMain.removeHandler("narration:generate");
	ipcMain.handle("narration:generate", (_event, request: NarrationGenerateRequest) =>
		generateNarration(request),
	);
	ipcMain.removeHandler("narration:voices");
	ipcMain.handle("narration:voices", () => listNarrationVoices());
}
