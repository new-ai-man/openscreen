// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import { loadUserPreferences, saveUserPreferences } from "@/lib/userPreferences";
import type { SttRuntimeStatus } from "../../../electron/stt/transcriptionContract";
import { TranscriptionSettings } from "./TranscriptionSettings";

const READY_STATUS: SttRuntimeStatus = {
	engine: {
		available: true,
		path: "/app/electron/native/bin/darwin-arm64/whisper-stt-server",
		backend: "whispercpp-metal",
		customPath: false,
		running: false,
		lastError: null,
	},
	models: {
		dir: "/userData/stt-models",
		ready: true,
		whisper: {
			path: "/userData/stt-models/whisper-ggml/ggml-small-q8_0.bin",
			present: true,
			bytes: 264464607,
		},
		vad: {
			path: "/userData/stt-models/whisper-ggml/ggml-silero-v6.2.0.bin",
			present: true,
			bytes: 885098,
		},
	},
	whisperModels: [
		{
			id: "small-q8_0",
			label: "Whisper Small (q8_0)",
			file: "ggml-small-q8_0.bin",
			approximateBytes: 264_000_000,
			noteKey: "balanced",
			selected: true,
		},
		{
			id: "large-v3-turbo-q5_0",
			label: "Whisper Large-v3 Turbo (q5_0)",
			file: "ggml-large-v3-turbo-q5_0.bin",
			approximateBytes: 574_041_195,
			noteKey: "chineseBest",
			selected: false,
		},
	],
};

const MISSING_ENGINE_STATUS: SttRuntimeStatus = {
	...READY_STATUS,
	engine: { ...READY_STATUS.engine, available: false, path: null },
};

function setSttApi(api: Record<string, unknown>) {
	(window as unknown as { electronAPI?: unknown }).electronAPI = { stt: api };
}

function renderSection() {
	return render(
		<I18nProvider>
			<TranscriptionSettings />
		</I18nProvider>,
	);
}

describe("TranscriptionSettings", () => {
	afterEach(() => {
		cleanup();
		useTranscriptionStore.setState({ autoTranscribe: true });
		localStorage.clear();
		(window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
	});

	it("shows the local engine and model status from the runtime API", async () => {
		const getRuntimeStatus = vi.fn(async () => READY_STATUS);
		setSttApi({ getRuntimeStatus });
		renderSection();
		expect(await screen.findByTestId("stt-runtime-status")).toBeInTheDocument();
		expect(getRuntimeStatus).toHaveBeenCalled();
		expect(screen.getByTestId("stt-engine-badge")).toBeInTheDocument();
		expect(screen.getByTestId("stt-model-badge")).toBeInTheDocument();
		expect(screen.queryByTestId("stt-reset-engine")).not.toBeInTheDocument();
	});

	it("lets a missing helper be pointed at a chosen file, and reset back to the default", async () => {
		const getRuntimeStatus = vi.fn(async () => MISSING_ENGINE_STATUS);
		const chooseBinary = vi.fn(async () => ({
			canceled: false,
			status: {
				...MISSING_ENGINE_STATUS,
				engine: {
					...MISSING_ENGINE_STATUS.engine,
					available: true,
					path: "/custom/whisper-stt-server",
					customPath: true,
				},
			},
		}));
		const clearBinary = vi.fn(async () => MISSING_ENGINE_STATUS);
		setSttApi({ getRuntimeStatus, chooseBinary, clearBinary });
		renderSection();
		const choose = await screen.findByTestId("stt-choose-engine");
		fireEvent.click(choose);
		await waitFor(() => expect(chooseBinary).toHaveBeenCalledTimes(1));
		// A custom path is now in use, so the reset-to-default button appears.
		const reset = await screen.findByTestId("stt-reset-engine");
		fireEvent.click(reset);
		await waitFor(() => expect(clearBinary).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.queryByTestId("stt-reset-engine")).not.toBeInTheDocument());
	});

	it("prepares the model through the runtime API", async () => {
		const getRuntimeStatus = vi.fn(async () => READY_STATUS);
		const prepare = vi.fn(async () => READY_STATUS);
		setSttApi({ getRuntimeStatus, prepare });
		renderSection();
		fireEvent.click(await screen.findByTestId("stt-prepare-model"));
		await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
	});

	it("shows the installed model's name and lets another preset be selected", async () => {
		const getRuntimeStatus = vi.fn(async () => READY_STATUS);
		const setModel = vi.fn(async (modelId: string) => ({
			...READY_STATUS,
			whisperModels: READY_STATUS.whisperModels.map((model) => ({
				...model,
				selected: model.id === modelId,
			})),
		}));
		setSttApi({ getRuntimeStatus, setModel });
		renderSection();
		expect(await screen.findByTestId("stt-runtime-status")).toHaveTextContent(
			"Whisper Small (q8_0)",
		);
		expect(screen.getByTestId("stt-model-option-small-q8_0")).toHaveAttribute(
			"aria-checked",
			"true",
		);
		fireEvent.click(screen.getByTestId("stt-model-option-large-v3-turbo-q5_0"));
		await waitFor(() => expect(setModel).toHaveBeenCalledWith("large-v3-turbo-q5_0"));
		await waitFor(() =>
			expect(screen.getByTestId("stt-model-option-large-v3-turbo-q5_0")).toHaveAttribute(
				"aria-checked",
				"true",
			),
		);
	});

	it("shows automatic transcription on by default", () => {
		renderSection();
		expect(screen.getByTestId("auto-transcribe-toggle")).toHaveAttribute("aria-pressed", "true");
	});

	it("reflects the store's value", () => {
		useTranscriptionStore.setState({ autoTranscribe: false });
		renderSection();
		expect(screen.getByTestId("auto-transcribe-toggle")).toHaveAttribute("aria-pressed", "false");
	});

	it("turns it off and saves the choice", () => {
		renderSection();
		fireEvent.click(screen.getByTestId("auto-transcribe-toggle"));
		expect(screen.getByTestId("auto-transcribe-toggle")).toHaveAttribute("aria-pressed", "false");
		expect(useTranscriptionStore.getState().autoTranscribe).toBe(false);
		expect(loadUserPreferences().autoTranscribe).toBe(false);
	});

	it("turns it back on and saves the choice", () => {
		// Saved as off too, so the check below cannot pass on the default alone.
		saveUserPreferences({ autoTranscribe: false });
		useTranscriptionStore.setState({ autoTranscribe: false });
		renderSection();
		fireEvent.click(screen.getByTestId("auto-transcribe-toggle"));
		expect(screen.getByTestId("auto-transcribe-toggle")).toHaveAttribute("aria-pressed", "true");
		expect(useTranscriptionStore.getState().autoTranscribe).toBe(true);
		expect(loadUserPreferences().autoTranscribe).toBe(true);
	});
});
