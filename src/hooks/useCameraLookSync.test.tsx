// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { useCameraLookSync } from "./useCameraLookSync";

const setRecordingPrefs = vi.fn(async () => undefined);

function withDocument(legacyEditor: Record<string, unknown>) {
	const base = createEmptyDocument({ projectId: "project-1", title: "Demo" });
	return { ...base, legacyEditor };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	Object.defineProperty(window, "electronAPI", {
		configurable: true,
		value: { setRecordingPrefs },
	});
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	useProjectStore.getState().clear();
});

describe("useCameraLookSync", () => {
	it("pushes camera look edits to the recording defaults, but not on first open", async () => {
		const initial = withDocument({ webcamAvatar: { enabled: false } });
		useProjectStore.setState({
			projectId: initial.project.id,
			document: initial,
			status: "ready",
		});
		renderHook(() => useCameraLookSync());
		await act(async () => {
			vi.advanceTimersByTime(400);
		});
		expect(setRecordingPrefs).not.toHaveBeenCalled();

		act(() => {
			useProjectStore.setState({
				document: withDocument({
					webcamAvatar: { enabled: true, size: 1.3, packId: "/packs/amber.glb" },
				}),
			});
		});
		await act(async () => {
			vi.advanceTimersByTime(400);
		});
		expect(setRecordingPrefs).toHaveBeenCalledWith(
			expect.objectContaining({
				camAvatarEnabled: true,
				camAvatarSize: 1.3,
				camAvatarPackId: "/packs/amber.glb",
			}),
		);
	});
});
