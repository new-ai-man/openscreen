import { X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
	clampNotesBackgroundOpacity,
	clampNotesFontSize,
	clampNotesLineHeight,
	DEFAULT_NOTES_TELEPROMPTER_SETTINGS,
	MAX_NOTES_FONT_SIZE,
	MAX_NOTES_LINE_HEIGHT,
	MIN_NOTES_FONT_SIZE,
	MIN_NOTES_LINE_HEIGHT,
	NOTES_FONT_SIZE_STEP,
	NOTES_LINE_HEIGHT_STEP,
	type NotesTeleprompterSettings,
	type TeleprompterFollowDriver,
	type TeleprompterFontFamily,
	type TeleprompterFontWeight,
	type TeleprompterTextDirection,
} from "./notesTeleprompter";

const BACKGROUND_SWATCHES = [
	{ value: "#0b0d12", labelKey: "tooltips.notesToolbar.colorBlack" },
	{ value: "#0f172a", labelKey: "tooltips.notesToolbar.colorNavy" },
	{ value: "#052e16", labelKey: "tooltips.notesToolbar.colorForest" },
	{ value: "#f8f5ef", labelKey: "tooltips.notesToolbar.colorCream" },
	{ value: "#ffffff", labelKey: "tooltips.notesToolbar.colorWhite" },
] as const;

const TEXT_SWATCHES = [
	{ value: "#ffffff", labelKey: "tooltips.notesToolbar.colorWhite" },
	{ value: "#000000", labelKey: "tooltips.notesToolbar.colorBlack" },
	{ value: "#fbbf24", labelKey: "tooltips.notesToolbar.colorAmber" },
	{ value: "#f5f0e1", labelKey: "tooltips.notesToolbar.colorCream" },
] as const;

type NotesSettingsPanelProps = {
	settings: NotesTeleprompterSettings;
	onChange: (patch: Partial<NotesTeleprompterSettings>) => void;
	onClose: () => void;
};

type SettingsTab = "text" | "follow" | "appearance";

function Row({
	label,
	value,
	children,
}: {
	label: string;
	value?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2 text-[13px] text-[var(--noir-silver)]">
				<span>{label}</span>
				{value ? <span className="tabular-nums text-[var(--noir-dim)]">{value}</span> : null}
			</div>
			{children}
		</div>
	);
}

function ChipGroup<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: readonly { value: T; label: string }[];
	onChange: (value: T) => void;
}) {
	return (
		<div
			role="group"
			aria-label={label}
			className="flex items-center gap-1 rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.1)] bg-[rgb(var(--noir-smoke-rgb)/0.05)] p-1"
		>
			{options.map((option) => {
				const active = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						aria-pressed={active}
						onClick={() => onChange(option.value)}
						className={cn(
							"flex-1 rounded-[2px] border-0 bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]",
							active &&
								"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
						)}
					>
						{option.label}
					</button>
				);
			})}
		</div>
	);
}

function ColorSwatches({
	swatches,
	value,
	customLabel,
	onChange,
}: {
	swatches: readonly { value: string; labelKey: string }[];
	value: string;
	customLabel: string;
	onChange: (value: string) => void;
}) {
	return (
		<div className="flex items-center gap-2.5">
			{swatches.map((swatch) => {
				const active = value === swatch.value;
				return (
					<button
						key={swatch.value}
						type="button"
						aria-label={swatch.labelKey}
						aria-pressed={active}
						onClick={() => onChange(swatch.value)}
						style={{ backgroundColor: swatch.value }}
						className={cn(
							"h-7 w-7 rounded-full border border-[rgb(var(--noir-smoke-rgb)/0.25)] transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--noir-brass)]",
							active &&
								"ring-2 ring-[var(--noir-smoke)] ring-offset-2 ring-offset-[var(--noir-black)]",
						)}
					/>
				);
			})}
			<label
				className="relative block h-7 w-7 cursor-pointer overflow-hidden rounded-full border border-[rgb(var(--noir-smoke-rgb)/0.25)] transition-transform hover:scale-105"
				style={{
					background:
						"conic-gradient(from 0deg, #f87171, #fbbf24, #4ade80, #38bdf8, #a78bfa, #f472b6, #f87171)",
				}}
			>
				<input
					type="color"
					value={value}
					aria-label={customLabel}
					onChange={(event) => onChange(event.target.value)}
					className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
				/>
			</label>
		</div>
	);
}

