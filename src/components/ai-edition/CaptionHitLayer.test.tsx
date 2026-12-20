// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
	type CaptionCue,
	type CaptionSettings,
	DEFAULT_CAPTION_SETTINGS,
} from "@/lib/ai-edition/captions";
import { CaptionHitLayer, type CaptionHitLayerProps } from "./CaptionHitLayer";

const CUES: CaptionCue[] = [
	{ id: "c1", startMs: 0, endMs: 1000, text: "Hello world" },
	{ id: "c2", startMs: 1000, endMs: 2000, text: "Next line" },
];

function layer(overrides: Partial<CaptionHitLayerProps> = {}) {
	const onSelectCue = vi.fn();
	const view = render(
		<CaptionHitLayer
			cues={CUES}
			settings={DEFAULT_CAPTION_SETTINGS}
			aspectValue={16 / 9}
			currentTimeSec={0.5}
			frameHeight={1080}
			selectedCueId="c1"
			onSelectCue={onSelectCue}
			{...overrides}
		/>,
	);
	return { view, onSelectCue };
}

describe("CaptionHitLayer", () => {
	it("renders only the cue at the playhead and selects it on click", () => {
		const { onSelectCue } = layer();
		const hit = screen.getByTestId("caption-hit-c1");
		expect(screen.queryByTestId("caption-hit-c2")).toBeNull();
		expect(hit).toHaveAttribute("aria-pressed", "true");
		expect(hit).toHaveTextContent("Hello world");
		expect(hit.style.pointerEvents).toBe("auto");
		expect(hit.style.background).toBe("transparent");
		expect(hit.style.color).toBe("transparent");
		expect(hit.style.fontSize).toBe("48px");
		fireEvent.click(hit);
		expect(onSelectCue).toHaveBeenCalledWith("c1");
	});

	it("places the hit target in the caption's safe column and bottom-anchored box", () => {
		layer();
		const hit = screen.getByTestId("caption-hit-c1");
		const box = hit.parentElement as HTMLElement;
		expect(box.style.left).toBe("16%");
		expect(box.style.width).toBe("68%");
		expect(box.style.justifyContent).toBe("flex-end");
	});

	it("follows the caption's anchor and font size", () => {
		const settings: CaptionSettings = {
			...DEFAULT_CAPTION_SETTINGS,
			fontSize: 60,
			anchorH: "left",
			anchorV: "top",
		};
		layer({ settings, frameHeight: 720 });
		const hit = screen.getByTestId("caption-hit-c1");
		const box = hit.parentElement as HTMLElement;
		expect(box.style.justifyContent).toBe("flex-start");
		expect(box.style.alignItems).toBe("flex-start");
		expect(hit.style.fontSize).toBe("40px");
	});

	it("styles an unselected caption as a plain pointer target", () => {
		layer({ selectedCueId: null });
		const hit = screen.getByTestId("caption-hit-c1");
		expect(hit).toHaveAttribute("aria-pressed", "false");
		expect(hit.style.outline).toBe("none");
		expect(hit.style.cursor).toBe("pointer");
	});

	it("renders nothing when no cue covers the playhead", () => {
		const { view } = layer({ currentTimeSec: 3 });
		expect(view.container.firstChild).toBeNull();
	});
});
