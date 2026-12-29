// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { studioToolsFixture } from "@/lib/ai-edition/studio-tools-fixture";

const mocks = vi.hoisted(() => ({
	addAudioAsset: vi.fn(async (path: string) => ({ id: `asset_${path}`, durationSec: 2 })),
	addAudioTrack: vi.fn(async () => "track_1"),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ai-edition/store/projectStore", () => ({
	useProjectStore: { getState: () => mocks },
}));

import { NarrationPanel } from "./NarrationPanel";

const { addAudioAsset, addAudioTrack } = mocks;

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

function renderPanel() {
	const t = ((key: string, vars?: Record<string, string | number>) => {
		const table: Record<string, string> = {
			"studioTools.narration.modeLabel": "Narration mode",
			"studioTools.narration.modeSingle": "One track",
			"studioTools.narration.modeCues": "Per transcript segment",
			"studioTools.narration.generate": "Generate narration",
			"studioTools.narration.generating": "Generating…",
			"studioTools.narration.generatingProgress": "Generating {{done}}/{{total}}…",
			"studioTools.narration.cuesAdded": "Added {{count}} narration clips to the timeline",
			"studioTools.narration.trackLabel": "AI narration",
			"studioTools.narration.cueLabel": "Segment {{index}}",
		};
		let text = table[key] ?? key;
		for (const [name, value] of Object.entries(vars ?? {})) {
			text = text.replace(`{{${name}}}`, String(value));
		}
		return text;
	}) as Parameters<typeof NarrationPanel>[0]["t"];
	render(
		<I18nProvider>
			<NarrationPanel document={studioToolsFixture()} t={t} />
		</I18nProvider>,
	);
}

describe("NarrationPanel", () => {
	it("lists system voices from the bridge", async () => {
		const listNarrationVoices = vi.fn(async () => ({
			success: true,
			voices: [
				{ name: "Samantha", locale: "en_US" },
				{ name: "Tingting", locale: "zh_CN" },
			],
		}));
		(window as unknown as { electronAPI: unknown }).electronAPI = { listNarrationVoices };
		renderPanel();
		await waitFor(() => expect(listNarrationVoices).toHaveBeenCalled());
		await waitFor(() => {
			const values = Array.from(
				document.querySelectorAll("#narration-voice-options option"),
				(option) => option.getAttribute("value"),
			);
			expect(values).toEqual(["Samantha", "Tingting"]);
		});
	});

	it("generates one clip per transcript segment at its spoken time", async () => {
		const generateNarration = vi.fn(async ({ text }: { text: string }) => ({
			success: true,
			path: `/tmp/${text.slice(0, 3)}.wav`,
		}));
		(window as unknown as { electronAPI: unknown }).electronAPI = { generateNarration };
		renderPanel();
		const cuesTab = screen.getByRole("button", { name: /Per transcript segment/i });
		fireEvent.click(cuesTab);
		expect(screen.getByLabelText("Segment 1")).toBeTruthy();
		expect(screen.getByLabelText("Segment 2")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: /Generate narration/i }));
		await waitFor(() => expect(addAudioTrack).toHaveBeenCalledTimes(2));
		expect(generateNarration).toHaveBeenCalledTimes(2);
		expect(generateNarration.mock.calls[0][0]).toMatchObject({
			text: expect.stringContaining("um,"),
		});
		expect(addAudioTrack).toHaveBeenNthCalledWith(1, expect.any(String), 0.4, {
			kind: "voiceover",
			spanSec: 2,
		});
		expect(addAudioTrack).toHaveBeenNthCalledWith(2, expect.any(String), 6, {
			kind: "voiceover",
			spanSec: 2,
		});
		expect(addAudioAsset).toHaveBeenCalledWith(expect.stringContaining(".wav"), "AI narration 1");
	});
});
