import { useEffect, useMemo, useRef } from "react";
import { getEditorSettings } from "@/lib/ai-edition/store/editorSettings";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import {
	cameraLookFromEditorSnapshot,
	cameraLookSignature,
	recordingCameraLookPatch,
} from "@/lib/cameraLook";

/**
 * Keeps the open project's camera appearance and the recorder's camera presets on the
 * same look: editing the camera in the editor (layout pane, style presets, agent tools)
 * becomes the next recording's default. Opening a project only records a baseline —
 * viewing an old project never overwrites the recorder's presets.
 */
export function useCameraLookSync(): void {
	const document = useProjectStore((s) => s.document);
	const projectId = document?.project.id ?? null;
	const look = useMemo(
		() => (document ? cameraLookFromEditorSnapshot(getEditorSettings(document)) : null),
		[document],
	);
	const signature = look ? cameraLookSignature(look) : "";
	const baked =
		(document as { legacyEditor?: { cameraFxBaked?: unknown } | null } | null)?.legacyEditor
			?.cameraFxBaked === true;
	const baseline = useRef<{ projectId: string | null; signature: string }>({
		projectId: null,
		signature: "",
	});

	useEffect(() => {
		if (!projectId || !look) {
			baseline.current = { projectId: null, signature: "" };
			return;
		}
		if (baked) {
			// Fresh take: camera beauty/background/avatar are already baked into the file.
			// Never write those disabled project defaults back over the recorder's presets.
			baseline.current = { projectId, signature };
			return;
		}
		if (baseline.current.projectId !== projectId) {
			baseline.current = { projectId, signature };
			return;
		}
		if (baseline.current.signature === signature) return;
		baseline.current = { projectId, signature };
		const timer = setTimeout(() => {
			const pending = window.electronAPI?.setRecordingPrefs?.(recordingCameraLookPatch(look));
			void pending?.catch((error: unknown) =>
				console.warn("[camera-look] could not sync the recording defaults:", error),
			);
		}, 250);
		return () => clearTimeout(timer);
	}, [projectId, signature, look, baked]);
}
