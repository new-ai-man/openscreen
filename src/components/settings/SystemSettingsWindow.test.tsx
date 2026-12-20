// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SystemSettingsWindow } from "./SystemSettingsWindow";

const setLocale = vi.hoisted(() => vi.fn());
const setTheme = vi.hoisted(() => vi.fn());
const openShortcutsConfig = vi.hoisted(() => vi.fn());

vi.mock("@/contexts/I18nContext", () => ({
	useI18n: () => ({ locale: "zh-CN", setLocale }),
	useScopedT: () => (key: string) => key,
}));

const persistShortcuts = vi.hoisted(() => vi.fn(async () => true));
const setShortcuts = vi.hoisted(() => vi.fn());
vi.mock("@/contexts/ShortcutsContext", async () => {
	const { DEFAULT_SHORTCUTS } =
		await vi.importActual<typeof import("@/lib/shortcuts")>("@/lib/shortcuts");
	return {
		useShortcuts: () => ({
			shortcuts: DEFAULT_SHORTCUTS,
			isMac: false,
			setShortcuts,
			persistShortcuts,
			openAppAvailable: true,
			isConfigOpen: false,
			openConfig: openShortcutsConfig,
			closeConfig: vi.fn(),
		}),
	};
});

vi.mock("@/hooks/useTheme", () => ({
	useTheme: () => ({ theme: "light", preference: "light", toggle: vi.fn(), setTheme }),
}));

vi.mock("@/hooks/useUpdateBadge", () => ({
	useUpdateBadge: () => null,
}));

vi.mock("@/i18n/loader", () => ({
	getAvailableLocales: () => ["en", "zh-CN"],
	getLocaleName: (code: string) => (code === "zh-CN" ? "简体中文" : "English"),
}));

vi.mock("@/utils/platformUtils", () => ({
	getPlatform: () => "darwin",
}));

vi.mock("@/components/ai-edition/AiSettingsPanel", () => ({
	AiSettingsPanel: () => <div data-testid="ai-settings-panel" />,
}));

vi.mock("@/components/ai-edition/v4/RecStage", () => ({
	RecStage: ({ onStartRecording }: { onStartRecording: () => void }) => (
		<button type="button" data-testid="rec-stage-start" onClick={onStartRecording}>
			recording-stage
		</button>
	),
}));

vi.mock("@/components/permissions/PermissionsWindow", () => ({
	PermissionsPanel: ({ embedded }: { embedded?: boolean }) => (
		<div data-testid="permissions-panel" data-embedded={embedded ? "true" : "false"} />
	),
}));

const startNewRecording = vi.fn(async () => ({ success: true }));
const checkForUpdates = vi.fn(async () => undefined);
const saveDiagnostics = vi.fn(async () => undefined);
const showAbout = vi.fn(async () => undefined);
const getAppInfo = vi.fn(async () => ({ version: "2.5.0", canCheckForUpdates: true }));
const getUsagePingSettings = vi.fn(async () => ({ available: false, enabled: true }));
const setUsagePingEnabled = vi.fn(async (enabled: boolean) => ({ success: true, enabled }));
const getRecordingPrefs = vi.fn(async () => ({ experimentalVirtualAvatarEnabled: false }));
const setRecordingPrefs = vi.fn(async (patch: { experimentalVirtualAvatarEnabled?: boolean }) => ({
	experimentalVirtualAvatarEnabled: patch.experimentalVirtualAvatarEnabled === true,
}));

beforeEach(() => {
	setLocale.mockClear();
	setTheme.mockClear();
	openShortcutsConfig.mockClear();
	persistShortcuts.mockClear();
	setShortcuts.mockClear();
	startNewRecording.mockClear();
	checkForUpdates.mockClear();
	saveDiagnostics.mockClear();
	showAbout.mockClear();
	getAppInfo.mockClear();
	getAppInfo.mockResolvedValue({ version: "2.5.0", canCheckForUpdates: true });
	getUsagePingSettings.mockReset();
	getUsagePingSettings.mockResolvedValue({ available: false, enabled: true });
	setUsagePingEnabled.mockReset();
	setUsagePingEnabled.mockImplementation(async (enabled: boolean) => ({ success: true, enabled }));
	getRecordingPrefs.mockReset();
	getRecordingPrefs.mockImplementation(
		() => new Promise<{ experimentalVirtualAvatarEnabled: boolean }>(() => undefined),
	);
	setRecordingPrefs.mockReset();
	setRecordingPrefs.mockImplementation(
		async (patch: { experimentalVirtualAvatarEnabled?: boolean }) => ({
			experimentalVirtualAvatarEnabled: patch.experimentalVirtualAvatarEnabled === true,
		}),
	);
	vi.spyOn(window, "close").mockImplementation(() => undefined);
	Object.defineProperty(window, "electronAPI", {
		value: {
			getAppInfo,
			startNewRecording,
			checkForUpdates,
			saveDiagnostics,
			showAbout,
			getUsagePingSettings,
			setUsagePingEnabled,
			getRecordingPrefs,
			setRecordingPrefs,
		},
		configurable: true,
	});
});

afterEach(() => {
	cleanup();
});

