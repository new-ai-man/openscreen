/**
 * Renderer-side preview of a virtual-avatar GLB pack.
 *
 * The editor's preview and export render the avatar in the Rust compositor
 * (`crates/compositor/src/avatar_glb.rs`); the recording stage and the HUD
 * self-view only have the browser, so this mirrors that CPU rasterizer with a
 * small glTF 2.0 parser for static meshes + POSITION morph targets. Textures
 * are decoded asynchronously from embedded PNGs (`decodeAvatarGlbTextures`) and
 * sampled bilinearly with the same alpha-mask rules as the Rust renderer.
 */

export type AvatarMorphChannel = "blink" | "mouth" | "smile" | "unknown";

export interface AvatarGlbTexture {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}

export interface AvatarGlbImage {
	bytes: Uint8Array;
	mimeType: string;
}

export interface AvatarGlbPrimitive {
	positions: Float32Array;
	normals: Float32Array | null;
	uvs: Float32Array | null;
	colors: Float32Array | null;
	indices: Uint32Array;
	morphs: Array<{ deltas: Float32Array; channel: AvatarMorphChannel }>;
	baseColor: [number, number, number, number];
	alphaCutoff: number | null;
	textureSource: number | null;
	texture: AvatarGlbTexture | null;
}

export interface AvatarGlbModel {
	primitives: AvatarGlbPrimitive[];
	images: AvatarGlbImage[];
}

export interface AvatarRenderPose {
	yaw?: number;
	pitch?: number;
	roll?: number;
	blink?: number;
	mouth?: number;
	smile?: number;
}

interface GltfAccessor {
	bufferView?: number;
	byteOffset?: number;
	componentType: number;
	count: number;
	type: string;
	normalized?: boolean;
}

interface GltfBufferView {
	buffer: number;
	byteOffset?: number;
	byteLength: number;
	byteStride?: number;
}

interface GltfPrimitive {
	attributes?: Record<string, number>;
	indices?: number;
	material?: number;
	targets?: Array<Record<string, number>>;
	extras?: Record<string, unknown>;
}

interface GltfMesh {
	primitives?: GltfPrimitive[];
	extras?: Record<string, unknown>;
}

interface GltfMaterial {
	pbrMetallicRoughness?: {
		baseColorFactor?: number[];
		baseColorTexture?: { index?: number };
	};
	alphaMode?: string;
	alphaCutoff?: number;
}

interface GltfTexture {
	source?: number;
}

interface GltfImage {
	bufferView?: number;
	mimeType?: string;
}

interface GltfNode {
	mesh?: number;
	matrix?: number[];
	translation?: number[];
	rotation?: number[];
	scale?: number[];
	children?: number[];
}

interface GltfDocument {
	meshes?: GltfMesh[];
	materials?: GltfMaterial[];
	textures?: GltfTexture[];
	images?: GltfImage[];
	accessors?: GltfAccessor[];
	bufferViews?: GltfBufferView[];
	nodes?: GltfNode[];
	scenes?: Array<{ nodes?: number[] }>;
	scene?: number;
}

const COMPONENT_SIZE: Record<number, number> = {
	5120: 1,
	5121: 1,
	5122: 2,
	5123: 2,
	5125: 4,
	5126: 4,
};

type Mat4 = number[];

const identity = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Mat4, b: Mat4): Mat4 {
	const out = new Array<number>(16);
	for (let col = 0; col < 4; col++) {
		for (let row = 0; row < 4; row++) {
			let sum = 0;
			for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
			out[col * 4 + row] = sum;
		}
	}
	return out;
}