export function NotesSettingsPanel({ settings, onChange, onClose }: NotesSettingsPanelProps) {
	const { locale } = useI18n();
	const t = useScopedT("launch");
	const tCommon = useScopedT("common");
	const numberFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);
	const [tab, setTab] = useState<SettingsTab>("text");

	const fontOptions: readonly { value: TeleprompterFontFamily; label: string }[] = [
		{ value: "sans", label: t("tooltips.notesToolbar.fontSans") },
		{ value: "serif", label: t("tooltips.notesToolbar.fontSerif") },
		{ value: "mono", label: t("tooltips.notesToolbar.fontMono") },
	];
	const weightOptions: readonly { value: TeleprompterFontWeight; label: string }[] = [
		{ value: "normal", label: t("tooltips.notesToolbar.weightNormal") },
		{ value: "bold", label: t("tooltips.notesToolbar.weightBold") },
	];
	const directionOptions: readonly { value: TeleprompterTextDirection; label: string }[] = [
		{
			value: "horizontal-ltr",
			label: t("tooltips.notesToolbar.directionHorizontalLtr"),
		},
		{
			value: "horizontal-rtl",
			label: t("tooltips.notesToolbar.directionHorizontalRtl"),
		},
		{
			value: "vertical-rl",
			label: t("tooltips.notesToolbar.directionVerticalRl"),
		},
		{
			value: "vertical-lr",
			label: t("tooltips.notesToolbar.directionVerticalLr"),
		},
	];
	const followDriverOptions: readonly { value: TeleprompterFollowDriver; label: string }[] = [
		{ value: "speech", label: t("tooltips.notesToolbar.followDriverSpeech") },
		{ value: "volume", label: t("tooltips.notesToolbar.followDriverVolume") },
	];
	const backgroundSwatches = BACKGROUND_SWATCHES.map((swatch) => ({
		value: swatch.value,
		labelKey: t(swatch.labelKey),
	}));
	const textSwatches = TEXT_SWATCHES.map((swatch) => ({
		value: swatch.value,
		labelKey: t(swatch.labelKey),
	}));
	const tabButton = (value: SettingsTab, label: string) => {
		const active = tab === value;
		return (
			<button
				key={value}
				type="button"
				role="tab"
				aria-selected={active}
				onClick={() => setTab(value)}
				className={cn(
					"flex-1 rounded-[2px] border-0 bg-transparent px-3 py-1.5 text-xs font-medium text-[var(--noir-mute)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]",
					active &&
						"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
				)}
			>
				{label}
			</button>
		);
	};

	return (
		<aside
			data-testid="notes-settings-panel"
			aria-label={t("tooltips.notesToolbar.settings")}
			className="pointer-events-auto absolute bottom-[4.25rem] right-2 top-[3.75rem] z-20 flex w-[min(20.5rem,calc(100%-1rem))] flex-col overflow-hidden rounded-[4px] border border-[rgb(var(--noir-smoke-rgb)/0.14)] bg-[rgb(var(--noir-black-rgb)/0.96)] text-[var(--noir-smoke)] shadow-[0_20px_60px_rgba(0,0,0,0.55)] backdrop-blur-xl"
		>
			<div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5">
				<h2 className="text-sm font-semibold">{t("tooltips.notesToolbar.settings")}</h2>
				<button
					type="button"
					aria-label={tCommon("actions.close")}
					onClick={onClose}
					className="inline-flex h-7 w-7 items-center justify-center rounded-[2px] border-0 bg-transparent text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]"
				>
					<X size={15} />
				</button>
			</div>

			<div
				role="tablist"
				aria-label={t("tooltips.notesToolbar.settings")}
				className="mx-4 mb-3 flex items-center gap-1 rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.1)] bg-[rgb(var(--noir-smoke-rgb)/0.05)] p-1"
			>
				{tabButton("text", t("tooltips.notesToolbar.settingsTypography"))}
				{tabButton("follow", t("tooltips.notesToolbar.settingsFollow"))}
				{tabButton("appearance", t("tooltips.notesToolbar.settingsAppearance"))}
			</div>

			<div
				role="tabpanel"
				aria-label={
					tab === "text"
						? t("tooltips.notesToolbar.settingsTypography")
						: tab === "follow"
							? t("tooltips.notesToolbar.settingsFollow")
							: t("tooltips.notesToolbar.settingsAppearance")
				}
				className="notes-settings-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4"
			>
				{tab === "follow" ? (
					<>
						<Row label={t("tooltips.notesToolbar.followDriver")}>
							<ChipGroup
								label={t("tooltips.notesToolbar.followDriver")}
								value={settings.followDriver}
								options={followDriverOptions}
								onChange={(followDriver) => onChange({ followDriver })}
							/>
						</Row>
						<p className="text-[11.5px] leading-relaxed text-[var(--noir-dim)]">
							{settings.followDriver === "speech"
								? t("tooltips.notesToolbar.followDriverSpeechHint")
								: t("tooltips.notesToolbar.followDriverVolumeHint")}
						</p>
					</>
				) : tab === "text" ? (
					<>
						<Row label={t("tooltips.notesToolbar.fontFamily")}>
							<ChipGroup
								label={t("tooltips.notesToolbar.fontFamily")}
								value={settings.fontFamily}
								options={fontOptions}
								onChange={(fontFamily) => onChange({ fontFamily })}
							/>
						</Row>

						<Row
							label={t("tooltips.notesToolbar.fontSize")}
							value={tCommon("units.pixels", {
								value: numberFormatter.format(settings.fontSize),
							})}
						>
							<input
								type="range"
								min={MIN_NOTES_FONT_SIZE}
								max={MAX_NOTES_FONT_SIZE}
								step={NOTES_FONT_SIZE_STEP}
								value={settings.fontSize}
								aria-label={t("tooltips.notesToolbar.fontSize")}
								onChange={(event) =>
									onChange({ fontSize: clampNotesFontSize(Number(event.target.value)) })
								}
								className="notes-range w-full"
							/>
						</Row>

						<Row
							label={t("tooltips.notesToolbar.lineHeight")}
							value={settings.lineHeight.toFixed(1)}
						>
							<input
								type="range"
								min={MIN_NOTES_LINE_HEIGHT}
								max={MAX_NOTES_LINE_HEIGHT}
								step={NOTES_LINE_HEIGHT_STEP}
								value={settings.lineHeight}
								aria-label={t("tooltips.notesToolbar.lineHeight")}
								onChange={(event) =>
									onChange({ lineHeight: clampNotesLineHeight(Number(event.target.value)) })
								}
								className="notes-range w-full"
							/>
						</Row>

						<Row label={t("tooltips.notesToolbar.fontWeight")}>
							<ChipGroup
								label={t("tooltips.notesToolbar.fontWeight")}
								value={settings.fontWeight}
								options={weightOptions}
								onChange={(fontWeight) => onChange({ fontWeight })}
							/>
						</Row>
					</>
				) : (
					<>
						<Row label={t("tooltips.notesToolbar.background")}>
							<ColorSwatches
								swatches={backgroundSwatches}
								value={settings.backgroundColor}
								customLabel={t("tooltips.notesToolbar.customBackgroundColor")}
								onChange={(backgroundColor) => onChange({ backgroundColor })}
							/>
						</Row>

						<Row
							label={t("tooltips.notesToolbar.backgroundOpacity")}
							value={`${numberFormatter.format(Math.round(settings.backgroundOpacity * 100))}%`}
						>
							<input
								type="range"
								min={0}
								max={100}
								step={1}
								value={Math.round(settings.backgroundOpacity * 100)}
								aria-label={t("tooltips.notesToolbar.backgroundOpacity")}
								onChange={(event) =>
									onChange({
										backgroundOpacity: clampNotesBackgroundOpacity(
											Number(event.target.value) / 100,
										),
									})
								}
								className="notes-range w-full"
							/>
						</Row>

						<Row label={t("tooltips.notesToolbar.textColor")}>
							<ColorSwatches
								swatches={textSwatches}
								value={settings.textColor}
								customLabel={t("tooltips.notesToolbar.customTextColor")}
								onChange={(textColor) => onChange({ textColor })}
							/>
						</Row>

						<Row label={t("tooltips.notesToolbar.textDirection")}>
							<div
								role="group"
								aria-label={t("tooltips.notesToolbar.textDirection")}
								className="grid grid-cols-2 gap-1 rounded-[2px] border border-[rgb(var(--noir-smoke-rgb)/0.1)] bg-[rgb(var(--noir-smoke-rgb)/0.05)] p-1"
							>
								{directionOptions.map((option) => {
									const active = option.value === settings.textDirection;
									return (
										<button
											key={option.value}
											type="button"
											aria-pressed={active}
											onClick={() => onChange({ textDirection: option.value })}
											className={cn(
												"rounded-[2px] border-0 bg-transparent px-2 py-1.5 text-xs font-medium text-[var(--noir-ash)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]",
												active &&
													"bg-[var(--noir-smoke)] text-[var(--noir-black)] hover:bg-[var(--noir-smoke)] hover:text-[var(--noir-black)]",
											)}
										>
											{option.label}
										</button>
									);
								})}
							</div>
						</Row>
					</>
				)}
			</div>

			<div className="border-t border-[rgb(var(--noir-smoke-rgb)/0.1)] px-4 py-2.5">
				<button
					type="button"
					onClick={() => onChange({ ...DEFAULT_NOTES_TELEPROMPTER_SETTINGS })}
					className="w-full rounded-[2px] border-0 bg-transparent py-1.5 text-[11.5px] text-[var(--noir-dim)] transition-colors hover:bg-[rgb(var(--noir-smoke-rgb)/0.12)] hover:text-[var(--noir-smoke)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--noir-brass)]"
				>
					{tCommon("actions.resetToDefault")}
				</button>
			</div>
		</aside>
	);
}
