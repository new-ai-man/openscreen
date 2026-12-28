// The macOS release job packs with `--dir`, which electron-builder treats as "no updater target"
// and so writes no app-update.yml (#1431). after-pack.cjs fills that gap; these pin that it writes
// the file on macOS only, never overwrites electron-builder's own, and writes what electron-updater
// reads.

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const afterPack = require("./after-pack.cjs").default;

const dirs = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function context(electronPlatformName) {
	const appOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "after-pack-"));
	dirs.push(appOutDir);
	const resources = path.join(appOutDir, "Openscreen.app/Contents/Resources");
	fs.mkdirSync(resources, { recursive: true });
	return {
		electronPlatformName,
		appOutDir,
		file: path.join(resources, "app-update.yml"),
		packager: {
			getResourcesDir: () => resources,
			config: { publish: [{ provider: "github", owner: "getopenscreen", repo: "openscreen" }] },
			appInfo: { updaterCacheDirName: "openscreen-updater" },
		},
	};
}

describe("afterPack app-update.yml", () => {
	it("writes the file into a macOS bundle", async () => {
		const ctx = context("darwin");
		await afterPack(ctx);
		expect(fs.readFileSync(ctx.file, "utf8")).toBe(
			"provider: github\nowner: getopenscreen\nrepo: openscreen\nupdaterCacheDirName: openscreen-updater\n",
		);
	});

	it("leaves electron-builder's own file alone", async () => {
		const ctx = context("darwin");
		fs.writeFileSync(ctx.file, "provider: generic\n");
		await afterPack(ctx);
		expect(fs.readFileSync(ctx.file, "utf8")).toBe("provider: generic\n");
	});

	it("accepts a single publish object as well as an array", async () => {
		const ctx = context("darwin");
		ctx.packager.config.publish = ctx.packager.config.publish[0];
		await afterPack(ctx);
		expect(fs.readFileSync(ctx.file, "utf8")).toMatch(/^provider: github\n/);
	});

	it("prefers the first mac.publish entry over the global list", async () => {
		const ctx = context("darwin");
		ctx.packager.platformSpecificBuildOptions = {
			publish: [
				{ provider: "generic", url: "x" },
				{ provider: "github", owner: "o", repo: "r" },
			],
		};
		await afterPack(ctx);
		expect(fs.readFileSync(ctx.file, "utf8")).toMatch(/^provider: generic\nurl: x\n/);
	});

	it("expands an env placeholder in the generic feed url", async () => {
		const name = "AFTER_PACK_TEST_RELEASE_PUBLIC_URL";
		const previous = process.env[name];
		process.env[name] = "https://downloads.example.com/bluer-screen";
		try {
			const ctx = context("darwin");
			ctx.packager.config.publish = [{ provider: "generic", url: `\${env.${name}}` }];
			await afterPack(ctx);
			expect(fs.readFileSync(ctx.file, "utf8")).toBe(
				"provider: generic\nurl: https://downloads.example.com/bluer-screen\nupdaterCacheDirName: openscreen-updater\n",
			);
		} finally {
			if (previous === undefined) delete process.env[name];
			else process.env[name] = previous;
		}
	});

	it("refuses to write a feed url whose env placeholder is unset", async () => {
		const name = "AFTER_PACK_TEST_MISSING_RELEASE_PUBLIC_URL";
		const previous = process.env[name];
		delete process.env[name];
		try {
			const ctx = context("darwin");
			ctx.packager.config.publish = [{ provider: "generic", url: `\${env.${name}}` }];
			await expect(afterPack(ctx)).rejects.toThrow(`${name} is not set for app-update.yml`);
		} finally {
			if (previous !== undefined) process.env[name] = previous;
		}
	});

	it("writes nothing on Windows or Linux", async () => {
		for (const platform of ["win32", "linux"]) {
			const ctx = context(platform);
			await afterPack(ctx);
			expect(fs.existsSync(ctx.file)).toBe(false);
		}
	});
});
