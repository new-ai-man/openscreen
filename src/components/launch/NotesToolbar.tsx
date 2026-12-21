import type { Editor } from "@tiptap/react";
import {
	ArrowLeftRight,
	ArrowUpToLine,
	Bold,
	Check,
	Code,
	Italic,
	List,
	ListOrdered,
	Minus,
	Pause,
	Pencil,
	Play,
	Plus,
	Quote,
	Settings2,
	Sparkles,
	Strikethrough,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useReducer } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
	MAX_TELEPROMPTER_SPEED,
	MIN_TELEPROMPTER_SPEED,
	type TeleprompterFollowDriver,
	type TeleprompterMode,
} from "./notesTeleprompter";

type ToolbarButtonProps = {
	"aria-label": string;
	tooltipContent: string;
	/** Toggle state: drives both `aria-pressed` and the pressed styling. */
	active?: boolean;
	/**
	 * Pressed styling without `aria-pressed`, for buttons that already announce their state
	 * through a label that changes with it. Announcing both would say it twice.
	 */
	highlighted?: boolean;
	disabled?: boolean;
	teleprompterControl?: boolean;
	testId?: string;
	className?: string;
	onClick: () => void;
	children: ReactNode;
};

function ToolbarButton({
	"aria-label": ariaLabel,
	tooltipContent,
	active,
	highlighted = false,
	disabled = false,
	teleprompterControl = false,
	testId,
	className,
	onClick,
	children,
}: ToolbarButtonProps) {
	return (
		<Tooltip content={tooltipContent}>
			<button
				type="button"
				aria-label={ariaLabel}
				aria-pressed={active}
				disabled={disabled}
				data-teleprompter-control={teleprompterControl ? "" : undefined}
				data-testid={testId}
				onClick={onClick}
				className={cn(
					"inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-[2px] border-0 bg-transparent px-1.5 text-xs font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)] disabled:cursor-not-allowed disabled:opacity-30",
					(active || highlighted) &&
						"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)] hover:text-[var(--noir-black)]",
					className,
				)}
			>
				{children}
			</button>
		</Tooltip>
	);
}

function useEditorRevision(editor: Editor | null): void {
	const [, bumpRevision] = useReducer((revision: number) => revision + 1, 0);

	useEffect(() => {
		if (!editor) {
			return;
		}

		const handleUpdate = () => {
			bumpRevision();
		};

		editor.on("selectionUpdate", handleUpdate);
		editor.on("transaction", handleUpdate);

		return () => {
			editor.off("selectionUpdate", handleUpdate);
			editor.off("transaction", handleUpdate);
		};
	}, [editor]);
}

const MODE_OPTIONS: readonly {
	mode: TeleprompterMode;
	labelKey:
		| "tooltips.notesToolbar.modeFollow"
		| "tooltips.notesToolbar.modeConstant"
		| "tooltips.notesToolbar.modeManual";
	tipKey:
		| "tooltips.notesToolbar.modeFollowTip"
		| "tooltips.notesToolbar.modeConstantTip"
		| "tooltips.notesToolbar.modeManualTip";
}[] = [
	{
		mode: "follow",
		labelKey: "tooltips.notesToolbar.modeFollow",
		tipKey: "tooltips.notesToolbar.modeFollowTip",
	},
	{
		mode: "constant",
		labelKey: "tooltips.notesToolbar.modeConstant",
		tipKey: "tooltips.notesToolbar.modeConstantTip",
	},
	{
		mode: "manual",
		labelKey: "tooltips.notesToolbar.modeManual",
		tipKey: "tooltips.notesToolbar.modeManualTip",
	},
];

/** Compact mode selector and follow-driver toggle, rendered inside the single bottom bar. */
export type NotesToolbarProps = {
	mode: TeleprompterMode;
	followDriver?: TeleprompterFollowDriver;
	onSelectMode: (mode: TeleprompterMode) => void;
	onSelectFollowDriver?: (driver: TeleprompterFollowDriver) => void;
};