function nodeMatrix(node: GltfNode): Mat4 {
	if (Array.isArray(node.matrix) && node.matrix.length === 16) return node.matrix;
	const t =
		Array.isArray(node.translation) && node.translation.length === 3 ? node.translation : [0, 0, 0];
	const s = Array.isArray(node.scale) && node.scale.length === 3 ? node.scale : [1, 1, 1];
	const q =
		Array.isArray(node.rotation) && node.rotation.length === 4 ? node.rotation : [0, 0, 0, 1];
	const [x, y, z, w] = q;
	const x2 = x + x;
	const y2 = y + y;
	const z2 = z + z;
	const xx = x * x2;
	const xy = x * y2;
	const xz = x * z2;
	const yy = y * y2;
	const yz = y * z2;
	const zz = z * z2;
	const wx = w * x2;
	const wy = w * y2;
	const wz = w * z2;
	return [
		(1 - (yy + zz)) * s[0],
		(xy + wz) * s[0],
		(xz - wy) * s[0],
		0,
		(xy - wz) * s[1],
		(1 - (xx + zz)) * s[1],
		(yz + wx) * s[1],
		0,
		(xz + wy) * s[2],
		(yz - wx) * s[2],
		(1 - (xx + yy)) * s[2],
		0,
		t[0],
		t[1],
		t[2],
		1,
	];
}

function transformedPosition(m: Mat4, x: number, y: number, z: number): [number, number, number] {
	return [
		m[0] * x + m[4] * y + m[8] * z + m[12],
		m[1] * x + m[5] * y + m[9] * z + m[13],
		m[2] * x + m[6] * y + m[10] * z + m[14],
	];
}

function transformedDirection(m: Mat4, x: number, y: number, z: number): [number, number, number] {
	return [
		m[0] * x + m[4] * y + m[8] * z,
		m[1] * x + m[5] * y + m[9] * z,
		m[2] * x + m[6] * y + m[10] * z,
	];
}

function readAccessorFloats(
	doc: GltfDocument,
	view: DataView,
	binOffset: number,
	index: number,
	components: number,
): Float32Array | null {
	const accessor = doc.accessors?.[index];
	const bufferView = accessor ? doc.bufferViews?.[accessor.bufferView ?? -1] : undefined;
	if (!accessor || !bufferView) return null;
	const compSize = COMPONENT_SIZE[accessor.componentType];
	if (!compSize) return null;
	const stride = bufferView.byteStride ?? compSize * components;
	const base = binOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
	const out = new Float32Array(accessor.count * components);
	for (let i = 0; i < accessor.count; i++) {
		const item = base + i * stride;
		for (let c = 0; c < components; c++) {
			const at = item + c * compSize;
			let value: number;
			switch (accessor.componentType) {
				case 5126:
					value = view.getFloat32(at, true);
					break;
				case 5120:
					value = view.getInt8(at);
					break;
				case 5121:
					value = view.getUint8(at);
					break;
				case 5122:
					value = view.getInt16(at, true);
					break;
				case 5123:
					value = view.getUint16(at, true);
					break;
				case 5125:
					value = view.getUint32(at, true);
					break;
				default:
					return null;
			}
			if (accessor.normalized) {
				const max =
					accessor.componentType === 5121 ? 255 : accessor.componentType === 5123 ? 65535 : 127;
				value /= max;
			}
			out[i * components + c] = value;
		}
	}
	return out;
}

function readIndices(
	doc: GltfDocument,
	view: DataView,
	binOffset: number,
	index: number,
): Uint32Array | null {
	const accessor = doc.accessors?.[index];
	const bufferView = accessor ? doc.bufferViews?.[accessor.bufferView ?? -1] : undefined;
	if (!accessor || !bufferView) return null;
	const compSize = COMPONENT_SIZE[accessor.componentType];
	if (!compSize) return null;
	const stride = bufferView.byteStride ?? compSize;
	const base = binOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
	const out = new Uint32Array(accessor.count);
	for (let i = 0; i < accessor.count; i++) {
		const at = base + i * stride;
		if (accessor.componentType === 5121) out[i] = view.getUint8(at);
		else if (accessor.componentType === 5123) out[i] = view.getUint16(at, true);
		else if (accessor.componentType === 5125) out[i] = view.getUint32(at, true);
		else return null;
	}
	return out;
}

function targetNames(mesh: GltfMesh, primitive: GltfPrimitive): string[] {
	const read = (extras: Record<string, unknown> | undefined): string[] | null => {
		const names = extras?.targetNames;
		return Array.isArray(names) && names.every((name) => typeof name === "string")
			? (names as string[])
			: null;
	};
	return read(primitive.extras) ?? read(mesh.extras) ?? [];
}

