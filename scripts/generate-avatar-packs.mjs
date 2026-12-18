#!/usr/bin/env node
// Regenerates the built-in avatar GLB packs under public/avatars/ from the original
// card art in scripts/avatar-art/ (drawn by scripts/generate-avatar-art.swift).
//
// Each pack is a textured portrait card (1024×1024 pixels of a 1024×1152 atlas) plus
// two morph overlay meshes:
//   - eyelids: collapsed above the eyes at rest, grow over them on eyeBlink
//   - mouth:   collapsed at the top of the lips at rest, grows over them on jawOpen
// The portrait card itself also carries a subtle mouthSmile warp.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "public", "avatars");
const ART_DIR = path.join(__dirname, "avatar-art");

const ART_W = 1024;
const ART_H = 1024;
const TEX_W = 1024;
const TEX_H = 1152;
const Z_OVERLAY = 0.002;

class GlbBuilder {
	constructor() {
		this.chunks = [];
		this.byteLength = 0;
		this.bufferViews = [];
		this.accessors = [];
	}
	addView(buf, target) {
		const pad = (4 - (this.byteLength % 4)) % 4;
		if (pad) {
			this.chunks.push(Buffer.alloc(pad));
			this.byteLength += pad;
		}
		const byteOffset = this.byteLength;
		this.bufferViews.push({
			buffer: 0,
			byteOffset,
			byteLength: buf.length,
			...(target ? { target } : {}),
		});
		this.chunks.push(buf);
		this.byteLength += buf.length;
		return this.bufferViews.length - 1;
	}
	addFloats(values, comps, target) {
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
		const array = Uint16Array.from(indices);
		const view = this.addView(Buffer.from(array.buffer, array.byteOffset, array.byteLength), 34963);
		this.accessors.push({
			bufferView: view,
			componentType: 5123,
			count: indices.length,
			type: "SCALAR",
		});
		return this.accessors.length - 1;
	}
	addPrimitive(builder, geometry, material) {
		const attributes = {
			POSITION: builder.addFloats(geometry.positions, 3, 34962),
			NORMAL: builder.addFloats(geometry.normals, 3, 34962),
			TEXCOORD_0: builder.addFloats(geometry.uvs, 2, 34962),
		};
		const primitive = {
			attributes,
			indices: builder.addIndices(geometry.indices),
			material,
		};
		if (geometry.targets?.length) {
			primitive.targets = geometry.targets.map((target) => ({
				POSITION: builder.addFloats(target, 3, 34962),
			}));
		}
		return primitive;
	}
}

function buildPortraitCard() {
	const NX = 40;
	const NY = 40;
	const positions = [];
	const normals = [];
	const uvs = [];
	const smile = [];
	const indices = [];
	for (let j = 0; j <= NY; j++) {
		const y = 0.5 - j / NY;
		for (let i = 0; i <= NX; i++) {
			const x = -0.5 + i / NX;
			positions.push(x, y, 0);
			normals.push(0, 0, 1);
			uvs.push(x + 0.5, ((0.5 - y) * ART_H) / TEX_H);
			// Subtle smile: lift and pull out the mouth corners, cheeks follow a little.
			const px = 512 + x * ART_W;
			const py = 512 - y * ART_W;
			const dR = Math.hypot(px - 584, py - 648);
			const dL = Math.hypot(px - 440, py - 648);
			const wR = Math.exp(-(dR * dR) / (2 * 36 * 36));
			const wL = Math.exp(-(dL * dL) / (2 * 36 * 36));
			const outward = (wR - wL) * 10;
			const lift = Math.max(wR, wL) * 8 + wR * wL * 2;
			smile.push(outward / ART_W, lift / ART_W, 0);
		}
	}
	for (let j = 0; j < NY; j++) {
		for (let i = 0; i < NX; i++) {
			const a = j * (NX + 1) + i;
			const b = a + 1;
			const c = a + NX + 1;
			const d = c + 1;
			indices.push(a, c, b, b, c, d);
		}
	}
	return {
		positions,
		normals,
		uvs,
		indices,
		targets: [smile],
	};
}

