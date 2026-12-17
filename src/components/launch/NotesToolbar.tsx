import type { Editor } from "@tiptap/react";
import {
	ArrowUpToLine,
	Bold,
	Check,
	ChevronDown,
	Code,
	Gauge,
	Hand,
	Italic,
	List,
	ListOrdered,
	Mic,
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
import { type ReactNode, type RefObject, useEffect, useMemo, useReducer } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
	MAX_NOTES_FONT_SIZE,
	MAX_TELEPROMPTER_SPEED,
	MIN_NOTES_FONT_SIZE,
	MIN_TELEPROMPTER_SPEED,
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
					"inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md border-0 bg-transparent px-1.5 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70 disabled:cursor-not-allowed disabled:opacity-30",
					(active || highlighted) &&
						"bg-white text-slate-900 hover:bg-white/90 hover:text-slate-900",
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
	Icon: typeof Mic;
}[] = [
	{
		mode: "follow",
		labelKey: "tooltips.notesToolbar.modeFollow",
		tipKey: "tooltips.notesToolbar.modeFollowTip",
		Icon: Mic,
	},
	{
		mode: "constant",
		labelKey: "tooltips.notesToolbar.modeConstant",
		tipKey: "tooltips.notesToolbar.modeConstantTip",
		Icon: Gauge,
	},
	{
		mode: "manual",
		labelKey: "tooltips.notesToolbar.modeManual",
		tipKey: "tooltips.notesToolbar.modeManualTip",
		Icon: Hand,
	},
];

export type NotesToolbarProps = {
	mode: TeleprompterMode;
	isEditing: boolean;
	settingsOpen: boolean;
	onSelectMode: (mode: TeleprompterMode) => void;
	onToggleEditing: () => void;
	onToggleSettings: () => void;
	onOpenAi: () => void;
	/** Collapses the bottom control bars to a compact play/expand pill. */
	onToggleCollapsed?: () => void;
};

/** Top bar: the teleprompter's mode switch plus the display/edit/AI entry points. */
export function NotesToolbar({
	mode,
	isEditing,
	settingsOpen,
	onSelectMode,
	onToggleEditing,
	onToggleSettings,
	onOpenAi,
	onToggleCollapsed,
}: NotesToolbarProps) {
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const editLabel = isEditing ? tCommon("actions.done") : tCommon("actions.edit");

	return (
		<div
			data-testid="notes-top-bar"
			className="pointer-events-auto flex w-full min-w-0 items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/45 p-1.5 backdrop-blur-md"
		>
			<div className="flex min-w-0 items-center gap-1">
				<div
					role="group"
					aria-label={t("tooltips.notesToolbar.modeGroup")}
					data-testid="notes-mode-controls"
					className="notes-no-drag flex min-w-0 items-center gap-0.5 rounded-lg bg-white/[0.06] p-0.5"
				>
					{MODE_OPTIONS.map(({ mode: optionMode, labelKey, tipKey, Icon }) => {
						const active = mode === optionMode;
						const label = t(labelKey);
						return (
							<Tooltip key={optionMode} content={t(tipKey)}>
								<button
									type="button"
									aria-label={label}
									aria-pressed={active}
									onClick={() => onSelectMode(optionMode)}
									className={cn(
										"inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border-0 bg-transparent px-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70",
										active && "bg-white text-slate-900 hover:bg-white hover:text-slate-900",
									)}
								>
									<Icon size={15} />
									<span>{label}</span>
								</button>
							</Tooltip>
						);
					})}
				</div>
			</div>

			<div className="notes-no-drag flex shrink-0 items-center gap-0.5">
				<ToolbarButton
					aria-label={t("tooltips.notesToolbar.aiGenerate")}
					tooltipContent={t("tooltips.notesToolbar.aiGenerate")}
					onClick={onOpenAi}
				>
					<Sparkles size={15} />
					<span>AI</span>
				</ToolbarButton>
				<ToolbarButton
					aria-label={editLabel}
					tooltipContent={editLabel}
					active={isEditing}
					onClick={onToggleEditing}
				>
					{isEditing ? <Check size={16} /> : <Pencil size={16} />}
				</ToolbarButton>
				<Tooltip content={t("tooltips.notesToolbar.settings")}>
					<button
						type="button"
						aria-label={t("tooltips.notesToolbar.settings")}
						aria-expanded={settingsOpen}
						onClick={onToggleSettings}
						className={cn(
							"inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white/70",
							settingsOpen && "bg-white text-slate-900 hover:bg-white hover:text-slate-900",
						)}
					>
						<Settings2 size={16} />
					</button>
				</Tooltip>
				{onToggleCollapsed ? (
					<ToolbarButton
						aria-label={t("tooltips.notesToolbar.collapseControls")}
						tooltipContent={t("tooltips.notesToolbar.collapseControls")}
						testId="notes-collapse-controls"
						onClick={onToggleCollapsed}
					>
						<ChevronDown size={16} />
					</ToolbarButton>
				) : null}
			</div>
		</div>
	);
}

