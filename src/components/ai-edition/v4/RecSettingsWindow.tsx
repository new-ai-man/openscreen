import { X } from "lucide-react";
import { useScopedT } from "@/contexts/I18nContext";
import styles from "./RecSettingsWindow.module.css";
import { RecStage } from "./RecStage";

/** The HUD's settings dialog: the same recording-settings stage the launch screen uses. */
export function RecSettingsWindow() {
	const t = useScopedT("launch");
	const close = () => window.close();
	const openStudio = () => {
		void window.electronAPI?.switchToEditor?.();
		close();
	};
	const startRecording = () => {
		void window.electronAPI?.startNewRecording?.();
		close();
	};

	return (
		<div className={styles.root}>
			<header className={styles.header}>
				<span className={styles.title}>{t("recordingSettingsTitle")}</span>
				<div className={styles.actions}>
					<button
						type="button"
						className={styles.close}
						aria-label={t("deviceSettings.close")}
						onClick={close}
					>
						<X size={16} aria-hidden />
					</button>
				</div>
			</header>
			<div className={styles.body}>
				<RecStage onStartRecording={startRecording} onOpenStudio={openStudio} onClose={close} />
			</div>
		</div>
	);
}
