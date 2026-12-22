import { fitCircleBox } from "./privacyEffects";

export interface EditableBox {
	position: { x: number; y: number };
	size: { width: number; height: number };
}

export type EditableBoxField = "x" | "y" | "width" | "height";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Apply one numeric field from the inspector, in frame or footage percentages. The box stays
 * inside its reference area: coordinates clamp against the current size, and plain boxes cannot
 * grow past the right/bottom edge. A circular box keeps its physical aspect and centre, matching
 * the drag handles and the shape toggle.
 */
export function editBoxGeometry(
	box: EditableBox,
	field: EditableBoxField,
	value: number,
	circleAspect?: number | null,
): EditableBox {
	const position = { ...box.position };
	const size = { ...box.size };
	const maxX = Math.max(0, 100 - size.width);
	const maxY = Math.max(0, 100 - size.height);
	if (field === "x") {
		position.x = clamp(value, 0, maxX);
		return { position, size };
	}
	if (field === "y") {
		position.y = clamp(value, 0, maxY);
		return { position, size };
	}
	const aspect =
		circleAspect !== undefined &&
		circleAspect !== null &&
		Number.isFinite(circleAspect) &&
		circleAspect > 0
			? circleAspect
			: null;
	const centerX = box.position.x + box.size.width / 2;
	const centerY = box.position.y + box.size.height / 2;
	if (field === "width") {
		const width = clamp(value, 1, 100);
		if (aspect) {
			const height = width * aspect;
			return fitCircleBox(
				{
					position: { x: centerX - width / 2, y: centerY - height / 2 },
					size: { width, height },
				},
				aspect,
			);
		}
		return {
			position,
			size: { width: clamp(width, 1, 100 - position.x), height: size.height },
		};
	}
	const height = clamp(value, 1, 100);
	if (aspect) {
		const width = height / aspect;
		return fitCircleBox(
			{
				position: { x: centerX - width / 2, y: centerY - height / 2 },
				size: { width, height },
			},
			aspect,
		);
	}
	return {
		position,
		size: { width: size.width, height: clamp(height, 1, 100 - position.y) },
	};
}
