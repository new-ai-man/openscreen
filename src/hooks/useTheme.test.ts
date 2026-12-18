// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { themeForHour, useTheme } from "./useTheme";

describe("themeForHour", () => {
	it("is light during the day and dark at night", () => {
		expect(themeForHour(6)).toBe("light");
		expect(themeForHour(12)).toBe("light");
		expect(themeForHour(17)).toBe("light");
		expect(themeForHour(18)).toBe("dark");
		expect(themeForHour(23)).toBe("dark");
		expect(themeForHour(5)).toBe("dark");
	});
});

describe("useTheme", () => {
	beforeEach(() => {
		localStorage.clear();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		localStorage.clear();
		document.documentElement.removeAttribute("data-theme");
		document.documentElement.classList.remove("dark");
	});

	it("follows the clock while in system mode", () => {
		vi.setSystemTime(new Date(2026, 0, 1, 10, 0, 0));
		localStorage.setItem("openscreen-theme", "system");
		const { result } = renderHook(() => useTheme());
		expect(result.current.theme).toBe("light");
		expect(document.documentElement.getAttribute("data-theme")).toBeNull();

		act(() => vi.setSystemTime(new Date(2026, 0, 1, 20, 0, 0)));
		act(() => vi.advanceTimersByTime(60_000));
		expect(result.current.theme).toBe("dark");
		expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
		expect(document.documentElement.classList.contains("dark")).toBe(true);
	});

	it("cycles light → dark → system and persists the preference", () => {
		const { result } = renderHook(() => useTheme());
		expect(result.current.preference).toBe("light");
		act(() => result.current.toggle());
		expect(result.current.preference).toBe("dark");
		act(() => result.current.toggle());
		expect(result.current.preference).toBe("system");
		act(() => result.current.toggle());
		expect(result.current.preference).toBe("light");
		expect(localStorage.getItem("openscreen-theme")).toBe("light");
	});
});