function morphChannel(name: string): AvatarMorphChannel {
	const normalized = name.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
	if (normalized.includes("blink") || normalized.includes("eyeclose")) return "blink";
	if (normalized.includes("smile")) return "smile";
	if (
		normalized.includes("jawopen") ||
		normalized.includes("mouthopen") ||
		normalized === "mouth" ||
		normalized === "jaw" ||
		(normalized.includes("viseme") && (normalized.includes("aa") || normalized === "visemea"))
	) {
		return "mouth";
	}
	return "unknown";
}

function readPrimitives(
	doc: GltfDocument,
	view: DataView,
	binOffset: number,
): AvatarGlbPrimitive[] {
	const out: AvatarGlbPrimitive[] = [];
	const visit = (nodeIndex: number, parent: Mat4) => {
		const node = doc.nodes?.[nodeIndex];
		if (!node) return;
		const world = multiply(parent, nodeMatrix(node));
		const mesh = node.mesh !== undefined ? doc.meshes?.[node.mesh] : undefined;
		if (mesh?.primitives) {
			for (const primitive of mesh.primitives) {
				const positionIndex = primitive.attributes?.POSITION;
				if (positionIndex === undefined) continue;
				const rawPositions = readAccessorFloats(doc, view, binOffset, positionIndex, 3);
				if (!rawPositions || rawPositions.length < 3) continue;
				const positions = new Float32Array(rawPositions.length);
				for (let i = 0; i < rawPositions.length; i += 3) {
					const p = transformedPosition(
						world,
						rawPositions[i],
						rawPositions[i + 1],
						rawPositions[i + 2],
					);
					positions[i] = p[0];
					positions[i + 1] = p[1];
					positions[i + 2] = p[2];
				}
				let normals: Float32Array | null = null;
				if (primitive.attributes?.NORMAL !== undefined) {
					const raw = readAccessorFloats(doc, view, binOffset, primitive.attributes.NORMAL, 3);
					if (raw) {
						normals = new Float32Array(raw.length);
						for (let i = 0; i < raw.length; i += 3) {
							const n = transformedDirection(world, raw[i], raw[i + 1], raw[i + 2]);
							const len = Math.hypot(n[0], n[1], n[2]) || 1;
							normals[i] = n[0] / len;
							normals[i + 1] = n[1] / len;
							normals[i + 2] = n[2] / len;
						}
					}
				}
				let uvs: Float32Array | null = null;
				if (primitive.attributes?.TEXCOORD_0 !== undefined) {
					const raw = readAccessorFloats(doc, view, binOffset, primitive.attributes.TEXCOORD_0, 2);
					if (raw) uvs = raw;
				}
				let colors: Float32Array | null = null;
				if (primitive.attributes?.COLOR_0 !== undefined) {
					const accessor = doc.accessors?.[primitive.attributes.COLOR_0];
					const comps = accessor && accessor.type === "VEC4" ? 4 : 3;
					const raw = readAccessorFloats(doc, view, binOffset, primitive.attributes.COLOR_0, comps);
					if (raw) {
						colors = new Float32Array((raw.length / comps) * 4);
						for (let i = 0; i < raw.length / comps; i++) {
							colors[i * 4] = raw[i * comps];
							colors[i * 4 + 1] = raw[i * comps + 1];
							colors[i * 4 + 2] = raw[i * comps + 2];
							colors[i * 4 + 3] = comps === 4 ? raw[i * comps + 3] : 1;
						}
					}
				}
				const indices =
					primitive.indices !== undefined
						? readIndices(doc, view, binOffset, primitive.indices)
						: Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
				if (!indices || indices.length < 3) continue;
				const names = targetNames(mesh, primitive);
				const morphs: AvatarGlbPrimitive["morphs"] = [];
				if (Array.isArray(primitive.targets)) {
					primitive.targets.forEach((target, targetIndex) => {
						const deltaIndex = target.POSITION;
						let deltas = new Float32Array((positions.length / 3) * 3);
						if (deltaIndex !== undefined) {
							const raw = readAccessorFloats(doc, view, binOffset, deltaIndex, 3);
							if (raw) {
								deltas = new Float32Array(raw.length);
								for (let i = 0; i < raw.length; i += 3) {
									const d = transformedDirection(world, raw[i], raw[i + 1], raw[i + 2]);
									deltas[i] = d[0];
									deltas[i + 1] = d[1];
									deltas[i + 2] = d[2];
								}
							}
						}
						morphs.push({ deltas, channel: morphChannel(names[targetIndex] ?? "") });
					});
				}
				const material =
					primitive.material !== undefined ? doc.materials?.[primitive.material] : undefined;
				const factor = material?.pbrMetallicRoughness?.baseColorFactor;
				const baseColor: [number, number, number, number] =
					Array.isArray(factor) && factor.length >= 3
						? [factor[0] ?? 1, factor[1] ?? 1, factor[2] ?? 1, factor[3] ?? 1]
						: [1, 1, 1, 1];
				const alphaCutoff = material?.alphaMode === "MASK" ? (material.alphaCutoff ?? 0.5) : null;
				const textureIndex = material?.pbrMetallicRoughness?.baseColorTexture?.index;
				const textureSource =
					textureIndex !== undefined ? (doc.textures?.[textureIndex]?.source ?? null) : null;
				out.push({
					positions,
					normals,
					uvs,
					colors,
					indices,
					morphs,
					baseColor,
					alphaCutoff,
					textureSource,
					texture: null,
				});
			}
		}
		for (const child of node.children ?? []) visit(child, world);
	};
	const roots = doc.scenes?.[doc.scene ?? 0]?.nodes;
	if (Array.isArray(roots) && roots.length > 0) {
		for (const root of roots) visit(root, identity());
	} else {
		for (let i = 0; i < (doc.nodes?.length ?? 0); i++) visit(i, identity());
	}
	return out;
}