export function NotesToolbar({
	mode,
	followDriver,
	onSelectMode,
	onSelectFollowDriver,
}: NotesToolbarProps) {
	const t = useScopedT("launch");
	const driverLabelKey =
		followDriver === "volume"
			? "tooltips.notesToolbar.followDriverVolume"
			: "tooltips.notesToolbar.followDriverSpeech";
	const driverShortKey =
		followDriver === "volume"
			? "tooltips.notesToolbar.followDriverVolumeShort"
			: "tooltips.notesToolbar.followDriverSpeechShort";
	const driverHintKey =
		followDriver === "volume"
			? "tooltips.notesToolbar.followDriverVolumeHint"
			: "tooltips.notesToolbar.followDriverSpeechHint";

	return (
		<div
			data-testid="notes-toolbar"
			className="notes-no-drag flex min-w-0 shrink items-center gap-0.5"
		>
			<div
				role="group"
				aria-label={t("tooltips.notesToolbar.modeGroup")}
				data-testid="notes-mode-controls"
				className="notes-no-drag flex shrink-0 items-center gap-0.5 rounded-[2px] bg-[rgb(var(--noir-smoke-rgb)/0.08)] p-0.5"
			>
				{MODE_OPTIONS.map(({ mode: optionMode, labelKey, tipKey }) => {
					const active = mode === optionMode;
					const label = t(labelKey);
					return (
						<Fragment key={optionMode}>
							{optionMode === "follow" &&
							mode === "follow" &&
							followDriver &&
							onSelectFollowDriver ? (
								<Tooltip
									content={`${t("tooltips.notesToolbar.followDriver")}: ${t(driverHintKey)}`}
								>
									<button
										type="button"
										aria-label={t(driverLabelKey)}
										data-testid="notes-follow-driver-toggle"
										onClick={() =>
											onSelectFollowDriver(followDriver === "speech" ? "volume" : "speech")
										}
										className="notes-no-drag inline-flex h-5 shrink-0 items-center gap-0.5 rounded-[2px] border border-[rgb(var(--noir-brass-rgb)/0.3)] bg-[rgb(var(--noir-brass-rgb)/0.15)] px-1.5 text-[10px] font-medium text-[var(--noir-brass-hi)] transition-colors hover:bg-[rgb(var(--noir-brass-rgb)/0.25)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]"
									>
										<ArrowLeftRight size={10} aria-hidden="true" />
										<span>{t(driverShortKey)}</span>
									</button>
								</Tooltip>
							) : null}
							<Tooltip content={t(tipKey)}>
								<button
									type="button"
									aria-label={label}
									aria-pressed={active}
									onClick={() => onSelectMode(optionMode)}
									className={cn(
										"inline-flex h-7 shrink-0 items-center rounded-[2px] border-0 bg-transparent px-1 text-[11px] font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]",
										active &&
											"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
									)}
								>
									{label}
								</button>
							</Tooltip>
							{optionMode === "follow" &&
							mode === "follow" &&
							followDriver &&
							onSelectFollowDriver ? (
								<span
									className="mx-0.5 h-4 w-px shrink-0 bg-[rgb(var(--noir-smoke-rgb)/0.2)]"
									aria-hidden="true"
								/>
							) : null}
						</Fragment>
					);
				})}
			</div>
		</div>
	);
}

export type NotesWindowActionsProps = {
	isEditing: boolean;
	settingsOpen: boolean;
	onToggleEditing: () => void;
	onToggleSettings: () => void;
	onOpenAi: () => void;
};

