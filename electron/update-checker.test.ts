import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	checkLatestRelease,
	compareVersions,
	parseUpdateFeedVersion,
	readUpdateFeedUrl,
	updateFeedFile,
} from "./update-checker";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
	dirs.length = 0;
});
function tempDir(): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), "os-update-feed-"));
	dirs.push(dir);
	return dir;
}

function feedResponse(text: string, status = 200) {
	return {
		ok: status >= 200 && status < 300,
		status,
		text: vi.fn().mockResolvedValue(text),
	};
}

describe("compareVersions", () => {
	it("implements semantic version ordering for stable and prerelease builds", () => {
		expect(compareVersions("v2.0.0", "1.9.9")).toBeGreaterThan(0);
		expect(compareVersions("1.9.0", "1.9.0-rc.2")).toBeGreaterThan(0);
		expect(compareVersions("1.9.0-rc.10", "1.9.0-rc.2")).toBeGreaterThan(0);
		expect(compareVersions("1.9.0+build.2", "v1.9.0+build.1")).toBe(0);
	});

	it("preserves precision for oversized core identifiers", () => {
		expect(compareVersions("9007199254740993.0.0", "9007199254740992.0.0")).toBeGreaterThan(0);
	});

	it.each([
		"01.0.0",
		"1.02.0",
		"1.0.03",
		"1.0.0-rc.01",
	])("rejects leading-zero numeric identifiers in %s", (version) => {
		expect(() => compareVersions(version, "1.0.0")).toThrow("invalid semantic version");
	});
});

describe("update feed helpers", () => {
	it("picks the feed file per platform", () => {
		expect(updateFeedFile("darwin")).toBe("latest-mac.yml");
		expect(updateFeedFile("win32")).toBe("latest.yml");
	});

	it("reads the version from electron-updater's feed", () => {
		expect(parseUpdateFeedVersion("version: 2.2.0\nfiles:\n  - url: x.exe\n")).toBe("2.2.0");
		expect(parseUpdateFeedVersion("version: '2.2.0-rc.1'\n")).toBe("2.2.0-rc.1");
		expect(() => parseUpdateFeedVersion("files: []\n")).toThrow(
			"invalid update feed: missing version",
		);
		expect(() => parseUpdateFeedVersion("version: nope\n")).toThrow("invalid semantic version");
	});

	it("reads the https feed base from app-update.yml", () => {
		const resources = tempDir();
		writeFileSync(
			path.join(resources, "app-update.yml"),
			"provider: generic\nurl: https://downloads.example.com/bluer-screen/\nupdaterCacheDirName: x\n",
		);
		expect(readUpdateFeedUrl(resources)).toBe("https://downloads.example.com/bluer-screen");
	});

	it("returns null when app-update.yml is missing or unusable", () => {
		const resources = tempDir();
		expect(readUpdateFeedUrl(resources)).toBeNull();

		writeFileSync(path.join(resources, "app-update.yml"), "provider: generic\n");
		expect(readUpdateFeedUrl(resources)).toBeNull();

		writeFileSync(
			path.join(resources, "app-update.yml"),
			"provider: generic\nurl: http://downloads.example.com/app\n",
		);
		expect(readUpdateFeedUrl(resources)).toBeNull();
	});
});