function normalizeModel(primitives: AvatarGlbPrimitive[]): AvatarGlbModel | null {
	if (primitives.length === 0) return null;
	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let minZ = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	let maxZ = Number.NEGATIVE_INFINITY;
	for (const primitive of primitives) {
		for (let i = 0; i < primitive.positions.length; i += 3) {
			const x = primitive.positions[i];
			const y = primitive.positions[i + 1];
			const z = primitive.positions[i + 2];
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			minZ = Math.min(minZ, z);
			maxX = Math.max(maxX, x);
			maxY = Math.max(maxY, y);
			maxZ = Math.max(maxZ, z);
		}
	}
	const height = Math.max(maxY - minY, 1e-4);
	const scale = 1 / height;
	const cx = (minX + maxX) * 0.5;
	const cy = (minY + maxY) * 0.5;
	const cz = (minZ + maxZ) * 0.5;
	for (const primitive of primitives) {
		for (let i = 0; i < primitive.positions.length; i += 3) {
			primitive.positions[i] = (primitive.positions[i] - cx) * scale;
			primitive.positions[i + 1] = (primitive.positions[i + 1] - cy) * scale;
			primitive.positions[i + 2] = (primitive.positions[i + 2] - cz) * scale;
		}
		for (const morph of primitive.morphs) {
			for (let i = 0; i < morph.deltas.length; i++) morph.deltas[i] *= scale;
		}
	}
	return { primitives, images: [] };
}

function readImages(doc: GltfDocument, view: DataView, binOffset: number): AvatarGlbImage[] {
	const out: AvatarGlbImage[] = [];
	for (const image of doc.images ?? []) {
		const bufferView =
			image.bufferView !== undefined ? doc.bufferViews?.[image.bufferView] : undefined;
		if (!bufferView) continue;
		const start = binOffset + (bufferView.byteOffset ?? 0);
		const end = Math.min(start + bufferView.byteLength, binOffset + view.byteLength);
		if (start < 0 || end <= start) continue;
		out.push({
			bytes: new Uint8Array(view.buffer, view.byteOffset + start, end - start),
			mimeType: image.mimeType ?? "image/png",
		});
	}
	return out;
}