describe("SystemSettingsWindow", () => {
	it("changes the interface language and persists through setLocale", () => {
		render(<SystemSettingsWindow />);
		const select = screen.getByTestId("system-language-select");
		expect(select).toHaveValue("zh-CN");
		fireEvent.change(select, { target: { value: "en" } });
		expect(setLocale).toHaveBeenCalledWith("en");
	});

	it("switches the theme", () => {
		render(<SystemSettingsWindow />);
		fireEvent.click(screen.getByTestId("system-theme-dark"));
		expect(setTheme).toHaveBeenCalledWith("dark");
	});

	it("follows the system clock theme", () => {
		render(<SystemSettingsWindow />);
		fireEvent.click(screen.getByTestId("system-theme-system"));
		expect(setTheme).toHaveBeenCalledWith("system");
	});

	it("does not expose a floating bar orientation preference", () => {
		render(<SystemSettingsWindow />);
		expect(screen.queryByTestId("system-hud-horizontal")).not.toBeInTheDocument();
		expect(screen.queryByTestId("system-hud-vertical")).not.toBeInTheDocument();
	});
	it("places keyboard shortcuts third from last and edits them inline", async () => {
		render(<SystemSettingsWindow />);
		const navItems = screen.getAllByTestId(/^system-settings-nav-/);
		expect(navItems[navItems.length - 3]).toHaveAttribute(
			"data-testid",
			"system-settings-nav-shortcuts",
		);
		expect(screen.queryByTestId("system-open-shortcuts")).not.toBeInTheDocument();
		fireEvent.click(screen.getByTestId("system-settings-nav-shortcuts"));
		expect(screen.getByTestId("system-settings-shortcuts")).toBeInTheDocument();
		expect(screen.getByTestId("shortcuts-settings-panel")).toBeInTheDocument();
		expect(screen.getByText("globalSection")).toBeInTheDocument();
		expect(screen.getByTestId("shortcut-key-openApp")).toBeInTheDocument();
		expect(screen.getByText("editorSection")).toBeInTheDocument();
		const addZoom = screen.getByTestId("shortcut-key-addZoom");
		expect(addZoom).toHaveTextContent("Z");
		fireEvent.click(addZoom);
		expect(addZoom).toHaveTextContent("pressKey");
		fireEvent.keyDown(window, { key: "k" });
		await waitFor(() => expect(screen.getByTestId("shortcut-key-addZoom")).toHaveTextContent("K"));
		fireEvent.click(screen.getByTestId("shortcut-save"));
		await waitFor(() => expect(persistShortcuts).toHaveBeenCalledTimes(1));
		expect(setShortcuts).toHaveBeenCalledTimes(1);
	});
	it("shows the anonymous usage toggle when available and persists changes", async () => {
		getUsagePingSettings.mockResolvedValue({ available: true, enabled: true });
		render(<SystemSettingsWindow />);
		const toggle = await screen.findByTestId("system-usage-ping");
		expect(toggle).toHaveAttribute("aria-checked", "true");
		fireEvent.click(toggle);
		await waitFor(() => expect(setUsagePingEnabled).toHaveBeenCalledWith(false));
		await waitFor(() =>
			expect(screen.getByTestId("system-usage-ping")).toHaveAttribute("aria-checked", "false"),
		);
	});

	it("lists each experimental feature with its own switch on the experimental tab", async () => {
		getRecordingPrefs.mockResolvedValue({ experimentalVirtualAvatarEnabled: false });
		render(<SystemSettingsWindow />);
		expect(screen.queryByTestId("system-experimental-virtual-avatar")).not.toBeInTheDocument();
		fireEvent.click(screen.getByTestId("system-settings-nav-experimental"));
		expect(screen.getByTestId("system-settings-experimental")).toBeInTheDocument();
		const toggle = screen.getByRole("switch", { name: "layout.webcamAvatar" });
		await waitFor(() => expect(getRecordingPrefs).toHaveBeenCalled());
		expect(toggle).toHaveAttribute("aria-checked", "false");
		fireEvent.click(toggle);
		await waitFor(() =>
			expect(setRecordingPrefs).toHaveBeenCalledWith({
				experimentalVirtualAvatarEnabled: true,
			}),
		);
		await waitFor(() =>
			expect(screen.getByRole("switch", { name: "layout.webcamAvatar" })).toHaveAttribute(
				"aria-checked",
				"true",
			),
		);
	});

	it("renders recording settings as its own tab and starts a take from it", () => {
		render(<SystemSettingsWindow />);
		fireEvent.click(screen.getByTestId("system-settings-nav-recording"));
		expect(screen.getByTestId("system-settings-recording")).toBeInTheDocument();
		fireEvent.click(screen.getByTestId("rec-stage-start"));
		expect(startNewRecording).toHaveBeenCalledTimes(1);
	});

	it("embeds the macOS permissions panel inside the General tab below the preferences", () => {
		render(<SystemSettingsWindow />);
		expect(screen.queryByTestId("system-settings-nav-permissions")).not.toBeInTheDocument();
		expect(screen.getByTestId("system-settings-permissions")).toBeInTheDocument();
		expect(screen.getByTestId("permissions-panel")).toHaveAttribute("data-embedded", "true");
	});

	it("shows the embedded AI settings", () => {
		render(<SystemSettingsWindow />);
		fireEvent.click(screen.getByTestId("system-settings-nav-ai"));
		expect(screen.getByTestId("ai-settings-panel")).toBeInTheDocument();
	});

	it("shows the version and exposes update and diagnostics actions", async () => {
		render(<SystemSettingsWindow />);
		fireEvent.click(screen.getByTestId("system-settings-nav-about"));
		expect((await screen.findAllByText("Bluer Screen v2.5.0")).length).toBeGreaterThan(0);
		fireEvent.click(screen.getByTestId("system-check-updates"));
		await waitFor(() => expect(checkForUpdates).toHaveBeenCalledTimes(1));
		fireEvent.click(screen.getByTestId("system-save-diagnostics"));
		expect(saveDiagnostics).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByTestId("system-show-about"));
		expect(showAbout).toHaveBeenCalledTimes(1);
	});
});
