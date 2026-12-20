// Shader-effect inspector for the selected shader region.

import { Copy, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type {
	AxcutShaderEffect,
	AxcutShaderEffectParam,
	AxcutShaderEffectRange,
} from "@/lib/ai-edition/schema";
import { resolveShaderEffectValue } from "@/lib/ai-edition/shaderEffects";
import { rafCoalesce } from "@/lib/ai-edition/store/rafCoalesce";
import type { ShaderEffectPatch, useTimeline } from "@/lib/ai-edition/store/useTimeline";
import { checkShaderEffectCode } from "@/native/compositorViewClient";
import { ColorField } from "../../ColorField";
import { ChoiceRow, SliderCell, Toggle } from "../../RightPanes";

import { PANE_BUTTON, paneHeader, paneRow } from "./primitives";

type TimelineApi = ReturnType<typeof useTimeline>;

const EFFECT_TIER_KEY = {
	light: "inspector.effectTierLight",
	medium: "inspector.effectTierMedium",
	heavy: "inspector.effectTierHeavy",
	"very-heavy": "inspector.effectTierVeryHeavy",
} as const;

const EFFECT_CODE_STYLE: React.CSSProperties = {
	margin: 0,
	padding: 10,
	borderRadius: 8,
	background: "var(--surface-1)",
	color: "var(--fg-2)",
	fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
	fontSize: 11,
	lineHeight: 1.5,
	whiteSpace: "pre-wrap",
	wordBreak: "break-word",
	maxHeight: 240,
	overflow: "auto",
};

/**
 * An agent-written effect (docs/shader-effects.md, F.2): one control per declared parameter, its
 * target, its cost tier, its code (read only: an agent edits it), and the compiler's error when
 * it does not draw on this machine. A component of its own for the check's state.
 */
export function ShaderEffectPane({
	tl,
	region,
	effect,
	onClose,
	onDelete,
	bodyStyle,
}: {
	tl: TimelineApi;
	region: AxcutShaderEffectRange;
	effect: AxcutShaderEffect;
	onClose: () => void;
	onDelete: () => void;
	bodyStyle: React.CSSProperties;
}) {
	const te = useScopedT("editor");
	const tc = useScopedT("common");
	// Asked of this machine's compositor: a region whose code does not compile here draws
	// nothing, and only the compiler's error says why.
	const [error, setError] = useState<string | null>(null);
	const hasImage = effect.image !== undefined;
	useEffect(() => {
		let current = true;
		setError(null);
		void checkShaderEffectCode(effect.code, effect.params, hasImage).then((check) => {
			if (current) setError(check?.error ?? null);
		});
		return () => {
			current = false;
		};
	}, [effect.code, effect.params, hasImage]);
	// One live write per frame while a slider or a colour moves, one save on release.
	const liveRef = useRef(tl.updateShaderEffectLive);
	liveRef.current = tl.updateShaderEffectLive;
	const live = useMemo(
		() => rafCoalesce((id: string, patch: ShaderEffectPatch) => liveRef.current(id, patch)),
		[],
	);
	const commit = () => {
		live.flush();
		void tl.commitShaderEffectChange();
	};
	const setLive = (name: string, value: unknown) => live(region.id, { values: { [name]: value } });
	const paramValue = (param: AxcutShaderEffectParam) =>
		resolveShaderEffectValue(param, region.values[param.name]);

	return (
		<div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
			{paneHeader(<Sparkles size={16} />, effect.name, onClose, tc("actions.close"))}
			<div style={bodyStyle}>
				{error ? (
					<div role="alert" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
						<span style={{ fontSize: 13, fontWeight: 600, color: "var(--danger)" }}>
							{te("inspector.effectError")}
						</span>
						<pre style={EFFECT_CODE_STYLE}>{error}</pre>
					</div>
				) : null}
				{/* An animated parameter follows its keyframes: a control there would move nothing. */}
				{effect.params
					.filter((param) => !region.animate?.[param.name])
					.map((param) => {
						if (param.type === "number") {
							return (
								<SliderCell
									key={param.name}
									label={param.label}
									value={paramValue(param) as number}
									min={param.min}
									max={param.max}
									step={(param.max - param.min) / 100}
									decimals={2}
									defaultValue={param.default}
									onChange={(next) => setLive(param.name, next)}
									onCommit={commit}
								/>
							);
						}
						if (param.type === "toggle") {
							return (
								<div key={param.name}>
									{paneRow(
										param.label,
										<Toggle
											checked={paramValue(param) as boolean}
											ariaLabel={param.label}
											onChange={(next) =>
												void tl.updateShaderEffect(region.id, { values: { [param.name]: next } })
											}
										/>,
									)}
								</div>
							);
						}
						if (param.type === "color") {
							return (
								<div key={param.name}>
									{paneRow(
										param.label,
										<ColorField
											label={param.label}
											value={paramValue(param) as string}
											onChange={(next) => setLive(param.name, next)}
											onCommit={commit}
										/>,
									)}
								</div>
							);
						}
						const point = paramValue(param) as { x: number; y: number };
						return (
							<div key={param.name} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
								<SliderCell
									label={`${param.label} · x`}
									value={point.x}
									min={0}
									max={1}
									step={0.01}
									decimals={2}
									defaultValue={param.default.x}
									onChange={(x) => setLive(param.name, { ...point, x })}
									onCommit={commit}
								/>
								<SliderCell
									label={`${param.label} · y`}
									value={point.y}
									min={0}
									max={1}
									step={0.01}
									decimals={2}
									defaultValue={param.default.y}
									onChange={(y) => setLive(param.name, { ...point, y })}
									onCommit={commit}
								/>
							</div>
						);
					})}
				<ChoiceRow
					label={te("inspector.effectTarget")}
					options={[
						{ value: "image", label: te("inspector.effectTargetImage") },
						{ value: "text", label: te("inspector.effectTargetText") },
						{ value: "both", label: te("inspector.effectTargetBoth") },
					]}
					value={region.target}
					onChange={(target) => void tl.updateShaderEffect(region.id, { target })}
				/>
				{effect.cost
					? paneRow(
							te("inspector.effectCost"),
							<span style={{ fontSize: 13, color: "var(--fg-2)" }}>
								{te(EFFECT_TIER_KEY[effect.cost.tier])}
							</span>,
						)
					: null}
				<details>
					<summary
						style={{ fontSize: 13, fontWeight: 500, color: "var(--fg-2)", cursor: "pointer" }}
					>
						{te("inspector.effectCode")}
					</summary>
					<div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
						<pre style={EFFECT_CODE_STYLE}>{effect.code}</pre>
						<button
							type="button"
							className={PANE_BUTTON}
							onClick={() => void navigator.clipboard?.writeText(effect.code)}
						>
							<Copy size={16} />
							{te("inspector.copyEffectCode")}
						</button>
					</div>
				</details>
				<button type="button" onClick={onDelete} className={PANE_BUTTON}>
					<Trash2 size={16} style={{ color: "var(--danger)" }} />
					{te("inspector.deleteRegion")}
				</button>
			</div>
		</div>
	);
}
