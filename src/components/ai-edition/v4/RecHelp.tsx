import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useScopedT } from "@/contexts/I18nContext";
import styles from "./EditorShellV4.module.css";

/** Clickable info icon explaining what a setting does, when to use it, and its effect. */
export function RecHelp({
	title,
	helpKey,
	testId,
}: {
	title: string;
	helpKey: string;
	testId?: string;
}) {
	const t = useScopedT("editor");
	return (
		<Popover>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={styles.recHelpBtn}
					data-testid={testId ?? `rec-help-${helpKey}`}
					aria-label={`${title} · ${t("rec.help.button")}`}
				>
					<Info size={13} />
				</button>
			</PopoverTrigger>
			<PopoverContent className={styles.recHelpContent} side="top" align="start" sideOffset={6}>
				<div className={styles.recHelpTitle}>{title}</div>
				<div className={styles.recHelpSection}>
					<div className={styles.recHelpLabel}>{t("rec.help.what")}</div>
					<div className={styles.recHelpText}>{t(`rec.help.${helpKey}.what`)}</div>
				</div>
				<div className={styles.recHelpSection}>
					<div className={styles.recHelpLabel}>{t("rec.help.when")}</div>
					<div className={styles.recHelpText}>{t(`rec.help.${helpKey}.when`)}</div>
				</div>
				<div className={styles.recHelpSection}>
					<div className={styles.recHelpLabel}>{t("rec.help.effect")}</div>
					<div className={styles.recHelpText}>{t(`rec.help.${helpKey}.effect`)}</div>
				</div>
			</PopoverContent>
		</Popover>
	);
}
