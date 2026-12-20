// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assetSchema, createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";

vi.mock("@/contexts/I18nContext", () => ({
	useI18n: () => ({ locale: "en", setLocale: vi.fn() }),
	useScopedT: () => (key: string) => key,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { MediaLibraryPane } from "./MediaLibraryPane";

type ElectronStub = {
	openMediaFilePicker: ReturnType<typeof vi.fn>;
	importPresetMedia: ReturnType<typeof vi.fn>;
};

const videoAsset = assetSchema.parse({
	id: "asset-video",
	label: "demo.mp4",
	originalPath: "/media/demo.mp4",
	kind: "video",
	durationSec: 12,
});
const audioAsset = assetSchema.parse({
	id: "asset-audio",
	label: "voice.mp3",
	originalPath: "/media/voice.mp3",
	kind: "audio",
	durationSec: 5,
});
const imageAsset = assetSchema.parse({
	id: "asset-image",
	label: "photo.jpg",
	originalPath: "/media/photo.jpg.still.mp4",
	kind: "video",
	durationSec: 4,
});

let electron: ElectronStub;

function seedStore(
	document: ReturnType<typeof createEmptyDocument>,
	projectId: string | null = "p",
) {
	useProjectStore.setState({ projectId, document });
}

function openPresetsTab() {
	fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabPresets" }));
}

beforeEach(() => {
	toast.success.mockReset();
	toast.error.mockReset();
	toast.info.mockReset();
	electron = {
		openMediaFilePicker: vi.fn(),
		importPresetMedia: vi.fn(),
	};
	Object.defineProperty(window, "electronAPI", {
		value: electron,
		configurable: true,
		writable: true,
	});
	const document = createEmptyDocument({ projectId: "p", title: "Demo" });
	seedStore({
		...document,
		assets: [videoAsset, audioAsset, imageAsset],
		audioTracks: [],
	});
});

afterEach(() => {
	cleanup();
	useProjectStore.setState({ document: null, projectId: null });
});

describe("MediaLibraryPane", () => {
	it("puts the source switch in the header and the media categories in the body", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const importTab = screen.getByRole("tab", { name: "mediaLibrary.tabImport" });
		const presetsTab = screen.getByRole("tab", { name: "mediaLibrary.tabPresets" });
		const categoryTabs = [
			screen.getByRole("tab", { name: "mediaLibrary.tabAll" }),
			screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }),
			screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }),
			screen.getByRole("tab", { name: "mediaLibrary.tabImage" }),
		];
		expect(screen.getAllByRole("tab")).toHaveLength(6);
		expect(importTab).toHaveAttribute("aria-selected", "true");
		expect(presetsTab).toHaveAttribute("aria-selected", "false");
		expect(categoryTabs[0]).toHaveAttribute("aria-selected", "true");
		for (const tab of categoryTabs.slice(1)) {
			expect(tab).toHaveAttribute("aria-selected", "false");
		}
		// The source switch sits in the pane header, beside the title, not in the body.
		const header = importTab.closest("header");
		expect(header).not.toBeNull();
		expect(header?.contains(presetsTab)).toBe(true);
		expect(header?.contains(categoryTabs[0])).toBe(false);
	});

	it("splits importing and built-in presets into two subtabs, showing one at a time", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const importTab = screen.getByRole("tab", { name: "mediaLibrary.tabImport" });
		const presetsTab = screen.getByRole("tab", { name: "mediaLibrary.tabPresets" });
		expect(screen.getByRole("button", { name: /mediaStage.importMedia/ })).toBeInTheDocument();
		expect(screen.getByPlaceholderText("mediaStage.searchPlaceholder")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();

		openPresetsTab();

		expect(presetsTab).toHaveAttribute("aria-selected", "true");
		expect(importTab).toHaveAttribute("aria-selected", "false");
		expect(screen.queryByRole("button", { name: /mediaStage.importMedia/ })).toBeNull();
		expect(screen.queryByPlaceholderText("mediaStage.searchPlaceholder")).toBeNull();
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickUp" })).toBeInTheDocument();
	});

	it("filters imported media by category", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }));
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.queryByRole("button", { name: "photo.jpg" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getByRole("button", { name: "voice.mp3" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "photo.jpg" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabImage" }));
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.getByRole("button", { name: "photo.jpg" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAll" }));
		expect(screen.getByRole("button", { name: "demo.mp4" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "voice.mp3" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "photo.jpg" })).toBeInTheDocument();
	});

	it("filters built-in media by category and explains an empty one", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		openPresetsTab();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabImage" }));
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAudio" }));
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickUp" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabVideo" }));
		expect(screen.queryByRole("button", { name: "mediaLibrary.wallpaper" })).toBeNull();
		expect(screen.queryByRole("button", { name: "mediaLibrary.clickDown" })).toBeNull();
		expect(screen.getByText("mediaLibrary.builtinEmpty")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "mediaLibrary.tabAll" }));
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })).toHaveLength(18);
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeInTheDocument();
		expect(screen.queryByText("mediaLibrary.builtinEmpty")).toBeNull();
	});

	it("imports videos, images and audio through the picker, adding audio straight to the timeline", async () => {
		const addAsset = vi.fn(async (path: string, label: string) => ({
			id: `new-${label}`,
			kind: "video",
			label,
			originalPath: path,
		}));
		const addAudioAsset = vi.fn(async (path: string, label: string) => ({
			id: `new-${label}`,
			kind: "audio",
			label,
			originalPath: path,
		}));
		useProjectStore.setState({
			addAsset: addAsset as never,
			addAudioAsset: addAudioAsset as never,
		});
		electron.openMediaFilePicker.mockResolvedValue({
			success: true,
			files: [
				{ kind: "video", path: "/media/a.mp4", name: "a.mp4" },
				{ kind: "audio", path: "/media/b.mp3", name: "b.mp3" },
				{ kind: "video", path: "/media/c.png", name: "c.png" },
			],
		});

		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		fireEvent.click(screen.getByRole("button", { name: /mediaStage.importMedia/ }));

		await waitFor(() => expect(toast.success).toHaveBeenCalledWith("mediaLibrary.importedCount"));
		expect(addAsset).toHaveBeenNthCalledWith(1, "/media/a.mp4", "a.mp4");
		expect(addAudioAsset).toHaveBeenCalledWith("/media/b.mp3", "b.mp3");
		expect(addAsset).toHaveBeenNthCalledWith(2, "/media/c.png", "c.png");
		expect(toast.success).toHaveBeenCalledTimes(1);
	});

	it("disables importing and presets until a project is open", () => {
		seedStore(createEmptyDocument({ projectId: "p", title: "Demo" }), null);
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		expect(screen.getByRole("button", { name: /mediaStage.importMedia/ })).toBeDisabled();
		expect(electron.openMediaFilePicker).not.toHaveBeenCalled();
		openPresetsTab();
		expect(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[0]).toBeDisabled();
		expect(screen.getByRole("button", { name: "mediaLibrary.clickDown" })).toBeDisabled();
	});

	it("filters the project media list by name", () => {
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		const search = screen.getByPlaceholderText("mediaStage.searchPlaceholder");
		fireEvent.change(search, { target: { value: "voice" } });
		expect(screen.queryByRole("button", { name: "demo.mp4" })).toBeNull();
		expect(screen.getByRole("button", { name: "voice.mp3" })).toBeInTheDocument();
		fireEvent.change(search, { target: { value: "nothing-matches" } });
		expect(screen.queryByRole("button", { name: "voice.mp3" })).toBeNull();
		expect(screen.getByText("mediaLibrary.noResults")).toBeInTheDocument();
	});

	it("adds a project asset to the timeline on click and reports it", async () => {
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		fireEvent.click(screen.getByRole("button", { name: "demo.mp4" }));
		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("asset-video"));
		expect(toast.success).toHaveBeenCalledWith("mediaStage.addedToTimeline");
	});

	it("tells the user when an audio asset is already on the timeline instead of adding it twice", () => {
		const document = useProjectStore.getState().document;
		if (!document) throw new Error("expected seeded document");
		seedStore({
			...document,
			audioTracks: [{ id: "t1", assetId: "asset-audio" } as never],
		});
		const onAddToTimeline = vi.fn(async () => undefined);
		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		fireEvent.click(screen.getByRole("button", { name: "voice.mp3" }));
		expect(onAddToTimeline).not.toHaveBeenCalled();
		expect(toast.info).toHaveBeenCalledWith("mediaLibrary.alreadyOnTimeline");
	});

	it("imports a preset wallpaper and places it on the timeline", async () => {
		const created = assetSchema.parse({
			id: "created-wallpaper",
			label: "wallpaper 01",
			originalPath: "/user/preset-media/wallpaper1.jpg",
			kind: "video",
		});
		const addAsset = vi.fn(async () => created);
		useProjectStore.setState({ addAsset: addAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "image",
			path: created.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[0]);

		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("created-wallpaper"));
		expect(electron.importPresetMedia).toHaveBeenCalledWith("wallpaper-01");
		expect(addAsset).toHaveBeenCalledWith(
			"/user/preset-media/wallpaper1.jpg",
			"mediaLibrary.wallpaper",
		);
	});

	it("reuses a preset already in the project instead of importing it again", async () => {
		const document = useProjectStore.getState().document;
		if (!document) throw new Error("expected seeded document");
		const existing = assetSchema.parse({
			id: "existing-wallpaper",
			label: "wallpaper 02",
			originalPath: "/user/preset-media/wallpaper2.jpg",
			kind: "video",
		});
		seedStore({ ...document, assets: [...document.assets, existing] });
		const addAsset = vi.fn();
		useProjectStore.setState({ addAsset: addAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "image",
			path: existing.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getAllByRole("button", { name: "mediaLibrary.wallpaper" })[1]);

		await waitFor(() => expect(onAddToTimeline).toHaveBeenCalledWith("existing-wallpaper"));
		expect(addAsset).not.toHaveBeenCalled();
	});

	it("imports a preset sound and adds it as a new audio asset", async () => {
		const created = assetSchema.parse({
			id: "created-sound",
			label: "clickDown",
			originalPath: "/user/preset-media/click-down.wav",
			kind: "audio",
		});
		const addAudioAsset = vi.fn(async () => created);
		useProjectStore.setState({ addAudioAsset: addAudioAsset as never });
		const onAddToTimeline = vi.fn(async () => undefined);
		electron.importPresetMedia.mockResolvedValue({
			success: true,
			kind: "audio",
			path: created.originalPath,
		});

		render(<MediaLibraryPane onAddToTimeline={onAddToTimeline} />);
		openPresetsTab();
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.clickDown" }));

		await waitFor(() => expect(toast.success).toHaveBeenCalledWith("mediaStage.addedToTimeline"));
		expect(electron.importPresetMedia).toHaveBeenCalledWith("sfx-click-down");
		expect(addAudioAsset).toHaveBeenCalledWith(
			"/user/preset-media/click-down.wav",
			"mediaLibrary.clickDown",
		);
		expect(onAddToTimeline).not.toHaveBeenCalled();
	});

	it("reports a failed preset import", async () => {
		electron.importPresetMedia.mockResolvedValue({
			success: false,
			message: "Preset file is missing",
		});
		render(<MediaLibraryPane onAddToTimeline={vi.fn(async () => undefined)} />);
		openPresetsTab();
		fireEvent.click(screen.getByRole("button", { name: "mediaLibrary.clickUp" }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith("mediaStage.couldNotAddAsset", {
				description: "Preset file is missing",
			}),
		);
	});
});