/** Secondary window actions pinned to the top drag bar instead of crowding the bottom bar. */
export function NotesWindowActions({
	isEditing,
	settingsOpen,
	onToggleEditing,
	onToggleSettings,
	onOpenAi,
}: NotesWindowActionsProps) {
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const editLabel = isEditing ? tCommon("actions.done") : tCommon("actions.edit");
	const actionClass =
		"inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] border-0 bg-transparent text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]";

	return (
		<div data-testid="notes-window-actions" className="flex items-center gap-0.5">
			<Tooltip content={t("tooltips.notesToolbar.aiGenerate")}>
				<button
					type="button"
					aria-label={t("tooltips.notesToolbar.aiGenerate")}
					onClick={onOpenAi}
					className={actionClass}
				>
					<Sparkles size={13} />
				</button>
			</Tooltip>
			<Tooltip content={editLabel}>
				<button
					type="button"
					aria-label={editLabel}
					aria-pressed={isEditing}
					onClick={onToggleEditing}
					className={cn(
						actionClass,
						isEditing &&
							"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)] hover:text-[var(--noir-black)]",
					)}
				>
					{isEditing ? <Check size={14} /> : <Pencil size={13} />}
				</button>
			</Tooltip>
			<Tooltip content={t("tooltips.notesToolbar.settings")}>
				<button
					type="button"
					aria-label={t("tooltips.notesToolbar.settings")}
					aria-expanded={settingsOpen}
					onClick={onToggleSettings}
					className={cn(
						actionClass,
						settingsOpen &&
							"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)] hover:text-[var(--noir-black)]",
					)}
				>
					<Settings2 size={14} />
				</button>
			</Tooltip>
		</div>
	);
}

export type NotesControlDockProps = {
	editor: Editor | null;
	mode: TeleprompterMode;
	followDriver: TeleprompterFollowDriver;
	isPlaying: boolean;
	speed: number;
	onTogglePlaying: () => void;
	onBackToTop: () => void;
	onDecreaseSpeed: () => void;
	onIncreaseSpeed: () => void;
};

/** Inline transport controls inside the single bottom bar: play/pause, and speed in constant mode. */
export function NotesControlDock({
	editor,
	mode,
	followDriver,
	isPlaying,
	speed,
	onTogglePlaying,
	onBackToTop,
	onDecreaseSpeed,
	onIncreaseSpeed,
}: NotesControlDockProps) {
	const { locale } = useI18n();
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const numberFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);

	const manualMode = mode === "manual";
	const playPauseLabel = isPlaying
		? t("tooltips.notesToolbar.pause")
		: t("tooltips.notesToolbar.play");
	const primaryLabel = manualMode ? t("tooltips.notesToolbar.manualBackToTop") : playPauseLabel;

	return (
		<div
			data-testid="notes-teleprompter-controls"
			className="notes-no-drag flex min-w-0 shrink-0 items-center gap-0.5"
		>
			<Tooltip content={primaryLabel}>
				<button
					type="button"
					aria-label={primaryLabel}
					disabled={!editor}
					data-teleprompter-control=""
					onClick={manualMode ? onBackToTop : onTogglePlaying}
					className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border-0 bg-[var(--noir-smoke)] text-[var(--noir-black)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.9)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)] disabled:cursor-not-allowed disabled:opacity-30"
				>
					{manualMode ? (
						<ArrowUpToLine size={15} />
					) : isPlaying ? (
						<Pause size={15} />
					) : (
						<Play size={15} />
					)}
				</button>
			</Tooltip>

			{(mode === "constant" || (mode === "follow" && followDriver === "volume")) && (
				<div
					role="group"
					aria-label={t("tooltips.notesToolbar.speed")}
					className="flex shrink-0 items-center gap-0"
				>
					<ToolbarButton
						aria-label={t("tooltips.notesToolbar.decreaseSpeed")}
						tooltipContent={t("tooltips.notesToolbar.decreaseSpeed")}
						disabled={speed <= MIN_TELEPROMPTER_SPEED}
						teleprompterControl
						className="h-7 min-w-5 w-5 px-0"
						onClick={onDecreaseSpeed}
					>
						<Minus size={13} />
					</ToolbarButton>
					<output className="min-w-10 whitespace-nowrap text-center text-[11px] tabular-nums text-[var(--noir-smoke)]">
						{tCommon("units.pixelsPerSecond", { value: numberFormatter.format(speed) })}
					</output>
					<ToolbarButton
						aria-label={t("tooltips.notesToolbar.increaseSpeed")}
						tooltipContent={t("tooltips.notesToolbar.increaseSpeed")}
						disabled={speed >= MAX_TELEPROMPTER_SPEED}
						teleprompterControl
						className="h-7 min-w-5 w-5 px-0"
						onClick={onIncreaseSpeed}
					>
						<Plus size={13} />
					</ToolbarButton>
				</div>
			)}
		</div>
	);
}

