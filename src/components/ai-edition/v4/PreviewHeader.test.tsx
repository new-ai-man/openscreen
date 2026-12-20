// @vitest-environment jsdom
// The preview header: ratio, fill and camera shortcuts stay on the strip above the canvas.

import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/contexts/I18nContext";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { PreviewHeader } from "./PreviewHeader";

function project(options: { camera?: boolean; aspectRatio?: string } = {}): AxcutDocument {
	const base = createEmptyDocument({ title: "T", projectId: "p1" });
	return {
		...base,
		assets: [
			{
				kind: "video",
				id: "a1",
				label: "a1",
				originalPath: "/a1.mp4",
				cameraTrack: options.camera
					? { sourcePath: "/cam.mp4", startMs: 0, offsetMs: 0, visible: true }
					: null,
				video: { codec: "h264", width: 1920, height: 1080, fps: 30 },
			},
		],
		timeline: {
			...base.timeline,
			clips: [
				{
					id: "c1",
					assetId: "a1",
					sourceStartSec: 0,
					sourceEndSec: 5,
					timelineStartSec: 0,
					timelineEndSec: 5,
					wordRefs: [],
					origin: "user",
					reason: "",
				},
			],
		},
		legacyEditor: { aspectRatio: options.aspectRatio ?? "16:9" },
	} as unknown as AxcutDocument;
}

function mount(doc: AxcutDocument | null, onOpenComposition = vi.fn()) {
	useProjectStore.setState({ document: doc });
	render(
		<I18nProvider>
			<TooltipProvider>
				<PreviewHeader
					dockGrip={<button type="button" aria-label="dock preview" />}
					onOpenComposition={onOpenComposition}
				/>
			</TooltipProvider>
		</I18nProvider>,
	);
	return onOpenComposition;
}

beforeEach(() => {
	localStorage.clear();
	useProjectStore.setState({ document: null });
});
afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe("PreviewHeader", () => {
	it("renders the drag grip inside the header and opens more settings", () => {
		const onOpenComposition = mount(project());
		expect(screen.getByRole("button", { name: "dock preview" }).closest("header")).not.toBeNull();
		const ratio = screen.getByRole("button", { name: "Ratio: 16:9" });
		const camera = screen.getByRole("switch", { name: "Camera" });
		const more = screen.getByRole("button", { name: "More settings" });
		expect(ratio.compareDocumentPosition(camera) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(camera.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		fireEvent.click(more);
		expect(onOpenComposition).toHaveBeenCalledTimes(1);
	});

	it("changes the aspect ratio from the popover and closes it", async () => {
		mount(project());
		fireEvent.click(screen.getByRole("button", { name: "Ratio: 16:9" }));
		const group = screen.getByRole("group", { name: "Ratio" });
		fireEvent.click(within(group).getByRole("button", { name: "9:16" }));
		await waitFor(() =>
			expect(
				(useProjectStore.getState().document?.legacyEditor as Record<string, unknown>).aspectRatio,
			).toBe("9:16"),
		);
		expect(screen.queryByRole("group", { name: "Ratio" })).not.toBeInTheDocument();
	});

	it("toggles the camera switch without dropping the saved camera track", async () => {
		mount(project({ camera: true }));
		const camera = screen.getByRole("switch", { name: "Camera" });
		expect(camera).toHaveAttribute("aria-checked", "true");
		fireEvent.click(camera);
		await waitFor(() => expect(camera).toHaveAttribute("aria-checked", "false"));
		const track = useProjectStore.getState().document?.assets[0]?.cameraTrack;
		expect(track).toMatchObject({ sourcePath: "/cam.mp4", visible: false });
	});

	it("disables the camera switch when the project has no camera", () => {
		mount(project());
		const camera = screen.getByRole("switch", { name: "Camera" });
		expect(camera).toHaveAttribute("aria-disabled", "true");
		expect(camera).toHaveAttribute("aria-checked", "false");
	});
});