export function parseAvatarGlb(buffer: ArrayBuffer): AvatarGlbModel | null {
	if (buffer.byteLength < 20) return null;
	const view = new DataView(buffer);
	if (view.getUint32(0, true) !== 0x46546c67) return null;
	if (view.getUint32(4, true) !== 2) return null;
	let offset = 12;
	let doc: GltfDocument | null = null;
	let binOffset = 0;
	while (offset + 8 <= buffer.byteLength) {
		const length = view.getUint32(offset, true);
		const type = view.getUint32(offset + 4, true);
		offset += 8;
		if (offset + length > buffer.byteLength) break;
		if (type === 0x4e4f534a) {
			try {
				doc = JSON.parse(
					new TextDecoder().decode(new Uint8Array(buffer, offset, length)),
				) as GltfDocument;
			} catch {
				return null;
			}
		} else if (type === 0x004e4942) {
			binOffset = offset;
		}
		offset += length;
	}
	if (!doc || binOffset === 0) return null;
	const model = normalizeModel(readPrimitives(doc, view, binOffset));
	if (!model) return null;
	model.images = readImages(doc, view, binOffset);
	return model;
}

/** Decode an 8-bit non-interlaced PNG (gray, RGB, gray+alpha or RGBA) into straight RGBA. */
export async function decodePngRgba(
	bytes: Uint8Array,
): Promise<{ width: number; height: number; data: Uint8ClampedArray } | null> {
	const signature = [137, 80, 78, 71, 13, 10, 26, 10];
	if (bytes.length < 33) return null;
	for (let i = 0; i < signature.length; i++) if (bytes[i] !== signature[i]) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 8;
	let width = 0;
	let height = 0;
	let channels = 0;
	const idat: Uint8Array[] = [];
	let total = 0;
	while (offset + 12 <= bytes.length) {
		const length = view.getUint32(offset, false);
		const type = String.fromCharCode(
			bytes[offset + 4],
			bytes[offset + 5],
			bytes[offset + 6],
			bytes[offset + 7],
		);
		const start = offset + 8;
		const end = start + length;
		if (end + 4 > bytes.length) return null;
		if (type === "IHDR") {
			width = view.getUint32(start, false);
			height = view.getUint32(start + 4, false);
			const bitDepth = bytes[start + 8];
			const colorType = bytes[start + 9];
			const compression = bytes[start + 10];
			const filter = bytes[start + 11];
			const interlace = bytes[start + 12];
			if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) return null;
			channels =
				colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
			if (channels === 0 || width === 0 || height === 0) return null;
		} else if (type === "IDAT") {
			const chunk = bytes.subarray(start, end);
			idat.push(chunk);
			total += chunk.length;
		} else if (type === "IEND") {
			break;
		}
		offset = end + 4;
	}
	if (!width || !height || !channels || total === 0) return null;
	const compressed = new Uint8Array(total);
	let at = 0;
	for (const chunk of idat) {
		compressed.set(chunk, at);
		at += chunk.length;
	}
	let inflated: Uint8Array;
	try {
		const stream = new Blob([compressed as BlobPart])
			.stream()
			.pipeThrough(new DecompressionStream("deflate"));
		inflated = new Uint8Array(await new Response(stream).arrayBuffer());
	} catch {
		return null;
	}
	const stride = width * channels;
	if (inflated.length < (stride + 1) * height) return null;
	// Undo the per-scanline filters in place.
	const paeth = (a: number, b: number, c: number) => {
		const p = a + b - c;
		const pa = Math.abs(p - a);
		const pb = Math.abs(p - b);
		const pc = Math.abs(p - c);
		return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
	};
	let prev = new Uint8Array(stride);
	let cur = new Uint8Array(stride);
	const decoded = new Uint8Array(stride * height);
	for (let y = 0; y < height; y++) {
		const rowStart = y * (stride + 1);
		const filter = inflated[rowStart];
		for (let x = 0; x < stride; x++) {
			const value = inflated[rowStart + 1 + x];
			const left = x >= channels ? cur[x - channels] : 0;
			const up = y > 0 ? prev[x] : 0;
			const upLeft = y > 0 && x >= channels ? prev[x - channels] : 0;
			let restored: number;
			if (filter === 1) restored = value + left;
			else if (filter === 2) restored = value + up;
			else if (filter === 3) restored = value + ((left + up) >> 1);
			else if (filter === 4) restored = value + paeth(left, up, upLeft);
			else restored = value;
			cur[x] = restored & 0xff;
		}
		decoded.set(cur, y * stride);
		const swap = prev;
		prev = cur;
		cur = swap;
	}
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0, p = 0; i < width * height; i++, p += channels) {
		if (channels === 4) {
			data[i * 4] = decoded[p];
			data[i * 4 + 1] = decoded[p + 1];
			data[i * 4 + 2] = decoded[p + 2];
			data[i * 4 + 3] = decoded[p + 3];
		} else if (channels === 3) {
			data[i * 4] = decoded[p];
			data[i * 4 + 1] = decoded[p + 1];
			data[i * 4 + 2] = decoded[p + 2];
			data[i * 4 + 3] = 255;
		} else if (channels === 2) {
			data[i * 4] = decoded[p];
			data[i * 4 + 1] = decoded[p];
			data[i * 4 + 2] = decoded[p];
			data[i * 4 + 3] = decoded[p + 1];
		} else {
			data[i * 4] = decoded[p];
			data[i * 4 + 1] = decoded[p];
			data[i * 4 + 2] = decoded[p];
			data[i * 4 + 3] = 255;
		}
	}
	return { width, height, data };
}

