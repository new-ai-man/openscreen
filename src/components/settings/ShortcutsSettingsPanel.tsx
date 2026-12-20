import { Film, Globe, Keyboard, Lock, Pencil, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import {
	DEFAULT_SHORTCUTS,
	FIXED_SHORTCUTS,
	type FixedShortcut,
	findConflict,
	formatBinding,
	formatFixedShortcut,
	type ShortcutAction,
	type ShortcutBinding,
	type ShortcutConflict,
	type ShortcutsConfig,
} from "@/lib/shortcuts";
import styles from "./ShortcutsSettingsPanel.module.css";

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);

type EditorShortcutEntry =
	| { kind: "editable"; action: ShortcutAction }
	| { kind: "fixed"; shortcut: FixedShortcut };

function fixedEntry(i18nKey: string): EditorShortcutEntry {
	const shortcut = FIXED_SHORTCUTS.find((item) => item.i18nKey === i18nKey);
	if (!shortcut) throw new Error(`Missing fixed shortcut: ${i18nKey}`);
	return { kind: "fixed", shortcut };
}

/** Editor shortcuts in the order a user reaches for them, mixing editable and fixed rows. */
const EDITOR_SHORTCUTS: EditorShortcutEntry[] = [
	{ kind: "editable", action: "playPause" },
	fixedEntry("undo"),
	fixedEntry("redo"),
	{ kind: "editable", action: "addZoom" },
	{ kind: "editable", action: "addTrim" },
	{ kind: "editable", action: "addSpeed" },
	{ kind: "editable", action: "addAnnotation" },
	{ kind: "editable", action: "addAudio" },
	{ kind: "editable", action: "addVoiceover" },
	{ kind: "editable", action: "addCameraFullscreen" },
	{ kind: "editable", action: "copySelected" },
	{ kind: "editable", action: "paste" },
	{ kind: "editable", action: "deleteSelected" },
	fixedEntry("deleteSelectedAlt"),
	fixedEntry("cycleAnnotationsForward"),
	fixedEntry("cycleAnnotationsBackward"),
	fixedEntry("frameBack"),
	fixedEntry("frameForward"),
	fixedEntry("panTimeline"),
	fixedEntry("zoomTimeline"),
];

function KeyCombo({ combo }: { combo: string }) {
	return (
		<span className={styles.comboGroup}>
			{combo.split(" / ").map((alternative, alternativeIndex) => (
				<span key={alternative} className={styles.combo}>
					{alternativeIndex > 0 ? (
						<span className={styles.comboSeparator} aria-hidden="true">
							/
						</span>
					) : null}
					{alternative.split(" + ").map((token, tokenIndex) => (
						<span key={`${token}-${tokenIndex}`} className={styles.comboToken}>
							{tokenIndex > 0 ? (
								<span className={styles.comboPlus} aria-hidden="true">
									+
								</span>
							) : null}
							<kbd className={styles.keycap}>{token}</kbd>
						</span>
					))}
				</span>
			))}
		</span>
	);
}

