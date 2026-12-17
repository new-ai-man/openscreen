#!/usr/bin/env node
// Generates the built-in original GLB avatar packs under public/avatars/.
// Each pack is a low-poly stylised head + shoulders with morph targets named
// eyeBlink / jawOpen / mouthSmile that the compositor's face tracking drives.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "public", "avatars");

class GlbBuilder {
	constructor() {
		this.bin = [];
		this.byteLength = 0;
		this.bufferViews = [];
		this.accessors = [];
	}
	pad4() {
		const pad = (4 - (this.byteLength % 4)) % 4;
		if (pad) {
			this.bin.push(Buffer.alloc(pad));
			this.byteLength += pad;
		}
	}
	addView(buf, target) {
		this.pad4();
		const view = { buffer: 0, byteOffset: this.byteLength, byteLength: buf.length };
		if (target) view.target = target;
		this.bin.push(buf);
		this.byteLength += buf.length;
		this.bufferViews.push(view);
		return this.bufferViews.length - 1;
	}
	addFloatAccessor(values, comps, target) {
		const array = new Float32Array(values);
		const view = this.addView(
			Buffer.from(array.buffer, array.byteOffset, array.byteLength),
			target,
		);
		const count = values.length / comps;
		const min = new Array(comps).fill(Number.POSITIVE_INFINITY);
		const max = new Array(comps).fill(Number.NEGATIVE_INFINITY);
		for (let i = 0; i < count; i++) {
			for (let c = 0; c < comps; c++) {
				const v = values[i * comps + c];
				if (v < min[c]) min[c] = v;
				if (v > max[c]) max[c] = v;
			}
		}
		this.accessors.push({
			bufferView: view,
			componentType: 5126,
			count,
			type: comps === 2 ? "VEC2" : comps === 3 ? "VEC3" : "VEC4",
			min,
			max,
		});
		return this.accessors.length - 1;
	}
	addIndices(indices) {
		const use32 = indices.some((i) => i > 65535);
		const array = use32 ? new Uint32Array(indices) : new Uint16Array(indices);
		const view = this.addView(Buffer.from(array.buffer, array.byteOffset, array.byteLength), 34963);
		this.accessors.push({
			bufferView: view,
			componentType: use32 ? 5125 : 5123,
			count: indices.length,
			type: "SCALAR",
		});
		return this.accessors.length - 1;
	}
	addPrimitive(builder, geometry, material, targetNames = []) {
		const attributes = {
			POSITION: builder.addFloatAccessor(geometry.positions, 3, 34962),
			NORMAL: builder.addFloatAccessor(geometry.normals, 3, 34962),
		};
		const primitive = {
			attributes,
			indices: builder.addIndices(geometry.indices),
			material,
		};
		if (geometry.targets?.length) {
			primitive.targets = geometry.targets.map((target) => ({
				POSITION: builder.addFloatAccessor(target.positions, 3, 34962),
			}));
		}
		return { primitive, targetNames };
	}
}

function norm([x, y, z]) {
	const len = Math.hypot(x, y, z) || 1;
	return [x / len, y / len, z / len];
}

function ellipsoid({
	center = [0, 0, 0],
	radii = [1, 1, 1],
	lat = 10,
	lon = 14,
	thetaMax = Math.PI,
}) {
	const positions = [];
	const normals = [];
	const indices = [];
	for (let i = 0; i <= lat; i++) {
		const theta = (i / lat) * thetaMax;
		const st = Math.sin(theta);
		const ct = Math.cos(theta);
		for (let j = 0; j <= lon; j++) {
			const phi = (j / lon) * Math.PI * 2;
			const ux = st * Math.cos(phi);
			const uy = ct;
			const uz = st * Math.sin(phi);
			positions.push(
				center[0] + ux * radii[0],
				center[1] + uy * radii[1],
				center[2] + uz * radii[2],
			);
			normals.push(...norm([ux / radii[0], uy / radii[1], uz / radii[2]]));
		}
	}
	for (let i = 0; i < lat; i++) {
		for (let j = 0; j < lon; j++) {
			const a = i * (lon + 1) + j;
			const b = a + lon + 1;
			indices.push(a, b, a + 1, a + 1, b, b + 1);
		}
	}
	return { positions, normals, indices };
}

function makeDeltas(geometry, fn) {
	const positions = [];
	for (let i = 0; i < geometry.positions.length; i += 3) {
		const p = [geometry.positions[i], geometry.positions[i + 1], geometry.positions[i + 2]];
		const d = fn(p);
		positions.push(d[0], d[1], d[2]);
	}
	return { positions };
}

