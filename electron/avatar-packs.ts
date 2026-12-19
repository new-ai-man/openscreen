import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import {
	type AvatarPackImportResult,
	type AvatarPackInfo,
	BUILTIN_AVATAR_PREFIX,
} from "../src/lib/avatarPacks";

const AVATAR_EXTENSIONS = new Set([".glb", ".vrm"]);

const BUILTIN_AVATAR_NAMES: Record<string, string> = {
	"original-amber.glb": "Mio",
	"original-sage.glb": "Yuna",
};

function displayName(filePath: string): string {
	const base = path.basename(filePath, path.extname(filePath));
	const spaced = base
		.replace(/[-_.]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (!spaced) return base;
	return spaced.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function bundledAvatarDirs(): string[] {
	return [process.env.VITE_PUBLIC, process.resourcesPath]
		.filter((dir): dir is string => typeof dir === "string" && dir.length > 0)
		.map((dir) => path.join(dir, "avatars"));
}

function userAvatarDir(): string {
	return path.join(app.getPath("userData"), "avatars");
}

function listGlbs(dir: string, builtin: boolean): AvatarPackInfo[] {
	let entries: string[];
	try {
		entries = fs.readdirSync(dir);
	} catch {
		return [];
	}
	const packs: AvatarPackInfo[] = [];
	for (const entry of entries.sort((a, b) => a.localeCompare(b))) {
		const ext = path.extname(entry).toLowerCase();
		if (!AVATAR_EXTENSIONS.has(ext)) continue;
		const absolute = path.join(dir, entry);
		try {
			if (!fs.statSync(absolute).isFile()) continue;
		} catch {
			continue;
		}
		packs.push({
			id: builtin ? `${BUILTIN_AVATAR_PREFIX}${entry}` : absolute,
			name: builtin ? (BUILTIN_AVATAR_NAMES[entry] ?? displayName(entry)) : displayName(entry),
			path: absolute,
			builtin,
		});
	}
	return packs;
}

export function listAvatarPacks(): AvatarPackInfo[] {
	const packs: AvatarPackInfo[] = [];
	const seen = new Set<string>();
	const dirs: Array<{ dir: string; builtin: boolean }> = [
		...bundledAvatarDirs().map((dir) => ({ dir, builtin: true })),
		{ dir: userAvatarDir(), builtin: false },
	];
	for (const { dir, builtin } of dirs) {
		for (const pack of listGlbs(dir, builtin)) {
			if (!seen.has(pack.id)) {
				seen.add(pack.id);
				packs.push(pack);
			}
		}
	}
	return packs;
}

async function importAvatarPack(owner: BrowserWindow | null): Promise<AvatarPackImportResult> {
	const result = owner
		? await dialog.showOpenDialog(owner, {
				title: "Import avatar (GLB)",
				properties: ["openFile"],
				filters: [{ name: "glTF Avatar", extensions: ["glb", "vrm"] }],
			})
		: await dialog.showOpenDialog({
				title: "Import avatar (GLB)",
				properties: ["openFile"],
				filters: [{ name: "glTF Avatar", extensions: ["glb", "vrm"] }],
			});
	if (result.canceled || result.filePaths.length === 0) {
		return { success: false, canceled: true };
	}
	const source = result.filePaths[0];
	const ext = path.extname(source).toLowerCase();
	if (!AVATAR_EXTENSIONS.has(ext)) {
		return { success: false, error: "Avatar packs must be .glb or .vrm files." };
	}
	try {
		const dir = userAvatarDir();
		await fsp.mkdir(dir, { recursive: true });
		const base =
			path
				.basename(source, path.extname(source))
				.replace(/[^a-zA-Z0-9._-]+/g, "-")
				.replace(/^-+|-+$/g, "") || "avatar";
		let target = path.join(dir, `${base}${ext}`);
		for (let suffix = 2; fs.existsSync(target); suffix++) {
			target = path.join(dir, `${base}-${suffix}${ext}`);
		}
		await fsp.copyFile(source, target);
		return {
			success: true,
			pack: {
				id: target,
				name: displayName(target),
				path: target,
				builtin: false,
			},
		};
	} catch (error) {
		return {
			success: false,
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

const MAX_AVATAR_BYTES = 30 * 1024 * 1024;

/** Bytes of a known avatar pack, for in-browser live previews. Only ids the app itself lists
 *  are readable, so this cannot be pointed at arbitrary files. */
async function readAvatarPack(id: string): Promise<ArrayBuffer | null> {
	if (typeof id !== "string") return null;
	const pack = listAvatarPacks().find((entry) => entry.id === id);
	if (!pack?.path) return null;
	try {
		const buffer = await fsp.readFile(pack.path);
		if (buffer.byteLength === 0 || buffer.byteLength > MAX_AVATAR_BYTES) return null;
		return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
	} catch {
		return null;
	}
}

export function registerAvatarPackIpc(): void {
	ipcMain.removeHandler("avatars:list");
	ipcMain.removeHandler("avatars:import");
	ipcMain.removeHandler("avatars:read");
	ipcMain.handle("avatars:list", () => listAvatarPacks());
	ipcMain.handle("avatars:import", (event) =>
		importAvatarPack(BrowserWindow.fromWebContents(event.sender)),
	);
	ipcMain.handle("avatars:read", (_event, id: unknown) =>
		typeof id === "string" ? readAvatarPack(id) : null,
	);
}
