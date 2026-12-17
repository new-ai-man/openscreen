import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import path from "node:path";

/**
 * The fork was renamed from OpenScreen to Bluer Screen, which changes the Electron
 * `userData` folder (`openscreen` / `Openscreen` → `bluer-screen` / `Bluer Screen`).
 * Chromium's Local Storage (language, theme, preferences), the LLM config and credentials,
 * projects and recordings live in that folder, so without a one-time migration every
 * existing installation comes back looking empty — and in English, because the stored
 * `openscreen-locale` is no longer read.
 */
const MIGRATION_MARKER = ".migrated-from-openscreen";
const LEGACY_DIR_NAMES = ["openscreen", "Openscreen"];

/**
 * Entries that only exist when a profile has been used for real. Defaults the renamed app
 * writes on its own first launch (`recording-settings.json`, `permissions.json`) are
 * deliberately absent: they appear in a brand-new profile too.
 */
const MEANINGFUL_ENTRIES = [
	"llm-config.json",
	"llm-credentials.enc",
	"editor-window.json",
	"mcp-server.json",
	"stt-models",
	"projects",
	"recordings",
	"project-thumbnails",
	"audio-peaks",
];

function dirHasEntries(dir: string): boolean {
	try {
		return readdirSync(dir).length > 0;
	} catch {
		return false;
	}
}

/** Chromium writes and locks these per-process; copying them onto a fresh profile can only confuse it. */
function isEphemeral(name: string): boolean {
	return name.startsWith("Singleton");
}

/** True when the stored renderer preferences contain a chosen footer locale (any language). */
function hasStoredLocale(dir: string): boolean {
	const leveldb = path.join(dir, "Local Storage", "leveldb");
	try {
		for (const name of readdirSync(leveldb)) {
			const file = path.join(leveldb, name);
			try {
				if (!statSync(file).isFile()) continue;
				if (readFileSync(file).includes(Buffer.from("openscreen-locale"))) return true;
			} catch {
				// A file that disappeared or cannot be read tells us nothing; keep looking.
			}
		}
	} catch {
		// No Local Storage yet.
	}
	return false;
}

function hasMeaningfulData(dir: string): boolean {
	for (const entry of MEANINGFUL_ENTRIES) {
		const full = path.join(dir, entry);
		if (!existsSync(full)) continue;
		if (
			entry === "projects" ||
			entry === "recordings" ||
			entry === "project-thumbnails" ||
			entry === "audio-peaks"
		) {
			if (dirHasEntries(full)) return true;
		} else {
			return true;
		}
	}
	return false;
}

/**
 * A profile created just now by the renamed app contains Chromium's startup files and the
 * default settings the app wrote on first launch, but no user projects, LLM config, stored
 * language or recordings. Anything more substantial must not be overwritten.
 */
export function isFreshProfile(dir: string): boolean {
	if (!existsSync(dir)) return true;
	if (hasMeaningfulData(dir)) return false;
	if (hasStoredLocale(dir)) return false;
	return true;
}

export interface MigrateLegacyUserDataOptions {
	currentUserData: string;
	appData: string;
	legacyDirNames?: string[];
}

/**
 * Copies the old OpenScreen profile into the new Bluer Screen profile once, before Chromium
 * opens the directory. Returns the legacy directory that was migrated, or null when nothing
 * was done. The legacy directory is left untouched as a backup.
 */
export function migrateLegacyUserData({
	currentUserData,
	appData,
	legacyDirNames = LEGACY_DIR_NAMES,
}: MigrateLegacyUserDataOptions): string | null {
	const current = path.resolve(currentUserData);
	if (existsSync(path.join(current, MIGRATION_MARKER))) return null;
	if (!isFreshProfile(current)) return null;

	const legacy = legacyDirNames
		.map((name) => path.join(appData, name))
		.map((dir) => path.resolve(dir))
		.find(
			(dir) =>
				dir !== current && existsSync(dir) && (hasMeaningfulData(dir) || hasStoredLocale(dir)),
		);
	if (!legacy) return null;

	mkdirSync(current, { recursive: true });
	cpSync(legacy, current, {
		recursive: true,
		force: true,
		errorOnExist: false,
		filter: (source) => !isEphemeral(path.basename(source)),
	});
	writeFileSync(
		path.join(current, MIGRATION_MARKER),
		`${JSON.stringify({ migratedFrom: legacy, migratedAt: new Date().toISOString() }, null, 2)}\n`,
		"utf8",
	);
	return legacy;
}