/** Decode embedded PNG textures and attach them to the primitives that reference them. */
export async function decodeAvatarGlbTextures(model: AvatarGlbModel): Promise<AvatarGlbModel> {
	const decoded = new Map<number, AvatarGlbTexture | null>();
	for (const primitive of model.primitives) {
		const source = primitive.textureSource;
		if (source === null || source === undefined) continue;
		if (!decoded.has(source)) {
			const image = model.images[source];
			const texture = image ? await decodePngRgba(image.bytes) : null;
			decoded.set(source, texture);
		}
		primitive.texture = decoded.get(source) ?? null;
	}
	return model;
}

function sampleTexture(
	tex: AvatarGlbTexture,
	u: number,
	v: number,
): [number, number, number, number] {
	const w = Math.max(1, tex.width);
	const h = Math.max(1, tex.height);
	const wrap = (value: number) => value - Math.floor(value);
	const x = Math.min(Math.max(wrap(u) * (w - 1), 0), w - 1);
	const y = Math.min(Math.max(wrap(v) * (h - 1), 0), h - 1);
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const x1 = Math.min(x0 + 1, w - 1);
	const y1 = Math.min(y0 + 1, h - 1);
	const fx = x - x0;
	const fy = y - y0;
	const data = tex.data;
	const out: [number, number, number, number] = [0, 0, 0, 0];
	for (let c = 0; c < 4; c++) {
		const at = (px: number, py: number) => data[(py * w + px) * 4 + c] / 255;
		const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
		const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
		out[c] = top * (1 - fy) + bottom * fy;
	}
	return out;
}

const normalize3 = (v: [number, number, number]): [number, number, number] => {
	const len = Math.hypot(v[0], v[1], v[2]) || 1;
	return [v[0] / len, v[1] / len, v[2] / len];
};

const LIGHT = normalize3([-0.35, 0.55, 0.76]);
const VIEW_FILL = normalize3([0.4, 0.2, 0.85]);