function buildEyelids() {
	const positions = [];
	const normals = [];
	const uvs = [];
	const deltas = [];
	const indices = [];
	const N = 24;
	const segments = 2; // left and right eye
	for (let eye = 0; eye < segments; eye++) {
		const side = eye === 0 ? -1 : 1;
		const cx = (512 + side * 100 - 512) / ART_W;
		const cy = (512 - 470) / ART_W;
		const rx = 92 / ART_W;
		const ry = 76 / ART_W;
		const anchorX = (512 + side * 100 - 512) / ART_W;
		const anchorY = (512 - 394) / ART_W;
		const base = positions.length / 3;
		const centerU = 106 / TEX_W;
		const centerV = 1084 / TEX_H;
		positions.push(anchorX, anchorY, Z_OVERLAY);
		normals.push(0, 0, 1);
		uvs.push(centerU, centerV);
		deltas.push(cx - anchorX, cy - anchorY, 0);
		for (let k = 0; k < N; k++) {
			const theta = (k / N) * Math.PI * 2;
			const c = Math.cos(theta);
			const s = Math.sin(theta);
			const tx = cx + c * rx;
			const ty = cy + s * ry;
			positions.push(anchorX, anchorY, Z_OVERLAY);
			normals.push(0, 0, 1);
			uvs.push((106 + c * 46) / TEX_W, (1084 - s * 32) / TEX_H);
			deltas.push(tx - anchorX, ty - anchorY, 0);
			const next = base + 1 + ((k + 1) % N);
			indices.push(base, base + 1 + k, next);
		}
	}
	return {
		positions,
		normals,
		uvs,
		indices,
		targets: [deltas],
	};
}

function buildMouthOpen() {
	// The open-mouth sprite sits behind the opaque portrait card until `jawOpen` passes
	// ~0.2, then steps in front. This keeps the closed baked lips intact at rest and
	// snaps a full mouth cavity in and out with speech instead of growing a tiny
	// second mouth inside the lips.
	const positions = [];
	const normals = [];
	const uvs = [];
	const deltas = [];
	const corners = [
		[-90 / ART_W, -108 / ART_W, 200 / TEX_W, 1020 / TEX_H],
		[90 / ART_W, -108 / ART_W, 380 / TEX_W, 1020 / TEX_H],
		[90 / ART_W, -236 / ART_W, 380 / TEX_W, 1148 / TEX_H],
		[-90 / ART_W, -236 / ART_W, 200 / TEX_W, 1148 / TEX_H],
	];
	for (const [x, y, u, v] of corners) {
		positions.push(x, y, -0.0005);
		normals.push(0, 0, 1);
		uvs.push(u, v);
		deltas.push(0, 0, 0.0025);
	}
	return {
		positions,
		normals,
		uvs,
		indices: [0, 2, 1, 0, 3, 2],
		targets: [deltas],
	};
}

function buildPack(pngBytes) {
	const builder = new GlbBuilder();
	const pngView = builder.addView(pngBytes);
	const cardPrimitive = builder.addPrimitive(builder, buildPortraitCard(), 0);
	const lidPrimitive = builder.addPrimitive(builder, buildEyelids(), 0);
	const mouthPrimitive = builder.addPrimitive(builder, buildMouthOpen(), 0);

	const json = {
		asset: { version: "2.0", generator: "OpenScreen avatar card generator" },
		scene: 0,
		scenes: [{ nodes: [0, 1, 2] }],
		nodes: [
			{ name: "portrait", mesh: 0 },
			{ name: "eyelids", mesh: 1 },
			{ name: "mouth", mesh: 2 },
		],
		meshes: [
			{
				name: "portrait",
				primitives: [cardPrimitive],
				extras: { targetNames: ["mouthSmile"] },
			},
			{
				name: "eyelids",
				primitives: [lidPrimitive],
				extras: { targetNames: ["eyeBlink"] },
			},
			{
				name: "mouth",
				primitives: [mouthPrimitive],
				extras: { targetNames: ["jawOpen"] },
			},
		],
		materials: [
			{
				name: "portrait",
				pbrMetallicRoughness: {
					baseColorTexture: { index: 0 },
					baseColorFactor: [1, 1, 1, 1],
					metallicFactor: 0,
					roughnessFactor: 1,
				},
				alphaMode: "MASK",
				alphaCutoff: 0.35,
			},
		],
		textures: [{ sampler: 0, source: 0 }],
		images: [{ bufferView: pngView, mimeType: "image/png" }],
		samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }],
		accessors: builder.accessors,
		bufferViews: builder.bufferViews,
		buffers: [{ byteLength: builder.byteLength }],
	};

	const bin = Buffer.concat(builder.chunks);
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
	{ file: "original-amber.glb", art: "aurora.png" },
	{ file: "original-sage.glb", art: "atlas.png" },
];

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const pack of packs) {
	const png = fs.readFileSync(path.join(ART_DIR, pack.art));
	const target = path.join(OUT_DIR, pack.file);
	fs.writeFileSync(target, buildPack(png));
	console.log("wrote", path.relative(process.cwd(), target), fs.statSync(target).size, "bytes");
}
