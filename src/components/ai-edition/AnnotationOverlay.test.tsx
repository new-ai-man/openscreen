// @vitest-environment jsdom
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AxcutAnnotationRegion } from "@/lib/ai-edition/schema";
import { AnnotationOverlay } from "./AnnotationOverlay";

vi.mock("react-rnd", () => ({
	Rnd: (props: { lockAspectRatio?: boolean | number; children?: ReactNode }) => (
		<div data-testid="rnd" data-lock={String(props.lockAspectRatio)}>
			{props.children}
		</div>
	),
}));

const SPOTLIGHT = {
	id: "ann_s",
	startMs: 0,
	endMs: 1000,
	type: "spotlight",
	content: "",
	position: { x: 20, y: 10 },
	size: { width: 22, height: 22 * (16 / 9) },
	style: {},
	zIndex: 1,
	spotlightData: { shape: "circle", intensity: 0.55, feather: 0.15 },
} as unknown as AxcutAnnotationRegion;

function renderOverlay(annotation: AxcutAnnotationRegion = SPOTLIGHT) {
	return render(
		<AnnotationOverlay
			annotation={annotation}
			isSelected
			containerWidth={1600}
			containerHeight={900}
			box={{ x: 0, y: 0, width: 1600, height: 900 }}
			toFrame={null}
			onChange={() => {}}
			onClick={() => {}}
			zIndex={1}
			isSelectedBoost={false}
		/>,
	);
}

describe("AnnotationOverlay", () => {
	it("locks a circle to an on-screen square, not the frame aspect", () => {
		const { getByTestId } = renderOverlay();
		expect(getByTestId("rnd").getAttribute("data-lock")).toBe("1");
	});

	it("does not lock a rectangular spotlight", () => {
		const { getByTestId } = renderOverlay({
			...SPOTLIGHT,
			spotlightData: { ...SPOTLIGHT.spotlightData!, shape: "rectangle" },
		});
		expect(getByTestId("rnd").getAttribute("data-lock")).toBe("false");
	});
});
