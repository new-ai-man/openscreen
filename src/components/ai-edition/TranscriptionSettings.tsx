// The transcription section of AI settings: whether media is transcribed in the
// background as soon as it lands in a project. The first run downloads the
// Whisper model from huggingface.co, so this switch is also what keeps the app
// off the network for someone who never asks for a transcript (issue #1419).
// The preference is machine-wide (userPreferences), not per project; the
// transcription store owns it, so this reads and writes it there.

import { useScopedT } from "@/contexts/I18nContext";
import { useTranscriptionStore } from "@/lib/ai-edition/store/transcriptionStore";
import styles from "./NewEditorShell.module.css";

export function TranscriptionSettings() {
	const te = useScopedT("editor");
	const autoTranscribe = useTranscriptionStore((s) => s.autoTranscribe);
	const setAutoTranscribe = useTranscriptionStore((s) => s.setAutoTranscribe);

	return (
		<section
			data-testid="transcription-settings"
			style={{
				marginTop: 20,
				paddingTop: 16,
				borderTop: "1px solid var(--border-soft)",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: 16,
				}}
			>
				<h3 style={{ margin: 0, font: "600 14px var(--font-display)", color: "var(--fg)" }}>
					{te("transcriptionSettings.auto")}
				</h3>
				<button
					type="button"
					aria-pressed={autoTranscribe}
					aria-label={te("transcriptionSettings.auto")}
					data-testid="auto-transcribe-toggle"
					className={`${styles.toggle} ${autoTranscribe ? styles.isOn : ""}`}
					onClick={() => setAutoTranscribe(!autoTranscribe)}
				/>
			</div>
		</section>
	);
}