describe("checkLatestRelease", () => {
	it("reports a newer stable version from the generic feed", async () => {
		const fetchLatest = vi
			.fn()
			.mockResolvedValue(
				feedResponse(
					"version: 1.10.0\nfiles:\n  - url: Bluer-Screen-Setup-1.10.0.exe\n    sha512: abc\n",
				),
			);

		await expect(
			checkLatestRelease({
				currentVersion: "1.9.0",
				feedUrl: "https://downloads.example.com/bluer-screen/",
				fetchLatest,
				platform: "win32",
			}),
		).resolves.toEqual({
			kind: "available",
			currentVersion: "1.9.0",
			latestVersion: "1.10.0",
		});
		expect(fetchLatest).toHaveBeenCalledWith(
			"https://downloads.example.com/bluer-screen/latest.yml",
			expect.objectContaining({
				headers: expect.objectContaining({ Accept: "text/yaml, text/plain, */*" }),
			}),
		);
	});

	it("reads latest-mac.yml on macOS", async () => {
		const fetchLatest = vi.fn().mockResolvedValue(feedResponse("version: 2.0.0\n"));

		await checkLatestRelease({
			currentVersion: "1.9.0",
			feedUrl: "https://downloads.example.com/bluer-screen",
			fetchLatest,
			platform: "darwin",
		});

		expect(fetchLatest).toHaveBeenCalledWith(
			"https://downloads.example.com/bluer-screen/latest-mac.yml",
			expect.anything(),
		);
	});

	it("reports current when the installed version is equal or newer", async () => {
		const fetchLatest = vi.fn().mockResolvedValue(feedResponse("version: 1.9.0\n"));

		await expect(
			checkLatestRelease({
				currentVersion: "1.9.1",
				feedUrl: "https://downloads.example.com/bluer-screen",
				fetchLatest,
				platform: "win32",
			}),
		).resolves.toEqual({
			kind: "current",
			currentVersion: "1.9.1",
			latestVersion: "1.9.0",
		});
		await expect(
			checkLatestRelease({
				currentVersion: "1.9.0",
				feedUrl: "https://downloads.example.com/bluer-screen",
				fetchLatest,
				platform: "win32",
			}),
		).resolves.toEqual({
			kind: "current",
			currentVersion: "1.9.0",
			latestVersion: "1.9.0",
		});
	});

	it("offers the stable release that supersedes a release candidate", async () => {
		const fetchLatest = vi.fn().mockResolvedValue(feedResponse("version: 2.2.0\n"));

		await expect(
			checkLatestRelease({
				currentVersion: "2.2.0-rc.2",
				feedUrl: "https://downloads.example.com/bluer-screen",
				fetchLatest,
				platform: "win32",
			}),
		).resolves.toMatchObject({ kind: "available", latestVersion: "2.2.0" });
	});

	it("forwards the cancellation signal", async () => {
		const fetchLatest = vi.fn().mockResolvedValue(feedResponse("version: 1.9.0\n"));
		const controller = new AbortController();

		await checkLatestRelease({
			currentVersion: "1.9.0",
			feedUrl: "https://downloads.example.com/bluer-screen",
			fetchLatest,
			platform: "win32",
			signal: controller.signal,
		});

		expect(fetchLatest).toHaveBeenCalledWith(
			"https://downloads.example.com/bluer-screen/latest.yml",
			expect.objectContaining({ signal: controller.signal }),
		);
	});

	it("rejects an insecure or malformed feed URL", async () => {
		const fetchLatest = vi.fn();
		await expect(
			checkLatestRelease({
				currentVersion: "1.9.0",
				feedUrl: "http://downloads.example.com/bluer-screen",
				fetchLatest,
			}),
		).rejects.toThrow("invalid update feed URL");
		await expect(
			checkLatestRelease({ currentVersion: "1.9.0", feedUrl: "not a url", fetchLatest }),
		).rejects.toThrow("invalid update feed URL");
		expect(fetchLatest).not.toHaveBeenCalled();
	});

	it("rejects unsuccessful or malformed feed responses", async () => {
		const unavailable = vi.fn().mockResolvedValue(feedResponse("", 503));
		await expect(
			checkLatestRelease({
				currentVersion: "1.9.0",
				feedUrl: "https://downloads.example.com/bluer-screen",
				fetchLatest: unavailable,
				platform: "win32",
			}),
		).rejects.toThrow("update feed check failed (503)");

		const malformed = vi.fn().mockResolvedValue(feedResponse("files: []\n"));
		await expect(
			checkLatestRelease({
				currentVersion: "1.9.0",
				feedUrl: "https://downloads.example.com/bluer-screen",
				fetchLatest: malformed,
				platform: "win32",
			}),
		).rejects.toThrow("invalid update feed: missing version");
	});
});
