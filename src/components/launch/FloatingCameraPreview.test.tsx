// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FloatingCameraPreview } from "./FloatingCameraPreview";
import styles from "./FloatingCameraPreview.module.css";

vi.mock("../../contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));
afterEach(cleanup);

it("displays incoming frames and offers three bounded preview sizes", async () => {
	let frame: ((jpeg: string) => void) | undefined;
	const resize = vi.fn().mockResolvedValue(undefined);
	const unsubscribe = vi.fn();
	window.electronAPI = {
		onCameraPreviewFrame: (callback: (jpeg: string) => void) => {
			frame = callback;
			return unsubscribe;
		},
		resizeCameraPreview: resize,
	} as unknown as Window["electronAPI"];
	const view = render(<FloatingCameraPreview />);
	act(() => frame?.("data:image/jpeg;base64,frame"));
	const image = screen.getByAltText("floatingCamera.title");
	expect(image.getAttribute("src")).toBe("data:image/jpeg;base64,frame");
	// Self-view starts mirrored, like the device settings preview.
	const mirror = screen.getByTestId("floating-camera-preview-mirror");
	expect(mirror.getAttribute("aria-label")).toBe("floatingCamera.mirror");
	expect(mirror.textContent).toContain("floatingCamera.mirror");
	expect(mirror.getAttribute("aria-pressed")).toBe("true");
	expect(image.className).toBe(styles.mirrored);
	fireEvent.click(mirror);
	expect(mirror.getAttribute("aria-pressed")).toBe("false");
	expect(image.className).toBe("");
	fireEvent.click(mirror);
	expect(mirror.getAttribute("aria-pressed")).toBe("true");
	expect(image.className).toBe(styles.mirrored);
	const larger = screen.getByRole("button", { name: "floatingCamera.larger" });
	const smaller = screen.getByRole("button", { name: "floatingCamera.smaller" });
	// The window opens at the 224px default: "larger" steps up to 320, then two steps
	// down reach 160.
	fireEvent.click(larger);
	await waitFor(() => expect((larger as HTMLButtonElement).disabled).toBe(true));
	expect(resize).toHaveBeenLastCalledWith(320);
	fireEvent.click(smaller);
	await waitFor(() => expect((larger as HTMLButtonElement).disabled).toBe(false));
	fireEvent.click(smaller);
	await waitFor(() => expect((smaller as HTMLButtonElement).disabled).toBe(true));
	expect(resize).toHaveBeenLastCalledWith(160);
	view.unmount();
	expect(unsubscribe).toHaveBeenCalledOnce();
});

it("renders a circular, transparent self-view with the video filling the circle", () => {
	const css = readFileSync(path.join(__dirname, "FloatingCameraPreview.module.css"), "utf8");
	expect(css).toMatch(/\.preview\s*\{[^}]*border-radius:\s*50%/s);
	expect(css).toMatch(/\.preview\s*\{[^}]*background:\s*transparent/s);
	expect(css).toMatch(/\.preview img\s*\{[^}]*object-fit:\s*cover/s);
	expect(css).toMatch(/\.preview img\.mirrored\s*\{[^}]*transform:\s*scaleX\(-1\)/s);
	expect(css).not.toMatch(/#10b981/i);
	expect(css).toMatch(
		/\.mirror\[aria-pressed="true"\]\s*\{[^}]*background:\s*var\(--noir-smoke\)[^}]*color:\s*var\(--noir-black\)/s,
	);
	expect(css).toMatch(/\.mirror:focus-visible[\s\S]*outline:\s*2px solid var\(--noir-brass\)/s);
});
