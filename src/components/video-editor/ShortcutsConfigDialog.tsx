import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Keyboard, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import {
	DEFAULT_SHORTCUTS,
	FIXED_SHORTCUTS,
	findConflict,
	formatBinding,
	formatFixedShortcut,
	SHORTCUT_ACTIONS,
	type ShortcutAction,
	type ShortcutBinding,
	type ShortcutConflict,
	type ShortcutsConfig,
} from "@/lib/shortcuts";
import styles from "./ShortcutsConfigDialog.module.css";

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

export function ShortcutsConfigDialog() {
	const {
		shortcuts,
		isMac,
		isConfigOpen,
		openConfig,
		closeConfig,
		setShortcuts,
		persistShortcuts,
		openAppAvailable,
	} = useShortcuts();
	void openConfig;
	const t = useScopedT("shortcuts");
	const tc = useScopedT("common");

	const [draft, setDraft] = useState<ShortcutsConfig>(shortcuts);
	const [captureFor, setCaptureFor] = useState<ShortcutAction | null>(null);
	const [conflict, setConflict] = useState<{
		forAction: ShortcutAction;
		pending: ShortcutBinding;
		conflictWith: ShortcutConflict;
	} | null>(null);

	useEffect(() => {
		if (isConfigOpen) {
			setDraft(shortcuts);
			setCaptureFor(null);
			setConflict(null);
		}
	}, [isConfigOpen, shortcuts]);

	useEffect(() => {
		if (!captureFor) return;

		const handleCapture = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();

			if (e.key === "Escape") {
				setCaptureFor(null);
				return;
			}

			if (MODIFIER_KEYS.has(e.key)) return;

			const binding: ShortcutBinding = {
				key: e.key.toLowerCase(),
				...(e.ctrlKey || e.metaKey ? { ctrl: true } : {}),
				...(e.shiftKey ? { shift: true } : {}),
				...(e.altKey ? { alt: true } : {}),
			};

			const found = findConflict(binding, captureFor, draft);
			setCaptureFor(null);

			if (found?.type === "fixed") {
				toast.error(t("reservedShortcut", { label: found.label }));
				return;
			}

			if (found?.type === "configurable") {
				setConflict({ forAction: captureFor, pending: binding, conflictWith: found });
				return;
			}

			setDraft((prev: ShortcutsConfig) => ({ ...prev, [captureFor]: binding }));
		};

		window.addEventListener("keydown", handleCapture, { capture: true });
		return () => window.removeEventListener("keydown", handleCapture, { capture: true });
	}, [captureFor, draft, t]);

	const handleSwap = useCallback(() => {
		if (!conflict || conflict.conflictWith.type !== "configurable") return;
		const { forAction, pending, conflictWith } = conflict;
		setDraft((prev: ShortcutsConfig) => ({
			...prev,
			[forAction]: pending,
			[conflictWith.action]: prev[forAction],
		}));
		setConflict(null);
	}, [conflict]);

	const handleCancelConflict = useCallback(() => setConflict(null), []);

	const handleSave = useCallback(async () => {
		const success = await persistShortcuts(draft);
		if (success) {
			setShortcuts(draft);
			toast.success(t("savedToast"));
			closeConfig();
		} else {
			toast.error(t("registrationFailed"));
		}
	}, [draft, setShortcuts, persistShortcuts, closeConfig, t]);

	const handleReset = useCallback(() => {
		setDraft({ ...DEFAULT_SHORTCUTS });
		toast.info(t("resetToast"));
	}, [t]);

	const handleClose = useCallback(() => {
		setCaptureFor(null);
		setConflict(null);
		closeConfig();
	}, [closeConfig]);

	return (
		<DialogPrimitive.Root
			open={isConfigOpen}
			onOpenChange={(open: boolean) => {
				if (!open) handleClose();
			}}
		>
			<DialogPrimitive.Portal>
				<DialogPrimitive.Overlay className={styles.overlay} />
				<DialogPrimitive.Content
					className={styles.dialog}
					aria-modal="true"
					data-testid="shortcuts-dialog"
				>
					<header className={styles.header}>
						<div className={styles.titleRow}>
							<span className={styles.titleIcon} aria-hidden="true">
								<Keyboard size={15} />
							</span>
							<DialogPrimitive.Title className={styles.title}>{t("title")}</DialogPrimitive.Title>
						</div>
						<DialogPrimitive.Close className={styles.close} aria-label={tc("actions.close")}>
							<X size={16} aria-hidden="true" />
						</DialogPrimitive.Close>
					</header>

					<div className={styles.body}>
						<div className={styles.sectionLabel}>{t("configurable")}</div>
						<div className={styles.list}>
							{SHORTCUT_ACTIONS.filter((action) => action !== "openApp" || openAppAvailable).map(
								(action) => {
									const isCapturing = captureFor === action;
									const hasConflict = conflict?.forAction === action;
									return (
										<div key={action} className={styles.rowBlock}>
											<div className={styles.row}>
												<span className={styles.rowLabel}>{t(`actions.${action}`)}</span>
												<button
													type="button"
													onClick={() => {
														setConflict(null);
														setCaptureFor(isCapturing ? null : action);
													}}
													title={isCapturing ? t("pressEscToCancel") : t("clickToChange")}
													className={`${styles.keyBtn}${isCapturing ? ` ${styles.keyBtnCapturing}` : ""}${
														hasConflict ? ` ${styles.keyBtnConflict}` : ""
													}`}
												>
													{isCapturing ? t("pressKey") : formatBinding(draft[action], isMac)}
												</button>
											</div>
											{hasConflict && conflict?.conflictWith.type === "configurable" ? (
												<div className={styles.conflict}>
													<span className={styles.conflictText}>
														⚠{" "}
														{t("alreadyUsedBy", {
															action: t(`actions.${conflict.conflictWith.action}`),
														})}
													</span>
													<div className={styles.conflictActions}>
														<button
															type="button"
															onClick={handleSwap}
															className={styles.conflictAction}
														>
															{t("swap")}
														</button>
														<button
															type="button"
															onClick={handleCancelConflict}
															className={styles.conflictCancel}
														>
															{tc("actions.cancel")}
														</button>
													</div>
												</div>
											) : null}
										</div>
									);
								},
							)}
						</div>

						<div className={styles.sectionLabel}>{t("fixed")}</div>
						<div className={styles.list}>
							{FIXED_SHORTCUTS.map((shortcut) => (
								<div key={shortcut.i18nKey} className={styles.row}>
									<span className={styles.rowLabelMuted}>
										{t(`fixedActions.${shortcut.i18nKey}`, { defaultValue: shortcut.label })}
									</span>
									<kbd className={styles.kbd}>{formatFixedShortcut(shortcut, isMac)}</kbd>
								</div>
							))}
						</div>

						<DialogPrimitive.Description className={styles.hint}>
							{t("helpText")}
						</DialogPrimitive.Description>
					</div>

					<footer className={styles.footer}>
						<button type="button" className={styles.resetBtn} onClick={handleReset}>
							<RotateCcw size={13} aria-hidden="true" />
							{t("resetToDefaults")}
						</button>
						<div className={styles.footerActions}>
							<button type="button" className={styles.cancelBtn} onClick={handleClose}>
								{tc("actions.cancel")}
							</button>
							<button type="button" className={styles.saveBtn} onClick={() => void handleSave()}>
								{tc("actions.save")}
							</button>
						</div>
					</footer>
				</DialogPrimitive.Content>
			</DialogPrimitive.Portal>
		</DialogPrimitive.Root>
	);
}