/** Rasterize the normalized model into a straight-alpha RGBA frame, like `AvatarModel::render_rgba`. */
export function renderAvatarGlbFrame(
	model: AvatarGlbModel,
	width: number,
	height: number,
	pose: AvatarRenderPose = {},
): Uint8ClampedArray {
	const pixels = new Uint8ClampedArray(width * height * 4);
	if (width <= 0 || height <= 0) return pixels;
	const zbuf = new Float32Array(width * height);
	zbuf.fill(Number.NEGATIVE_INFINITY);
	const clamp = (v: number, min: number, max: number) =>
		Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
	const yaw = clamp((pose.yaw ?? 0) * 1.15, -0.9, 0.9);
	const pitch = clamp(pose.pitch ?? 0, -0.7, 0.7);
	const roll = clamp(pose.roll ?? 0, -0.8, 0.8);
	const cy = Math.cos(yaw);
	const sy = Math.sin(yaw);
	const cp = Math.cos(pitch);
	const sp = Math.sin(pitch);
	const cr = Math.cos(roll);
	const sr = Math.sin(roll);
	const rotate = (p: [number, number, number]): [number, number, number] => {
		const x1 = p[0] * cy + p[2] * sy;
		const y1 = p[1];
		const z1 = -p[0] * sy + p[2] * cy;
		const y2 = y1 * cp - z1 * sp;
		const z2 = y1 * sp + z1 * cp;
		return [x1 * cr - y2 * sr, x1 * sr + y2 * cr, z2];
	};
	const pxScale = Math.min(width, height) * 0.9;
	const cxPx = width * 0.5;
	const cyPx = height * 0.5;
	const weightsFor = (poseValue: AvatarRenderPose): Record<AvatarMorphChannel, number> => ({
		blink: clampN(poseValue.blink),
		mouth: clampN(poseValue.mouth),
		smile: clampN(poseValue.smile),
		unknown: 0,
	});
	const weights = weightsFor(pose);

	for (const primitive of model.primitives) {
		const vcount = primitive.positions.length / 3;
		if (vcount === 0 || primitive.indices.length < 3) continue;
		const screen = new Float32Array(vcount * 3);
		const worldN = new Float32Array(vcount * 3);
		const screenUv = primitive.uvs ? new Float32Array(vcount * 2) : null;
		for (let vi = 0; vi < vcount; vi++) {
			let px = primitive.positions[vi * 3];
			let py = primitive.positions[vi * 3 + 1];
			let pz = primitive.positions[vi * 3 + 2];
			for (const morph of primitive.morphs) {
				const w = weights[morph.channel];
				if (w <= 0) continue;
				const d = morph.deltas;
				if (vi * 3 + 2 < d.length) {
					px += d[vi * 3] * w;
					py += d[vi * 3 + 1] * w;
					pz += d[vi * 3 + 2] * w;
				}
			}
			const r = rotate([px, py, pz]);
			screen[vi * 3] = cxPx + r[0] * pxScale;
			screen[vi * 3 + 1] = cyPx - r[1] * pxScale;
			screen[vi * 3 + 2] = r[2];
			if (primitive.normals) {
				const n = rotate([
					primitive.normals[vi * 3],
					primitive.normals[vi * 3 + 1],
					primitive.normals[vi * 3 + 2],
				]);
				worldN[vi * 3] = n[0];
				worldN[vi * 3 + 1] = n[1];
				worldN[vi * 3 + 2] = n[2];
			}
			if (screenUv && primitive.uvs) {
				screenUv[vi * 2] = primitive.uvs[vi * 2];
				screenUv[vi * 2 + 1] = primitive.uvs[vi * 2 + 1];
			}
		}
		const [br, bg, bb, ba] = primitive.baseColor;
		for (let t = 0; t < primitive.indices.length; t += 3) {
			const i0 = primitive.indices[t];
			const i1 = primitive.indices[t + 1];
			const i2 = primitive.indices[t + 2];
			if (i0 >= vcount || i1 >= vcount || i2 >= vcount) continue;
			const ax = screen[i0 * 3];
			const ay = screen[i0 * 3 + 1];
			const az = screen[i0 * 3 + 2];
			const bx = screen[i1 * 3];
			const by = screen[i1 * 3 + 1];
			const bz = screen[i1 * 3 + 2];
			const cx = screen[i2 * 3];
			const cyy = screen[i2 * 3 + 1];
			const cz = screen[i2 * 3 + 2];
			const area = (bx - ax) * (cyy - ay) - (by - ay) * (cx - ax);
			if (Math.abs(area) < 1e-4) continue;
			const minx = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
			const maxx = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
			const miny = Math.max(0, Math.floor(Math.min(ay, by, cyy)));
			const maxy = Math.min(height - 1, Math.ceil(Math.max(ay, by, cyy)));
			if (minx > maxx || miny > maxy) continue;
			// Face normal fallback when the mesh has no NORMAL attribute.
			const faceN = normalize3([
				(by - ay) * (cz - az) - (bz - az) * (cyy - ay),
				(bz - az) * (cx - ax) - (bx - ax) * (cz - az),
				(bx - ax) * (cyy - ay) - (by - ay) * (cx - ax),
			]);
			for (let y = miny; y <= maxy; y++) {
				const py = y + 0.5;
				for (let x = minx; x <= maxx; x++) {
					const px = x + 0.5;
					const w0 = ((bx - px) * (cyy - py) - (by - py) * (cx - px)) / area;
					const w1 = ((cx - px) * (ay - py) - (cyy - py) * (ax - px)) / area;
					const w2 = 1 - w0 - w1;
					if (w0 < -0.0001 || w1 < -0.0001 || w2 < -0.0001) continue;
					const z = az * w0 + bz * w1 + cz * w2;
					const idx = y * width + x;
					if (z <= zbuf[idx]) continue;
					let cr0 = br;
					let cg0 = bg;
					let cb0 = bb;
					let ca0 = ba;
					if (primitive.texture && screenUv) {
						const u = screenUv[i0 * 2] * w0 + screenUv[i1 * 2] * w1 + screenUv[i2 * 2] * w2;
						const v =
							screenUv[i0 * 2 + 1] * w0 + screenUv[i1 * 2 + 1] * w1 + screenUv[i2 * 2 + 1] * w2;
						const texel = sampleTexture(primitive.texture, u, v);
						cr0 *= texel[0];
						cg0 *= texel[1];
						cb0 *= texel[2];
						ca0 *= texel[3];
					}
					if (primitive.colors) {
						const c0 = i0 * 4;
						const c1 = i1 * 4;
						const c2 = i2 * 4;
						cr0 *=
							primitive.colors[c0] * w0 + primitive.colors[c1] * w1 + primitive.colors[c2] * w2;
						cg0 *=
							primitive.colors[c0 + 1] * w0 +
							primitive.colors[c1 + 1] * w1 +
							primitive.colors[c2 + 1] * w2;
						cb0 *=
							primitive.colors[c0 + 2] * w0 +
							primitive.colors[c1 + 2] * w1 +
							primitive.colors[c2 + 2] * w2;
						ca0 *=
							primitive.colors[c0 + 3] * w0 +
							primitive.colors[c1 + 3] * w1 +
							primitive.colors[c2 + 3] * w2;
					}
					if (primitive.alphaCutoff !== null && ca0 < primitive.alphaCutoff) continue;
					if (ca0 <= 0.01) continue;
					let n: [number, number, number];
					if (primitive.normals) {
						const n0x = worldN[i0 * 3] * w0 + worldN[i1 * 3] * w1 + worldN[i2 * 3] * w2;
						const n0y = worldN[i0 * 3 + 1] * w0 + worldN[i1 * 3 + 1] * w1 + worldN[i2 * 3 + 1] * w2;
						const n0z = worldN[i0 * 3 + 2] * w0 + worldN[i1 * 3 + 2] * w1 + worldN[i2 * 3 + 2] * w2;
						n = normalize3([n0x, n0y, n0z]);
					} else {
						n = faceN;
					}
					const oriented: [number, number, number] = n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
					const diff = Math.max(
						0,
						oriented[0] * LIGHT[0] + oriented[1] * LIGHT[1] + oriented[2] * LIGHT[2],
					);
					const fill = Math.max(
						0,
						oriented[0] * VIEW_FILL[0] + oriented[1] * VIEW_FILL[1] + oriented[2] * VIEW_FILL[2],
					);
					const shade = 0.42 + 0.52 * diff + 0.16 * fill;
					zbuf[idx] = z;
					pixels[idx * 4] = clampByte(cr0 * shade * 255);
					pixels[idx * 4 + 1] = clampByte(cg0 * shade * 255);
					pixels[idx * 4 + 2] = clampByte(cb0 * shade * 255);
					pixels[idx * 4 + 3] = clampByte(ca0 * 255);
				}
			}
		}
	}
	return pixels;
}

function clampN(value: number | undefined): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.min(1, Math.max(0, value));
}

function clampByte(value: number): number {
	return Math.min(255, Math.max(0, Math.round(value)));
}
