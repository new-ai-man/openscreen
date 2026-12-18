// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { studioToolsFixture } from "../../lib/ai-edition/studio-tools-fixture";
import { StudioToolsDialog, type StudioToolsTab } from "./StudioToolsDialog";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

function renderDialog(props: Partial<Parameters<typeof StudioToolsDialog>[0]> = {}) {
	const onWrite = props.onWrite ?? vi.fn(async () => true);
	const onSeek = props.onSeek ?? vi.fn();
	render(
		<I18nProvider>
			<StudioToolsDialog
				open
				onClose={vi.fn()}
				document={studioToolsFixture()}
				onWrite={onWrite}
				onSeek={onSeek}
				{...props}
			/>
		</I18nProvider>,
	);
	return { onWrite, onSeek };
}

describe("StudioToolsDialog", () => {
	it("shows four tabs and a no-document message when nothing is open", () => {
		render(
			<I18nProvider>
				<StudioToolsDialog open onClose={vi.fn()} document={null} onWrite={vi.fn()} />
			</I18nProvider>,
		);
		expect(screen.getAllByRole("tab")).toHaveLength(5);
		expect(screen.getByText(/Open a project to use these tools/i)).toBeTruthy();
	});

	it("opens on the requested tab and switches with the tab buttons", () => {
		renderDialog({ initialTab: "chapters" as StudioToolsTab });
		const chaptersTab = screen.getByRole("tab", { name: /Chapters/i });
		expect(chaptersTab.getAttribute("aria-selected")).toBe("true");
		fireEvent.click(screen.getByRole("tab", { name: /Clean captions/i }));
		expect(screen.getByRole("tab", { name: /Clean captions/i }).getAttribute("aria-selected")).toBe(
			"true",
		);
	});

	it("applies the edit plan cuts to the open document", async () => {
		const { onWrite } = renderDialog({ initialTab: "editPlan" });
		const apply = await screen.findByRole("button", { name: /Apply \d+ cuts/i });
		fireEvent.click(apply);
		await waitFor(() => expect(onWrite).toHaveBeenCalledTimes(1));
		const mutate = (onWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
			doc: ReturnType<typeof studioToolsFixture>,
		) => ReturnType<typeof studioToolsFixture>;
		const next = mutate(studioToolsFixture());
		expect(next.timeline.trimRanges.length).toBeGreaterThan(0);
	});

	it("cleans up captions and writes the edited transcript back", async () => {
		const { onWrite } = renderDialog({ initialTab: "cleanup" });
		const apply = await screen.findByRole("button", { name: /Apply cleanup/i });
		await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
		fireEvent.click(apply);
		await waitFor(() => expect(onWrite).toHaveBeenCalledTimes(1));
		const mutate = (onWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
			doc: ReturnType<typeof studioToolsFixture>,
		) => ReturnType<typeof studioToolsFixture>;
		const next = mutate(studioToolsFixture());
		expect(next.transcripts[0].words.some((word) => word.text === "wellknown")).toBe(true);
	});

	it("parses and imports an SRT file as the asset transcript", async () => {
		const { onWrite } = renderDialog({ initialTab: "subtitles" });
		const srt = "1\n00:00:01,000 --> 00:00:02,500\nHello world\n";
		const file = new File([srt], "captions.srt", { type: "text/plain" });
		Object.defineProperty(file, "text", { value: async () => srt });
		fireEvent.change(screen.getByLabelText(/Choose subtitle file/i), {
			target: { files: [file] },
		});
		await waitFor(() => expect(screen.getByText("Hello world")).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /Import subtitles/i }));
		await waitFor(() => expect(onWrite).toHaveBeenCalledTimes(1));
		const mutate = (onWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
			doc: ReturnType<typeof studioToolsFixture>,
		) => ReturnType<typeof studioToolsFixture>;
		const next = mutate(studioToolsFixture());
		expect(next.transcripts[0].segments).toEqual([
			expect.objectContaining({ text: "Hello world", startSec: 1, endSec: 2.5 }),
		]);
	});

	it("adds and saves a chapter through the chapters tab", async () => {
		const { onWrite } = renderDialog({ initialTab: "chapters" });
		fireEvent.click(screen.getByRole("button", { name: /Add chapter/i }));
		const title = screen.getByPlaceholderText(/Chapter title/i);
		fireEvent.change(title, { target: { value: "Intro" } });
		fireEvent.click(screen.getByRole("button", { name: /Save chapters/i }));
		await waitFor(() => expect(onWrite).toHaveBeenCalledTimes(1));
		const mutate = (onWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as (
			doc: ReturnType<typeof studioToolsFixture>,
		) => ReturnType<typeof studioToolsFixture>;
		const next = mutate(studioToolsFixture());
		expect(next.chapters).toEqual([expect.objectContaining({ title: "Intro", startSec: 0 })]);
	});
});
