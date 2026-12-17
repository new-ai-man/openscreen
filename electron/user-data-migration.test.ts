import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isFreshProfile, migrateLegacyUserData } from "./user-data-migration";

const roots: string[] = [];

function tempRoot(): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), "bluer-screen-migration-"));
	roots.push(dir);
	return dir;
}

function write(file: string, contents: string): void {
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, contents, "utf8");
}

afterEach(() => {
	for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("migrateLegacyUserData", () => {
	it("copies the legacy openscreen profile into a fresh bluer-screen profile", () => {
		const appData = tempRoot();
		const legacy = path.join(appData, "openscreen");
		const current = path.join(appData, "bluer-screen");

		write(
			path.join(legacy, "Local Storage", "leveldb", "000003.log"),
			"openscreen-localezh-CNopenscreen-theme",
		);
		write(path.join(legacy, "llm-config.json"), '{"provider":"openai-compatible"}');
		write(path.join(legacy, "recording-settings.json"), '{"countdownSeconds":3}');
		write(path.join(legacy, "projects", "proj_1", "project.json"), "{}");

		// The renamed app already ran once and wrote its own fresh defaults.
		write(path.join(current, "recording-settings.json"), '{"countdownSeconds":3}');
		mkdirSync(path.join(current, "projects"), { recursive: true });
		write(path.join(current, "Local Storage", "leveldb", "000003.log"), "openscreen-theme-light");

		const migratedFrom = migrateLegacyUserData({ currentUserData: current, appData });

		expect(migratedFrom).toBe(legacy);
		expect(readFileSync(path.join(current, "llm-config.json"), "utf8")).toContain(
			"openai-compatible",
		);
		expect(readFileSync(path.join(current, "projects", "proj_1", "project.json"), "utf8")).toBe(
			"{}",
		);
		expect(
			readFileSync(path.join(current, "Local Storage", "leveldb", "000003.log"), "utf8"),
		).toContain("openscreen-locale");
		expect(existsSync(path.join(current, ".migrated-from-openscreen"))).toBe(true);
		// The legacy profile is kept as a backup.
		expect(existsSync(path.join(legacy, "llm-config.json"))).toBe(true);
	});

	it("does not overwrite a profile that already holds user data", () => {
		const appData = tempRoot();
		const legacy = path.join(appData, "openscreen");
		const current = path.join(appData, "bluer-screen");

		write(path.join(legacy, "llm-config.json"), '{"model":"old"}');
		write(path.join(current, "llm-config.json"), '{"model":"new"}');
		write(path.join(current, "projects", "proj_new", "project.json"), "{}");

		expect(migrateLegacyUserData({ currentUserData: current, appData })).toBeNull();
		expect(readFileSync(path.join(current, "llm-config.json"), "utf8")).toContain("new");
	});

	it("runs only once", () => {
		const appData = tempRoot();
		const legacy = path.join(appData, "openscreen");
		const current = path.join(appData, "bluer-screen");

		write(path.join(legacy, "llm-config.json"), "{}");
		expect(migrateLegacyUserData({ currentUserData: current, appData })).toBe(legacy);
		expect(migrateLegacyUserData({ currentUserData: current, appData })).toBeNull();
	});

	it("finds the packaged Openscreen directory too", () => {
		const appData = tempRoot();
		const legacy = path.join(appData, "Openscreen");
		const current = path.join(appData, "Bluer Screen");
		write(path.join(legacy, "Local Storage", "leveldb", "000003.log"), "openscreen-localezh-CN");
		write(path.join(legacy, "recording-settings.json"), '{"countdownSeconds":5}');

		expect(migrateLegacyUserData({ currentUserData: current, appData })).not.toBeNull();
		expect(readFileSync(path.join(current, "recording-settings.json"), "utf8")).toContain("5");
	});

	it("treats a fresh profile with default files as fresh, and one with a project as used", () => {
		const appData = tempRoot();
		const fresh = path.join(appData, "fresh");
		write(path.join(fresh, "recording-settings.json"), "{}");
		mkdirSync(path.join(fresh, "projects"), { recursive: true });
		expect(isFreshProfile(fresh)).toBe(true);

		write(path.join(fresh, "projects", "proj_1", "project.json"), "{}");
		expect(isFreshProfile(fresh)).toBe(false);
	});
});
