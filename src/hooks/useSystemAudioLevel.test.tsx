// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSystemAudioLevel } from "./useSystemAudioLevel";

let listener: ((level: number) => void) | null = null;
const setSystemAudioMeter = vi.fn(async (_enabled: boolean) => ({ supported: true }));
const unsubscribe = vi.fn();

function Probe({ enabled }: { enabled: boolean }) {
	const level = useSystemAudioLevel(enabled);
	return <span data-testid="level">{level}</span>;
}

beforeEach(() => {
	listener = null;
	setSystemAudioMeter.mockClear();
	unsubscribe.mockClear();
	Object.defineProperty(window, "electronAPI", {
		configurable: true,
		value: {
			setSystemAudioMeter,
			onSystemAudioLevel: (callback: (level: number) => void) => {
				listener = callback;
				return unsubscribe;
			},
		},
	});
});

afterEach(() => {
	Reflect.deleteProperty(window, "electronAPI");
});

describe("useSystemAudioLevel", () => {
	it("turns the meter on, clamps incoming levels and turns it off again", () => {
		const { rerender } = render(<Probe enabled />);
		expect(setSystemAudioMeter).toHaveBeenCalledWith(true);
		expect(screen.getByTestId("level")).toHaveTextContent("0");

		act(() => listener?.(63.5));
		expect(screen.getByTestId("level")).toHaveTextContent("63.5");

		act(() => listener?.(180));
		expect(screen.getByTestId("level")).toHaveTextContent("100");

		act(() => listener?.(-10));
		expect(screen.getByTestId("level")).toHaveTextContent("0");

		rerender(<Probe enabled={false} />);
		expect(unsubscribe).toHaveBeenCalled();
		expect(setSystemAudioMeter).toHaveBeenLastCalledWith(false);
	});

	it("stays silent when the bridge lacks the meter methods", () => {
		Reflect.deleteProperty(window, "electronAPI");
		render(<Probe enabled />);
		expect(screen.getByTestId("level")).toHaveTextContent("0");
		expect(setSystemAudioMeter).not.toHaveBeenCalled();
	});
});
