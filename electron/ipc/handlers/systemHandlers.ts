import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, clipboard, ipcMain, shell } from "electron";

export const SHORTCUTS_FILE = path.join(app.getPath("userData"), "shortcuts.json");

// Protocol allowlist. `shell.openExternal` hands the string to the OS handler,
// so `file:`, `ms-msdt:`, a UNC path, or any registered custom scheme is a
// launch primitive — the renderer runs with webSecurity:false and now renders
// model-generated content, so "the renderer is trusted" is not a strong enough
// premise to skip this. http/https/mailto is everything the app actually opens.
const EXTERNAL_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export function resolveAssetBasePath() {
	try {
		if (app.isPackaged) {
			const assetPath = path.join(process.resourcesPath, "assets");
			return pathToFileURL(`${assetPath}${path.sep}`).toString();
		}
		const assetPath = path.join(app.getAppPath(), "public", "assets");
		return pathToFileURL(`${assetPath}${path.sep}`).toString();
	} catch (err) {
		console.error("Failed to resolve asset base path:", err);
		return null;
	}
}

/** IPC handlers for clipboard, external URLs, asset paths, titlebar theme and shortcuts. */
export function registerSystemHandlers(): void {
	// Issue #738: the renderer's `navigator.clipboard.writeText` is always denied
	// here (NotAllowedError: Write permission denied — Electron withholds the
	// clipboard-sanitized-write permission from the renderer), so chat's
	// "Copy message" fell to its error toast and the clipboard kept its old
	// content. Main's `clipboard` module has no such permission gate; the
	// preload exposes this as `copyToClipboard`.
	ipcMain.handle("clipboard:write-text", (_event, text: unknown) => {
		if (typeof text !== "string") {
			throw new TypeError("clipboard:write-text expects a string");
		}
		clipboard.writeText(text);
	});

	ipcMain.handle("open-external-url", async (_, url: string) => {
		try {
			const parsed = new URL(url);
			if (!EXTERNAL_URL_PROTOCOLS.has(parsed.protocol)) {
				console.warn(`Refused to open external URL with protocol ${parsed.protocol}`);
				return { success: false, error: `Unsupported URL protocol: ${parsed.protocol}` };
			}
			await shell.openExternal(parsed.toString());
			return { success: true };
		} catch (error) {
			console.error("Failed to open URL:", error);
			return { success: false, error: String(error) };
		}
	});

	// Return base path for assets so renderer can resolve file:// paths in production
	ipcMain.handle("get-asset-base-path", () => {
		return resolveAssetBasePath();
	});

	// Keep the native Windows/Linux window-control overlay in the app's theme
	// colours. The renderer sends the resolved CSS values so the palette stays in
	// one place. No-op on macOS (traffic lights aren't tintable) and on any window
	// that wasn't created with an overlay, which is what setTitleBarOverlay throws on.
	ipcMain.on("set-titlebar-overlay", (event, color: string, symbolColor: string) => {
		try {
			BrowserWindow.fromWebContents(event.sender)?.setTitleBarOverlay({ color, symbolColor });
		} catch {
			// Best-effort cosmetic.
		}
	});

	ipcMain.handle("get-shortcuts", async () => {
		try {
			const data = await fs.readFile(SHORTCUTS_FILE, "utf-8");
			return JSON.parse(data);
		} catch {
			return null;
		}
	});

	ipcMain.handle("save-shortcuts", async (_, shortcuts: unknown) => {
		try {
			await fs.writeFile(SHORTCUTS_FILE, JSON.stringify(shortcuts, null, 2), "utf-8");
			return { success: true };
		} catch (error) {
			console.error("Failed to save shortcuts:", error);
			return { success: false, error: String(error) };
		}
	});
}