export function ShortcutsSettingsPanel() {
	const { shortcuts, isMac, setShortcuts, persistShortcuts, openAppAvailable } = useShortcuts();
	const t = useScopedT("shortcuts");
	const tc = useScopedT("common");
	const [draft, setDraft] = useState<ShortcutsConfig>(shortcuts);
	const [saved, setSaved] = useState<ShortcutsConfig>(shortcuts);
	const [captureFor, setCaptureFor] = useState<ShortcutAction | null>(null);
	const [conflict, setConflict] = useState<{
		forAction: ShortcutAction;
		pending: ShortcutBinding;
		conflictWith: ShortcutConflict;
	} | null>(null);
	const [saving, setSaving] = useState(false);

	const dirty = useMemo(() => {
		const keys = new Set([...Object.keys(draft), ...Object.keys(saved)]) as Set<ShortcutAction>;
		return [...keys].some((action) => {
			const a = draft[action];
			const b = saved[action];
			return (
				!a ||
				!b ||
				a.key !== b.key ||
				!!a.ctrl !== !!b.ctrl ||
				!!a.shift !== !!b.shift ||
				!!a.alt !== !!b.alt
			);
		});
	}, [draft, saved]);

	useEffect(() => {
		setDraft(shortcuts);
		setSaved(shortcuts);
		setCaptureFor(null);
		setConflict(null);
	}, [shortcuts]);

	useEffect(() => {
		if (!captureFor) return;
		const handleCapture = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === "Escape") {
				setCaptureFor(null);
				return;
			}
			if (MODIFIER_KEYS.has(event.key)) return;
			const binding: ShortcutBinding = {
				key: event.key.toLowerCase(),
				...(event.ctrlKey || event.metaKey ? { ctrl: true } : {}),
				...(event.shiftKey ? { shift: true } : {}),
				...(event.altKey ? { alt: true } : {}),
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
			setDraft((prev) => ({ ...prev, [captureFor]: binding }));
		};
		window.addEventListener("keydown", handleCapture, { capture: true });
		return () => window.removeEventListener("keydown", handleCapture, { capture: true });
	}, [captureFor, draft, t]);

	const handleSwap = useCallback(() => {
		if (!conflict || conflict.conflictWith.type !== "configurable") return;
		const { forAction, pending, conflictWith } = conflict;
		setDraft((prev) => ({
			...prev,
			[forAction]: pending,
			[conflictWith.action]: prev[forAction],
		}));
		setConflict(null);
	}, [conflict]);

	const handleSave = useCallback(async () => {
		if (saving || !dirty) return;
		setSaving(true);
		try {
			const success = await persistShortcuts(draft);
			if (success) {
				setShortcuts(draft);
				setSaved(draft);
				toast.success(t("savedToast"));
			} else {
				toast.error(t("registrationFailed"));
			}
		} finally {
			setSaving(false);
		}
	}, [dirty, draft, persistShortcuts, saving, setShortcuts, t]);

	const handleReset = useCallback(() => {
		setDraft({ ...DEFAULT_SHORTCUTS });
		setConflict(null);
		toast.info(t("resetToast"));
	}, [t]);

	const handleDiscard = useCallback(() => {
		setDraft(saved);
		setCaptureFor(null);
		setConflict(null);
	}, [saved]);

	const renderEditableRow = (action: ShortcutAction, disabled = false) => {
		const isCapturing = captureFor === action;
		const hasConflict = conflict?.forAction === action;
		const conflictWith = conflict?.conflictWith;
		return (
			<div key={action} className={`${styles.item}${hasConflict ? ` ${styles.itemConflict}` : ""}`}>
				<div className={styles.row}>
					<span className={styles.rowLabel}>{t(`actions.${action}`)}</span>
					<button
						type="button"
						aria-pressed={isCapturing}
						aria-label={`${t(`actions.${action}`)}: ${t("clickToChange")}`}
						disabled={disabled}
						title={
							disabled
								? t("globalUnavailable")
								: isCapturing
									? t("pressEscToCancel")
									: t("clickToChange")
						}
						data-testid={`shortcut-key-${action}`}
						className={`${styles.keyButton}${isCapturing ? ` ${styles.keyButtonCapturing}` : ""}${
							hasConflict ? ` ${styles.keyButtonConflict}` : ""
						}${disabled ? ` ${styles.keyButtonDisabled}` : ""}`}
						onClick={() => {
							setConflict(null);
							setCaptureFor(isCapturing ? null : action);
						}}
					>
						{isCapturing ? (
							<span className={styles.capturing}>{t("pressKey")}</span>
						) : (
							<>
								<KeyCombo combo={formatBinding(draft[action], isMac)} />
								{disabled ? null : (
									<Pencil size={11} className={styles.editIcon} aria-hidden="true" />
								)}
							</>
						)}
					</button>
				</div>
				{hasConflict && conflictWith?.type === "configurable" ? (
					<div className={styles.conflict}>
						<span className={styles.conflictText}>
							{t("alreadyUsedBy", { action: t(`actions.${conflictWith.action}`) })}
						</span>
						<div className={styles.conflictActions}>
							<button
								type="button"
								className={styles.conflictSwap}
								data-testid={`shortcut-swap-${action}`}
								onClick={handleSwap}
							>
								{t("swap")}
							</button>
							<button
								type="button"
								className={styles.conflictCancel}
								onClick={() => setConflict(null)}
							>
								{tc("actions.cancel")}
							</button>
						</div>
					</div>
				) : null}
			</div>
		);
	};

	return (
		<div className={styles.root} data-testid="shortcuts-settings-panel">
			<div className={styles.toolbar}>
				<div className={styles.toolbarHint}>
					<span className={styles.toolbarIcon} aria-hidden="true">
						<Keyboard size={15} />
					</span>
					<span>{t("helpText")}</span>
				</div>
				<div className={styles.toolbarActions}>
					<button
						type="button"
						className={styles.resetButton}
						data-testid="shortcut-reset"
						onClick={handleReset}
					>
						<RotateCcw size={13} aria-hidden="true" />
						{t("resetToDefaults")}
					</button>
					{dirty ? (
						<button
							type="button"
							className={styles.secondaryButton}
							data-testid="shortcut-discard"
							onClick={handleDiscard}
						>
							{tc("actions.cancel")}
						</button>
					) : null}
					<button
						type="button"
						className={styles.primaryButton}
						disabled={!dirty || saving}
						data-testid="shortcut-save"
						onClick={() => void handleSave()}
					>
						{tc("actions.save")}
					</button>
				</div>
			</div>

			<section className={styles.section}>
				<div className={styles.sectionHead}>
					<div className={styles.sectionTitleRow}>
						<span className={styles.sectionIcon} aria-hidden="true">
							<Globe size={14} />
						</span>
						<span className={styles.sectionTitle}>{t("globalSection")}</span>
					</div>
					<span className={styles.sectionHint}>
						{openAppAvailable ? t("globalHint") : t("globalUnavailable")}
					</span>
				</div>
				<div className={`${styles.list} ${styles.globalList}`}>
					{renderEditableRow("openApp", !openAppAvailable)}
				</div>
			</section>

			<section className={styles.section}>
				<div className={styles.sectionHead}>
					<div className={styles.sectionTitleRow}>
						<span className={styles.sectionIcon} aria-hidden="true">
							<Film size={14} />
						</span>
						<span className={styles.sectionTitle}>{t("editorSection")}</span>
						<span className={styles.sectionCount}>{EDITOR_SHORTCUTS.length}</span>
					</div>
					<span className={styles.sectionHint}>{t("editorHint")}</span>
				</div>
				<div className={styles.list}>
					{EDITOR_SHORTCUTS.map((entry) =>
						entry.kind === "editable" ? (
							renderEditableRow(entry.action)
						) : (
							<div key={entry.shortcut.i18nKey} className={`${styles.item} ${styles.fixedItem}`}>
								<div className={styles.row}>
									<span className={styles.rowLabelMuted}>
										{t(`fixedActions.${entry.shortcut.i18nKey}`, {
											defaultValue: entry.shortcut.label,
										})}
									</span>
									<span className={styles.fixedKeys} title={t("fixed")}>
										<Lock size={11} className={styles.fixedIcon} aria-hidden="true" />
										<KeyCombo combo={formatFixedShortcut(entry.shortcut, isMac)} />
									</span>
								</div>
							</div>
						),
					)}
				</div>
			</section>
		</div>
	);
}
