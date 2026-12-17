import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const RUNTIME_SETTINGS_FILE = "stt-runtime.json";

interface SttRuntimeSettingsFile {
	binaryPath?: string | null;
	whisperModel?: string | null;
}

function readAll(userDataDir: string): SttRuntimeSettingsFile {
	try {
		const file = path.join(userDataDir, RUNTIME_SETTINGS_FILE);
		if (!existsSync(file)) return {};
		const parsed = JSON.parse(readFileSync(file, "utf8")) as SttRuntimeSettingsFile;
		return parsed && typeof parsed === "object" ? parsed : {};
	} catch {
		return {};
	}
}

function writeAll(userDataDir: string, settings: SttRuntimeSettingsFile): void {
	try {
		mkdirSync(userDataDir, { recursive: true });
		const file = path.join(userDataDir, RUNTIME_SETTINGS_FILE);
		writeFileSync(file, JSON.stringify(settings, null, 2), "utf8");
	} catch (error) {
		console.warn("[stt] could not save runtime settings:", error);
	}
}

function readString(
	settings: SttRuntimeSettingsFile,
	key: "binaryPath" | "whisperModel",
): string | null {
	const value = settings[key];
	return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** The user-chosen `whisper-stt-server` path, or null when using the bundled/default one. */
export function loadSttBinaryOverride(userDataDir: string): string | null {
	return readString(readAll(userDataDir), "binaryPath");
}

export function saveSttBinaryOverride(userDataDir: string, binaryPath: string | null): void {
	writeAll(userDataDir, { ...readAll(userDataDir), binaryPath: binaryPath?.trim() || null });
}

/** Selected Whisper preset id, or null when the default should be used. */
export function loadSttWhisperModelId(userDataDir: string): string | null {
	return readString(readAll(userDataDir), "whisperModel");
}

export function saveSttWhisperModelId(userDataDir: string, modelId: string | null): void {
	writeAll(userDataDir, { ...readAll(userDataDir), whisperModel: modelId });
}
