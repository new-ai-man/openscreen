import { Loader2, MonitorSmartphone } from "lucide-react";
import { useScopedT } from "@/contexts/I18nContext";
import styles from "./SourcePickerModal.module.css";

/**
 * The app's own screen/window picker. Shared by Record mode's settings stage and
 * the standalone source-selector window the HUD opens, so both show the same
 * cards, titles-above-thumbnails and three-column grid instead of Apple's picker.
 */
export function SourcePickerModal({
	loading,
	screenSources,
	windowSources,
	selectedId,
	onSelect,
	onClose,
}: {
	loading: boolean;
	screenSources: ProcessedDesktopSource[];
	windowSources: ProcessedDesktopSource[];
	selectedId: string | null;
	onSelect: (source: ProcessedDesktopSource) => void;
	onClose: () => void;
}) {
	const t = useScopedT("editor");
	// With no explicit choice yet, the whole main display is the default; highlight it
	// so the picker shows what Record would use without asking a screen-or-window question.
	const activeId = selectedId ?? screenSources[0]?.id ?? windowSources[0]?.id ?? null;
	const renderCard = (source: ProcessedDesktopSource) => (
		<button
			key={source.id}
			type="button"
			className={`${styles.sourceCard}${source.id === activeId ? ` ${styles.active}` : ""}`}
			onClick={() => onSelect(source)}
		>
			<span className={styles.sourceCardName}>{source.name}</span>
			<div className={styles.sourceCardThumb}>
				{source.thumbnail ? <img src={source.thumbnail} alt="" /> : <MonitorSmartphone size={22} />}
			</div>
		</button>
	);
	return (
		<div className={styles.sourceModalOverlay} onClick={onClose}>
			<div
				className={styles.sourceModalCard}
				role="dialog"
				aria-label={t("rec.source")}
				onClick={(event) => event.stopPropagation()}
			>
				<div className={styles.sourceModalBody}>
					{loading ? (
						<div className={styles.sourceModalEmpty}>
							<Loader2 size={20} className="animate-spin" />
							{t("rec.sourceModal.loadingSources")}
						</div>
					) : (
						<>
							<div className={styles.sourceModalSectionLabel}>
								{t("rec.sourceModal.screens", { count: screenSources.length })}
							</div>
							{screenSources.length === 0 ? (
								<div className={styles.sourceModalEmpty}>{t("rec.sourceModal.noScreensFound")}</div>
							) : (
								<div className={styles.sourceGrid}>{screenSources.map(renderCard)}</div>
							)}
							<div className={styles.sourceModalSectionLabel}>
								{t("rec.sourceModal.windows", { count: windowSources.length })}
							</div>
							{windowSources.length === 0 ? (
								<div className={styles.sourceModalEmpty}>{t("rec.sourceModal.noWindowsFound")}</div>
							) : (
								<div className={styles.sourceGrid}>{windowSources.map(renderCard)}</div>
							)}
						</>
					)}
				</div>
				<div className={styles.sourceModalFooter}>
					<button type="button" className={styles.sourceModalCancelBtn} onClick={onClose}>
						{t("rec.sourceModal.cancel")}
					</button>
				</div>
			</div>
		</div>
	);
}
