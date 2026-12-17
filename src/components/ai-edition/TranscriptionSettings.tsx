// The transcription section of AI settings: whether media is transcribed in the
// background as soon as it lands in a project, plus the local engine's state —
// `whisper-stt-server` presence, the GGML model, and the actions to point at a
// custom helper binary or download/verify the model.
//
// The first run downloads the Whisper model from huggingface.co, so this switch is
// also what keeps the app off the network for someone who never asks for a
// transcript (issue #1419). The preference is machine-wide (userPreferences), not
// per project; the transcription store owns it, so this reads and writes it there.

import { AlertCircle, AudioLines, Check, Cpu, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import { formatBytes } from "@/utils/formatBytes";
import type { SttRuntimeStatus } from "../../../electron/stt/transcriptionContract";
import editorStyles from "./NewEditorShell.module.css";
import styles from "./TranscriptionSettings.module.css";

type Busy = "prepare" | "choose" | "reset" | "model" | null;

function sttApi() {
	return typeof window === "undefined" ? undefined : window.electronAPI?.stt;
}

function backendLabel(backend: string | undefined): string {
	if (!backend) return "";
	if (backend.includes("metal")) return "Metal";
	if (backend.includes("vulkan")) return "Vulkan";
	if (backend.includes("cuda")) return "CUDA";
	return "CPU";
}

export function TranscriptionSettings() {
	const te = useScopedT("editor");
	const autoTranscribe = useTranscriptionStore((s) => s.autoTranscribe);
	const setAutoTranscribe = useTranscriptionStore((s) => s.setAutoTranscribe);
	const hasRuntimeApi = typeof sttApi()?.getRuntimeStatus === "function";
	const [runtime, setRuntime] = useState<SttRuntimeStatus | null>(null);
	const [busy, setBusy] = useState<Busy>(null);
	const [progress, setProgress] = useState<{ downloaded: number; total: number } | null>(null);

	const refresh = useCallback(async () => {
		const api = sttApi();
		if (!api?.getRuntimeStatus) return;
		try {
			setRuntime(await api.getRuntimeStatus());
		} catch (error) {
			console.warn("[transcription] could not read local engine status:", error);
		}
	}, []);

	useEffect(() => {
		if (!hasRuntimeApi) return;
		void refresh();
		const off = sttApi()?.onStatus?.((event) => {
			if (event.phase !== "model") return;
			if ((event.totalBytes ?? 0) > 0) {
				setProgress({ downloaded: event.downloadedBytes ?? 0, total: event.totalBytes ?? 0 });
			}
		});
		return () => off?.();
	}, [hasRuntimeApi, refresh]);

	const prepare = async () => {
		const api = sttApi();
		if (!api?.prepare || busy) return;
		setBusy("prepare");
		setProgress(null);
		try {
			setRuntime(await api.prepare());
		} catch (error) {
			console.warn("[transcription] prepare failed:", error);
			toast.error(te("mediaStage.transcriptionFailed"), {
				description: te("transcriptionSettings.prepareFailed"),
			});
			await refresh();
		} finally {
			setBusy(null);
			setProgress(null);
		}
	};

	const selectModel = async (modelId: string) => {
		const api = sttApi();
		if (!api?.setModel || busy) return;
		setBusy("model");
		setProgress(null);
		try {
			setRuntime(await api.setModel(modelId));
		} catch (error) {
			console.warn("[transcription] select model failed:", error);
			toast.error(te("mediaStage.transcriptionFailed"), {
				description: te("transcriptionSettings.prepareFailed"),
			});
			await refresh();
		} finally {
			setBusy(null);
		}
	};

	const chooseEngine = async () => {
		const api = sttApi();
		if (!api?.chooseBinary || busy) return;
		setBusy("choose");
		try {
			const result = await api.chooseBinary();
			setRuntime(result.status);
		} catch (error) {
			console.warn("[transcription] choose engine failed:", error);
			toast.error(te("transcriptionSettings.engineInvalid"));
			await refresh();
		} finally {
			setBusy(null);
		}
	};

	const resetEngine = async () => {
		const api = sttApi();
		if (!api?.clearBinary || busy) return;
		setBusy("reset");
		try {
			setRuntime(await api.clearBinary());
		} catch (error) {
			console.warn("[transcription] reset engine failed:", error);
			await refresh();
		} finally {
			setBusy(null);
		}
	};

	const engineReady = runtime?.engine.available ?? false;
	const modelsReady = runtime?.models.ready ?? false;
	const selectedModel = runtime?.whisperModels?.find((option) => option.selected) ?? null;
	const percent =
		progress && progress.total > 0
			? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
			: 0;

	return (
		<section data-testid="transcription-settings" className={styles.section}>
			<div className={styles.headRow}>
				<h3 className={styles.title}>{te("transcriptionSettings.auto")}</h3>
				<button
					type="button"
					aria-pressed={autoTranscribe}
					aria-label={te("transcriptionSettings.auto")}
					data-testid="auto-transcribe-toggle"
					className={`${editorStyles.toggle} ${autoTranscribe ? editorStyles.isOn : ""}`}
					onClick={() => setAutoTranscribe(!autoTranscribe)}
				/>
			</div>

			{hasRuntimeApi ? (
				<>
					<h4 className={styles.subTitle}>{te("transcriptionSettings.localEngine")}</h4>
					{runtime ? (
						<div className={styles.engineBlock} data-testid="stt-runtime-status">
							<div className={styles.row}>
								<div className={styles.info}>
									<Cpu size={15} className={styles.icon} aria-hidden="true" />
									<div className={styles.text}>
										<span className={styles.label}>{te("transcriptionSettings.engine")}</span>
										<span className={styles.meta}>
											{[backendLabel(runtime.engine.backend), runtime.engine.path ?? ""]
												.filter(Boolean)
												.join(" · ")}
										</span>
									</div>
								</div>
								<div className={styles.actions}>
									<span
										className={`${styles.badge} ${engineReady ? styles.badgeReady : styles.badgeMissing}`}
										data-testid="stt-engine-badge"
									>
										{engineReady ? (
											<Check size={11} aria-hidden="true" />
										) : (
											<AlertCircle size={11} aria-hidden="true" />
										)}
										{engineReady
											? te("transcriptionSettings.engineReady")
											: te("transcriptionSettings.engineMissing")}
									</span>
									{runtime.engine.customPath ? (
										<button
											type="button"
											className={styles.button}
											disabled={busy !== null}
											data-testid="stt-reset-engine"
											onClick={() => void resetEngine()}
										>
											{te("transcriptionSettings.resetEngine")}
										</button>
									) : null}
									<button
										type="button"
										className={styles.button}
										disabled={busy !== null}
										data-testid="stt-choose-engine"
										onClick={() => void chooseEngine()}
									>
										{te("transcriptionSettings.chooseEngine")}
									</button>
								</div>
							</div>
							{!runtime.engine.available ? (
								<p className={styles.hint}>{te("transcriptionSettings.engineMissingHint")}</p>
							) : null}

							<div className={styles.divider} aria-hidden="true" />

							<div className={styles.row}>
								<div className={styles.info}>
									<AudioLines size={15} className={styles.icon} aria-hidden="true" />
									<div className={styles.text}>
										<span className={styles.label}>{te("transcriptionSettings.model")}</span>
										<span className={styles.meta}>
											{selectedModel
												? `${selectedModel.label} · ${selectedModel.file}`
												: runtime.models.whisper.path.split(/[\\/]/).pop()}
											{" · "}
											{runtime.models.whisper.present
												? formatBytes(runtime.models.whisper.bytes)
												: `~${formatBytes(selectedModel?.approximateBytes)}`}
										</span>
									</div>
								</div>
								<div className={styles.actions}>
									<span
										className={`${styles.badge} ${modelsReady ? styles.badgeReady : styles.badgeMissing}`}
										data-testid="stt-model-badge"
									>
										{modelsReady ? (
											<Check size={11} aria-hidden="true" />
										) : (
											<AlertCircle size={11} aria-hidden="true" />
										)}
										{modelsReady
											? te("transcriptionSettings.modelReady")
											: te("transcriptionSettings.modelMissing")}
									</span>
									<button
										type="button"
										className={styles.button}
										disabled={busy !== null || !engineReady}
										data-testid="stt-prepare-model"
										onClick={() => void prepare()}
									>
										{busy === "prepare" ? (
											<Loader2 size={12} className="animate-spin" aria-hidden="true" />
										) : null}
										{busy === "prepare"
											? progress && progress.total > 0
												? te("transcriptionSettings.downloading", { percent })
												: te("transcriptionSettings.preparing")
											: modelsReady
												? te("transcriptionSettings.verifyModel")
												: te("transcriptionSettings.downloadModel")}
									</button>
								</div>
							</div>
							<div
								className={styles.modelChoices}
								role="radiogroup"
								aria-label={te("transcriptionSettings.model")}
							>
								{runtime.whisperModels?.map((option) => (
									<button
										key={option.id}
										type="button"
										role="radio"
										aria-checked={option.selected}
										className={`${styles.modelChoice}${option.selected ? ` ${styles.modelChoiceActive}` : ""}`}
										disabled={busy !== null}
										data-testid={`stt-model-option-${option.id}`}
										onClick={() => void selectModel(option.id)}
									>
										<span className={styles.modelChoiceText}>
											<span className={styles.modelChoiceLabel}>{option.label}</span>
											<span className={styles.modelChoiceNote}>
												{te(`transcriptionSettings.modelNotes.${option.noteKey}`)}
											</span>
										</span>
										<span className={styles.modelChoiceSize}>
											~{formatBytes(option.approximateBytes)}
										</span>
									</button>
								))}
							</div>
						</div>
					) : null}
				</>
			) : null}
		</section>
	);
}