export type NotesFormatBarProps = {
	editor: Editor | null;
	disabled?: boolean;
};

/** Formatting row shown only while the script is being edited, never during playback. */
export function NotesFormatBar({ editor, disabled = false }: NotesFormatBarProps) {
	useEditorRevision(editor);
	const t = useScopedT("launch");

	const formatButton = (
		key: string,
		labelKey:
			| "tooltips.notesToolbar.bold"
			| "tooltips.notesToolbar.italic"
			| "tooltips.notesToolbar.strikethrough"
			| "tooltips.notesToolbar.bulletList"
			| "tooltips.notesToolbar.numberedList"
			| "tooltips.notesToolbar.blockquote"
			| "tooltips.notesToolbar.codeBlock",
		active: boolean,
		canRun: boolean,
		onClick: () => void,
		icon: ReactNode,
	) => (
		<ToolbarButton
			key={key}
			aria-label={t(labelKey)}
			tooltipContent={t(labelKey)}
			active={active}
			disabled={disabled || !canRun}
			onClick={onClick}
		>
			{icon}
		</ToolbarButton>
	);

	return (
		<div
			data-testid="notes-formatting-controls"
			className="pointer-events-auto flex w-fit max-w-full items-center gap-0.5 overflow-x-auto no-scrollbar rounded-[3px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.72)] p-1 backdrop-blur-md"
		>
			{formatButton(
				"bold",
				"tooltips.notesToolbar.bold",
				editor?.isActive("bold") ?? false,
				Boolean(editor?.can().chain().focus().toggleBold().run()),
				() => editor?.chain().focus().toggleBold().run(),
				<Bold size={15} />,
			)}
			{formatButton(
				"italic",
				"tooltips.notesToolbar.italic",
				editor?.isActive("italic") ?? false,
				Boolean(editor?.can().chain().focus().toggleItalic().run()),
				() => editor?.chain().focus().toggleItalic().run(),
				<Italic size={15} />,
			)}
			{formatButton(
				"strike",
				"tooltips.notesToolbar.strikethrough",
				editor?.isActive("strike") ?? false,
				Boolean(editor?.can().chain().focus().toggleStrike().run()),
				() => editor?.chain().focus().toggleStrike().run(),
				<Strikethrough size={15} />,
			)}
			<span
				className="mx-0.5 h-5 w-px shrink-0 bg-[rgb(var(--noir-smoke-rgb)/0.2)]"
				aria-hidden="true"
			/>
			{formatButton(
				"bulletList",
				"tooltips.notesToolbar.bulletList",
				editor?.isActive("bulletList") ?? false,
				Boolean(editor?.can().chain().focus().toggleBulletList().run()),
				() => editor?.chain().focus().toggleBulletList().run(),
				<List size={15} />,
			)}
			{formatButton(
				"orderedList",
				"tooltips.notesToolbar.numberedList",
				editor?.isActive("orderedList") ?? false,
				Boolean(editor?.can().chain().focus().toggleOrderedList().run()),
				() => editor?.chain().focus().toggleOrderedList().run(),
				<ListOrdered size={15} />,
			)}
			<span
				className="mx-0.5 h-5 w-px shrink-0 bg-[rgb(var(--noir-smoke-rgb)/0.2)]"
				aria-hidden="true"
			/>
			{formatButton(
				"blockquote",
				"tooltips.notesToolbar.blockquote",
				editor?.isActive("blockquote") ?? false,
				Boolean(editor?.can().chain().focus().toggleBlockquote().run()),
				() => editor?.chain().focus().toggleBlockquote().run(),
				<Quote size={15} />,
			)}
			{formatButton(
				"codeBlock",
				"tooltips.notesToolbar.codeBlock",
				editor?.isActive("codeBlock") ?? false,
				Boolean(editor?.can().chain().focus().toggleCodeBlock().run()),
				() => editor?.chain().focus().toggleCodeBlock().run(),
				<Code size={15} />,
			)}
		</div>
	);
}
