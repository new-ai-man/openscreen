import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const REAL_PLATFORM = process.platform;

const electron = vi.hoisted(() => {
	const windows: FakeWindow[] = [];

	class FakeWindow {
		options: Record<string, unknown>;
		webContents = {
			on: vi.fn(),
			once: vi.fn(),
			send: vi.fn(),
			insertCSS: vi.fn(async () => undefined),
		};
		once = vi.fn();
		on = vi.fn();
		show = vi.fn();
		setAutoHideMenuBar = vi.fn();
		loadURL = vi.fn();
		loadFile = vi.fn();

		constructor(options: Record<string, unknown>) {
			this.options = options;
			windows.push(this);
		}
	}

	const display = {
		workArea: { x: 0, y: 25, width: 1470, height: 900 },
		workAreaSize: { width: 1470, height: 900 },
	};
	return { windows, FakeWindow, display };
});

vi.mock("electron", () => ({
	app: {
		commandLine: { hasSwitch: () => false, getSwitchValue: () => "" },
		getPath: () => "/tmp",
		getVersion: () => "0.0.0",
		getSystemVersion: () => "26.0",
		isPackaged: false,
	},
	BrowserWindow: electron.FakeWindow,
	ipcMain: { on: vi.fn(), handle: vi.fn() },
	Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
	screen: {
		getPrimaryDisplay: () => electron.display,
		getDisplayMatching: () => electron.display,
		on: vi.fn(),
	},
}));

let createHomeWindow: typeof import("./windows").createHomeWindow;

beforeAll(async () => {
	// windows.ts reads the platform and the macOS major version at import time.
	Object.defineProperty(process, "platform", { value: "darwin", configurable: true });
	Object.defineProperty(process, "getSystemVersion", {
		value: () => "26.0",
		configurable: true,
	});
	({ createHomeWindow } = await import("./windows"));
});

afterAll(() => {
	Object.defineProperty(process, "platform", { value: REAL_PLATFORM, configurable: true });
	Reflect.deleteProperty(process, "getSystemVersion");
});

beforeEach(() => {
	electron.windows.length = 0;
});

describe("createHomeWindow", () => {
	it("opens an ordinary window routed to the home panel", () => {
		createHomeWindow();
		expect(electron.windows).toHaveLength(1);
		const win = electron.windows[0];
		expect(win.options.alwaysOnTop).toBe(false);
		expect(win.options.skipTaskbar).toBe(false);
		expect(win.options.transparent).toBe(false);
		expect(win.loadFile).toHaveBeenCalledWith(expect.stringContaining("index.html"), {
			query: { windowType: "home" },
		});
	});

	it("fits inside the display work area and centres itself", () => {
		createHomeWindow();
		const { width, height, x, y } = electron.windows[0].options as {
			width: number;
			height: number;
			x: number;
			y: number;
		};
		expect(width).toBeLessThanOrEqual(electron.display.workArea.width);
		expect(height).toBeLessThanOrEqual(electron.display.workArea.height);
		expect(x).toBe(Math.round((electron.display.workArea.width - width) / 2));
		expect(y).toBe(
			Math.round(electron.display.workArea.y + (electron.display.workArea.height - height) / 2),
		);
	});
});