export type NotesControlDockProps = {
	editor: Editor | null;
	mode: TeleprompterMode;
	isPlaying: boolean;
	speed: number;
	fontSize: number;
	voiceMeterRef?: RefObject<HTMLDivElement>;
	onTogglePlaying: () => void;
	onBackToTop: () => void;
	onDecreaseSpeed: () => void;
	onIncreaseSpeed: () => void;
	onDecreaseFontSize: () => void;
	onIncreaseFontSize: () => void;
};

/** Bottom dock: the transport, speed and font size controls that stay one tap away. */
export function NotesControlDock({
	editor,
	mode,
	isPlaying,
	speed,
	fontSize,
	voiceMeterRef,
	onTogglePlaying,
	onBackToTop,
	onDecreaseSpeed,
	onIncreaseSpeed,
	onDecreaseFontSize,
	onIncreaseFontSize,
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
			className="pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-1.5 rounded-2xl border border-white/10 bg-black/45 px-2 py-1.5 backdrop-blur-md"
		>
			{mode === "follow" && (
				<div
					ref={voiceMeterRef}
					data-testid="notes-voice-meter"
					aria-hidden="true"
					className="notes-voice-meter"
				>
					<Mic size={14} />
					<span className="notes-voice-meter-bars">
						<span />
						<span />
						<span />
					</span>
				</div>
			)}

			<Tooltip content={primaryLabel}>
				<button
					type="button"
					aria-label={primaryLabel}
					disabled={!editor}
					data-teleprompter-control=""
					onClick={manualMode ? onBackToTop : onTogglePlaying}
					className={cn(
						"inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70 disabled:cursor-not-allowed disabled:opacity-30",
						isPlaying && !manualMode
							? "bg-white text-slate-900 hover:bg-white/90"
							: "bg-white text-slate-900 hover:bg-white/90",
					)}
				>
					{manualMode ? (
						<ArrowUpToLine size={18} />
					) : isPlaying ? (
						<Pause size={18} />
					) : (
						<Play size={18} />
					)}
				</button>
			</Tooltip>

			<div
				role="group"
				aria-label={t("tooltips.notesToolbar.speed")}
				className="flex shrink-0 items-center gap-0.5"
			>
				<ToolbarButton
					aria-label={t("tooltips.notesToolbar.decreaseSpeed")}
					tooltipContent={t("tooltips.notesToolbar.decreaseSpeed")}
					disabled={speed <= MIN_TELEPROMPTER_SPEED}
					teleprompterControl
					onClick={onDecreaseSpeed}
				>
					<Minus size={16} />
				</ToolbarButton>
				<output className="min-w-14 text-center text-xs tabular-nums text-white/85">
					{tCommon("units.pixelsPerSecond", { value: numberFormatter.format(speed) })}
				</output>
				<ToolbarButton
					aria-label={t("tooltips.notesToolbar.increaseSpeed")}
					tooltipContent={t("tooltips.notesToolbar.increaseSpeed")}
					disabled={speed >= MAX_TELEPROMPTER_SPEED}
					teleprompterControl
					onClick={onIncreaseSpeed}
				>
					<Plus size={16} />
				</ToolbarButton>
			</div>

			<div
				role="group"
				aria-label={t("tooltips.notesToolbar.fontSize")}
				className="flex shrink-0 items-center gap-0.5"
			>
				<ToolbarButton
					aria-label={t("tooltips.notesToolbar.decreaseFontSize")}
					tooltipContent={t("tooltips.notesToolbar.decreaseFontSize")}
					disabled={fontSize <= MIN_NOTES_FONT_SIZE}
					teleprompterControl
					onClick={onDecreaseFontSize}
				>
					<Minus size={16} />
				</ToolbarButton>
				<output className="min-w-10 text-center text-xs tabular-nums text-white/85">
					{tCommon("units.pixels", { value: numberFormatter.format(fontSize) })}
				</output>
				<ToolbarButton
					aria-label={t("tooltips.notesToolbar.increaseFontSize")}
					tooltipContent={t("tooltips.notesToolbar.increaseFontSize")}
					disabled={fontSize >= MAX_NOTES_FONT_SIZE}
					teleprompterControl
					onClick={onIncreaseFontSize}
				>
					<Plus size={16} />
				</ToolbarButton>
			</div>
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
			className="pointer-events-auto flex w-fit max-w-full items-center gap-0.5 overflow-x-auto no-scrollbar rounded-xl border border-white/10 bg-black/45 p-1 backdrop-blur-md"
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
			<span className="mx-0.5 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />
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
			<span className="mx-0.5 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />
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
