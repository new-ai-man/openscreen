// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTheme } from "./useTheme";

describe("useTheme", () => {
	let systemDark = false;
	const listeners = new Set<() => void>();
	const mediaQueryList = {
		get matches() {
			return systemDark;
		},
		media: "(prefers-color-scheme: dark)",
		onchange: null,
		addEventListener: (_event: string, listener: () => void) => {
			listeners.add(listener);
		},
		removeEventListener: (_event: string, listener: () => void) => {
			listeners.delete(listener);
		},
		addListener: vi.fn(),
		removeListener: vi.fn(),
		dispatchEvent: vi.fn(),
	};

	const setSystemDark = (dark: boolean) => {
		systemDark = dark;
		for (const listener of [...listeners]) listener();
	};

	beforeEach(() => {
		localStorage.clear();
		systemDark = false;
		listeners.clear();
		Object.defineProperty(window, "matchMedia", {
			writable: true,
			configurable: true,
			value: vi.fn(() => mediaQueryList),
		});
	});

	afterEach(() => {
		localStorage.clear();
		document.documentElement.removeAttribute("data-theme");
		document.documentElement.classList.remove("dark");
	});

	it("follows the operating system appearance while in system mode", () => {
		localStorage.setItem("openscreen-theme", "system");
		const { result } = renderHook(() => useTheme());
		expect(result.current.theme).toBe("light");
		expect(document.documentElement.getAttribute("data-theme")).toBeNull();

		act(() => setSystemDark(true));
		expect(result.current.theme).toBe("dark");
		expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
		expect(document.documentElement.classList.contains("dark")).toBe(true);

		act(() => setSystemDark(false));
		expect(result.current.theme).toBe("light");
		expect(document.documentElement.getAttribute("data-theme")).toBeNull();
		expect(document.documentElement.classList.contains("dark")).toBe(false);
	});

	it("uses the OS theme immediately when switching to system mode", () => {
		systemDark = true;
		const { result } = renderHook(() => useTheme());
		act(() => result.current.setTheme("system"));
		expect(result.current.preference).toBe("system");
		expect(result.current.theme).toBe("dark");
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