function buildAvatar(palette) {
	const builder = new GlbBuilder();
	const materials = [
		{
			name: "skin",
			pbrMetallicRoughness: {
				baseColorFactor: palette.skin,
				metallicFactor: 0,
				roughnessFactor: 0.8,
			},
		},
		{
			name: "skinShade",
			pbrMetallicRoughness: {
				baseColorFactor: palette.skinShade,
				metallicFactor: 0,
				roughnessFactor: 0.8,
			},
		},
		{
			name: "hair",
			pbrMetallicRoughness: {
				baseColorFactor: palette.hair,
				metallicFactor: 0,
				roughnessFactor: 0.65,
			},
		},
		{
			name: "shirt",
			pbrMetallicRoughness: {
				baseColorFactor: palette.shirt,
				metallicFactor: 0,
				roughnessFactor: 0.9,
			},
		},
		{
			name: "white",
			pbrMetallicRoughness: {
				baseColorFactor: [0.97, 0.97, 0.95, 1],
				metallicFactor: 0,
				roughnessFactor: 0.6,
			},
		},
		{
			name: "dark",
			pbrMetallicRoughness: {
				baseColorFactor: [0.07, 0.08, 0.11, 1],
				metallicFactor: 0,
				roughnessFactor: 0.6,
			},
		},
	];

	const head = ellipsoid({ center: [0, 0, 0.02], radii: [0.34, 0.42, 0.35], lat: 16, lon: 20 });
	const bodyGeos = [
		{
			geometry: ellipsoid({
				center: [0, -1.0, -0.04],
				radii: [0.72, 0.56, 0.32],
				lat: 10,
				lon: 16,
			}),
			material: 3,
		},
		{
			geometry: ellipsoid({ center: [0, -0.5, 0], radii: [0.16, 0.2, 0.16], lat: 8, lon: 12 }),
			material: 0,
		},
		{ geometry: head, material: 0 },
		{
			geometry: ellipsoid({
				center: [0, -0.035, 0.345],
				radii: [0.042, 0.07, 0.045],
				lat: 7,
				lon: 10,
			}),
			material: 1,
		},
		{
			geometry: ellipsoid({
				center: [-0.345, 0, 0.02],
				radii: [0.055, 0.09, 0.04],
				lat: 7,
				lon: 10,
			}),
			material: 0,
		},
		{
			geometry: ellipsoid({
				center: [0.345, 0, 0.02],
				radii: [0.055, 0.09, 0.04],
				lat: 7,
				lon: 10,
			}),
			material: 0,
		},
		// hair cap + fringe
		{
			geometry: ellipsoid({
				center: [0, 0.05, 0.0],
				radii: [0.37, 0.45, 0.375],
				lat: 9,
				lon: 18,
				thetaMax: Math.PI * 0.58,
			}),
			material: 2,
		},
		{
			geometry: ellipsoid({
				center: [0, 0.245, 0.265],
				radii: [0.27, 0.095, 0.13],
				lat: 6,
				lon: 12,
			}),
			material: 2,
		},
		// eye whites, pupils, brows
		{
			geometry: ellipsoid({
				center: [-0.13, 0.06, 0.335],
				radii: [0.08, 0.06, 0.025],
				lat: 8,
				lon: 12,
			}),
			material: 4,
		},
		{
			geometry: ellipsoid({
				center: [0.13, 0.06, 0.335],
				radii: [0.08, 0.06, 0.025],
				lat: 8,
				lon: 12,
			}),
			material: 4,
		},
		{
			geometry: ellipsoid({
				center: [-0.13, 0.06, 0.36],
				radii: [0.032, 0.032, 0.012],
				lat: 7,
				lon: 10,
			}),
			material: 5,
		},
		{
			geometry: ellipsoid({
				center: [0.13, 0.06, 0.36],
				radii: [0.032, 0.032, 0.012],
				lat: 7,
				lon: 10,
			}),
			material: 5,
		},
		{
			geometry: ellipsoid({
				center: [-0.13, 0.168, 0.335],
				radii: [0.075, 0.016, 0.014],
				lat: 5,
				lon: 10,
			}),
			material: 2,
		},
		{
			geometry: ellipsoid({
				center: [0.13, 0.168, 0.335],
				radii: [0.075, 0.016, 0.014],
				lat: 5,
				lon: 10,
			}),
			material: 2,
		},
	];
	const bodyPrimitives = bodyGeos.map(({ geometry, material }) =>
		builder.addPrimitive(builder, geometry, material),
	);

	// Eyelids: at rest just above each eye; blink drops them over the whites.
	const leftLid = ellipsoid({
		center: [-0.13, 0.108, 0.35],
		radii: [0.088, 0.036, 0.026],
		lat: 6,
		lon: 12,
	});
	const rightLid = ellipsoid({
		center: [0.13, 0.108, 0.35],
		radii: [0.088, 0.036, 0.026],
		lat: 6,
		lon: 12,
	});
	const blinkDown = (geo) => ({ ...geo, targets: [makeDeltas(geo, () => [0, -0.095, 0])] });
	const lidPrimitives = [
		builder.addPrimitive(builder, blinkDown(leftLid), 0),
		builder.addPrimitive(builder, blinkDown(rightLid), 0),
	];

	// Mouth: dark ellipse. jawOpen stretches the lower half down; mouthSmile lifts the corners.
	const mouth = ellipsoid({
		center: [0, -0.17, 0.335],
		radii: [0.09, 0.028, 0.026],
		lat: 7,
		lon: 14,
	});
	const jaw = makeDeltas(mouth, (p) => [0, p[1] < -0.172 ? -0.075 : 0, 0]);
	const smile = makeDeltas(mouth, (p) => {
		const dx = p[0] - 0;
		const corner = Math.max(0, Math.abs(dx) / 0.09 - 0.35);
		return [Math.sign(dx) * corner * 0.018, corner * 0.032, 0];
	});
	const mouthWithTargets = { ...mouth, targets: [jaw, smile] };
	const mouthPrimitives = [
		builder.addPrimitive(builder, mouthWithTargets, 5, ["jawOpen", "mouthSmile"]),
	];

	const meshes = [
		{ name: "body", primitives: bodyPrimitives.map((p) => p.primitive) },
		{
			name: "eyelids",
			primitives: lidPrimitives.map((p) => p.primitive),
			extras: { targetNames: ["eyeBlink"] },
		},
		{
			name: "mouth",
			primitives: mouthPrimitives.map((p) => p.primitive),
			extras: { targetNames: ["jawOpen", "mouthSmile"] },
		},
	];

	const json = {
		asset: { version: "2.0", generator: "OpenScreen avatar pack generator" },
		scene: 0,
		scenes: [{ nodes: [0, 1, 2] }],
		nodes: [
			{ name: "body", mesh: 0 },
			{ name: "eyelids", mesh: 1 },
			{ name: "mouth", mesh: 2 },
		],
		meshes,
		materials,
		accessors: builder.accessors,
		bufferViews: builder.bufferViews,
		buffers: [{ byteLength: builder.byteLength }],
	};

	const bin = Buffer.concat(builder.bin);
	const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
	const jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
	const jsonPadded = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
	const header = Buffer.alloc(12);
	header.writeUInt32LE(0x46546c67, 0);
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(12 + 8 + jsonPadded.length + 8 + binPadded.length, 8);
	const jsonHeader = Buffer.alloc(8);
	jsonHeader.writeUInt32LE(jsonPadded.length, 0);
	jsonHeader.writeUInt32LE(0x4e4f534a, 4);
	const binHeader = Buffer.alloc(8);
	binHeader.writeUInt32LE(binPadded.length, 0);
	binHeader.writeUInt32LE(0x004e4942, 4);
	return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binPadded]);
}

const packs = [
	{
		file: "original-amber.glb",
		palette: {
			skin: [0.94, 0.74, 0.61, 1],
			skinShade: [0.86, 0.64, 0.52, 1],
			hair: [0.29, 0.17, 0.1, 1],
			shirt: [0.15, 0.44, 0.44, 1],
		},
	},
	{
		file: "original-sage.glb",
		palette: {
			skin: [0.82, 0.6, 0.47, 1],
			skinShade: [0.74, 0.52, 0.4, 1],
			hair: [0.08, 0.08, 0.1, 1],
			shirt: [0.36, 0.27, 0.55, 1],
		},
	},
];

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const pack of packs) {
	const target = path.join(OUT_DIR, pack.file);
	fs.writeFileSync(target, buildAvatar(pack.palette));
	console.log("wrote", path.relative(process.cwd(), target), fs.statSync(target).size, "bytes");
}
