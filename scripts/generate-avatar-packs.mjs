import { readFileSync, writeFileSync } from "node:fs";

// Converts a VRM avatar into a bust-only GLB avatar pack: faces +Z, lowers T-pose arms,
// crops to head and shoulders, and keeps blink / smile / jawOpen morph targets.
// Usage: node scripts/generate-avatar-packs.mjs <input.vrm> <output.glb> [cutY=1.10] [bodyX=0.27]
// The bundled packs come from VRoid Project sample avatars; see public/avatars/LICENSE.txt.
const [srcArg, outArg, cutYArg, bodyXArg] = process.argv.slice(2);
if (!srcArg || !outArg) {
	console.error(
		"Usage: node scripts/generate-avatar-packs.mjs <input.vrm> <output.glb> [cutY] [bodyX]",
	);
	process.exit(1);
}
const JOBS = [
	{ src: srcArg, out: outArg, cutY: Number(cutYArg ?? 1.1), bodyX: Number(bodyXArg ?? 0.27) },
];
const COMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const CTYPE = {
	5120: [1, "Int8"],
	5121: [1, "Uint8"],
	5122: [2, "Int16"],
	5123: [2, "Uint16"],
	5125: [4, "Uint32"],
	5126: [4, "Float32"],
};

function parseGlb(path) {
	const buf = readFileSync(path);
	if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not glb");
	const jsonLen = buf.readUInt32LE(12);
	const doc = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
	const binStart = 20 + jsonLen + 8;
	return { buf, doc, bin: buf.subarray(binStart) };
}

for (const job of JOBS) {
	const { doc, bin } = parseGlb(job.src);
	const readAcc = (idx) => {
		const a = doc.accessors[idx];
		const v = doc.bufferViews[a.bufferView];
		const comps = COMP[a.type];
		const [size, kind] = CTYPE[a.componentType];
		const stride = v.byteStride || size * comps;
		const base = (v.byteOffset || 0) + (a.byteOffset || 0);
		const out = new Array(a.count * comps);
		for (let i = 0; i < a.count; i++) {
			const row = base + i * stride;
			for (let c = 0; c < comps; c++) {
				const at = row + c * size;
				let val;
				if (kind === "Float32") val = bin.readFloatLE(at);
				else if (kind === "Uint32") val = bin.readUInt32LE(at);
				else if (kind === "Uint16") val = bin.readUInt16LE(at);
				else if (kind === "Int16") val = bin.readInt16LE(at);
				else if (kind === "Uint8") val = bin.readUInt8(at);
				else val = bin.readInt8(at);
				if (a.normalized) {
					if (kind === "Uint16") val /= 65535;
					else if (kind === "Uint8") val /= 255;
					else if (kind === "Int16") val = Math.max(val / 32767, -1);
				}
				out[i * comps + c] = val;
			}
		}
		return out;
	};

	// --- Pose the T-pose arms down before cropping, by rotating each arm chain around its upper-arm joint.
	const M = {
		ident: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
		mul: (a, b) => {
			const o = new Array(16);
			for (let c = 0; c < 4; c++)
				for (let r = 0; r < 4; r++) {
					let v = 0;
					for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
					o[c * 4 + r] = v;
				}
			return o;
		},
		trs: (n) => {
			const t = n.translation || [0, 0, 0],
				q = n.rotation || [0, 0, 0, 1],
				s = n.scale || [1, 1, 1];
			const [x, y, z, w] = q;
			return [
				(1 - 2 * (y * y + z * z)) * s[0],
				2 * (x * y + z * w) * s[0],
				2 * (x * z - y * w) * s[0],
				0,
				2 * (x * y - z * w) * s[1],
				(1 - 2 * (x * x + z * z)) * s[1],
				2 * (y * z + x * w) * s[1],
				0,
				2 * (x * z + y * w) * s[2],
				2 * (y * z - x * w) * s[2],
				(1 - 2 * (x * x + y * y)) * s[2],
				0,
				t[0],
				t[1],
				t[2],
				1,
			];
		},
		point: (m, p) => [
			m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
			m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
			m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
		],
		rotZ: (ang, pivot) => {
			const c = Math.cos(ang),
				s = Math.sin(ang);
			// T(pivot) * Rz * T(-pivot)
			return [
				c,
				s,
				0,
				0,
				-s,
				c,
				0,
				0,
				0,
				0,
				1,
				0,
				pivot[0] - (c * pivot[0] - s * pivot[1]),
				pivot[1] - (s * pivot[0] + c * pivot[1]),
				pivot[2],
				1,
			];
		},
		rotDir: (ang, v) => {
			const c = Math.cos(ang),
				s = Math.sin(ang);
			return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
		},
	};
	const parentOf = new Array(doc.nodes.length).fill(-1);
	doc.nodes.forEach((n, i) => {
		for (const c of n.children || []) parentOf[c] = i;
	});
	const globalOf = new Array(doc.nodes.length);
	const globalBind = (i) => {
		if (globalOf[i]) return globalOf[i];
		const local = M.trs(doc.nodes[i]);
		globalOf[i] = parentOf[i] >= 0 ? M.mul(globalBind(parentOf[i]), local) : local;
		return globalOf[i];
	};
	const human = {};
	for (const hb of doc.extensions?.VRM?.humanoid?.humanBones || []) human[hb.bone] = hb.node;
	const armPose = {
		left: null,
		right: null,
		leftNode: human.leftUpperArm,
		rightNode: human.rightUpperArm,
	};
	for (const side of ["left", "right"]) {
		const node = human[`${side}UpperArm`];
		if (node === undefined) continue;
		const pivot = M.point(globalBind(node), [0, 0, 0]);
		const ang = (side === "left" ? 1 : -1) * ((75 * Math.PI) / 180);
		armPose[side] = { node, pivot, ang };
	}
	const isUnder = (i, ancestor) => {
		let p = i;
		while (p >= 0) {
			if (p === ancestor) return true;
			p = parentOf[p];
		}
		return false;
	};
	const skinForMeshNode = (meshNode) => {
		if (meshNode.skin === undefined) return null;
		const skin = doc.skins[meshNode.skin];
		return { joints: skin.joints, ibm: skin.inverseBindMatrices };
	};

	const chunks = [];
	let byteLength = 0;
	const views = [];
	const accessors = [];
	const addView = (data, target) => {
		const pad = (4 - (byteLength % 4)) % 4;
		if (pad) {
			chunks.push(Buffer.alloc(pad));
			byteLength += pad;
		}
		const view = { buffer: 0, byteOffset: byteLength, byteLength: data.length };
		if (target) view.target = target;
		views.push(view);
		chunks.push(data);
		byteLength += data.length;
		return views.length - 1;
	};
	const addAccessor = (view, componentType, count, type, extra = {}) => {
		accessors.push({ bufferView: view, componentType, count, type, ...extra });
		return accessors.length - 1;
	};
	const numToBuf = (arr, kind) => {
		const [size] = CTYPE[kind];
		const b = Buffer.alloc(arr.length * size);
		for (let i = 0; i < arr.length; i++) {
			if (kind === 5126) b.writeFloatLE(arr[i], i * size);
			else if (kind === 5125) b.writeUInt32LE(arr[i], i * size);
			else if (kind === 5123) b.writeUInt16LE(arr[i], i * size);
			else if (kind === 5121) b.writeUInt8(arr[i], i * size);
			else throw new Error("kind " + kind);
		}
		return b;
	};

	const materials = [],
		textures = [],
		images = [],
		samplers = [];
	const matMap = new Map(),
		texMap = new Map(),
		imgMap = new Map(),
		samplerMap = new Map();
	const mapMaterial = (mi) => {
		if (matMap.has(mi)) return matMap.get(mi);
		const sm = doc.materials[mi];
		const out = {
			name: sm.name,
			pbrMetallicRoughness: {
				baseColorFactor: [1, 1, 1, 1],
				metallicFactor: 0,
				roughnessFactor: 1,
			},
		};
		if (sm.alphaMode) out.alphaMode = sm.alphaMode;
		if (sm.alphaCutoff !== undefined) out.alphaCutoff = sm.alphaCutoff;
		if (sm.doubleSided !== undefined) out.doubleSided = sm.doubleSided;
		// Force face texture alpha layers to a mask so the straight-alpha renderers don't punch skin holes.
		if (out.alphaMode === "BLEND" && out.name && out.name.includes("_Face")) {
			out.alphaMode = "MASK";
			out.alphaCutoff = 0.12;
		}
		const st = sm.pbrMetallicRoughness?.baseColorTexture;
		if (st) {
			const mi2 = doc.textures[st.index].source;
			let ni = texMap.get(st.index);
			if (ni === undefined) {
				let niImg = imgMap.get(mi2);
				if (niImg === undefined) {
					const simg = doc.images[mi2];
					const sv = doc.bufferViews[simg.bufferView];
					const bytes = Buffer.from(
						bin.subarray(sv.byteOffset || 0, (sv.byteOffset || 0) + sv.byteLength),
					);
					const nv = addView(bytes);
					images.push({ bufferView: nv, mimeType: simg.mimeType || "image/png" });
					niImg = images.length - 1;
					imgMap.set(mi2, niImg);
				}
				const stex = doc.textures[st.index];
				let ns = 0;
				if (stex.sampler !== undefined) {
					if (!samplerMap.has(stex.sampler)) {
						samplers.push(doc.samplers[stex.sampler]);
						samplerMap.set(stex.sampler, samplers.length - 1);
					}
					ns = samplerMap.get(stex.sampler);
				} else if (samplers.length === 0) {
					samplers.push({ magFilter: 9729, minFilter: 9729, wrapS: 10471, wrapT: 10471 });
				}
				textures.push({ sampler: ns, source: niImg });
				ni = textures.length - 1;
				texMap.set(st.index, ni);
			}
			out.pbrMetallicRoughness.baseColorTexture = { index: ni };
		}
		materials.push(out);
		const idx = materials.length - 1;
		matMap.set(mi, idx);
		return idx;
	};

	const meshNodes = doc.nodes.map((n, i) => ({ n, i })).filter((x) => x.n.mesh !== undefined);
	const outMeshes = [];
	const outNodes = [];
	for (const { n } of meshNodes) {
		const mesh = doc.meshes[n.mesh];
		const skin = skinForMeshNode(n);
		const isBody = mesh.name.startsWith("Body");
		const isHair = mesh.name.startsWith("Hair");
		const isFace = mesh.name.startsWith("Face");
		const keepTri = (meshName, positions, tri) => {
			for (let k = 0; k < 3; k++) {
				const vi = tri[k];
				const x = positions[vi * 3],
					y = positions[vi * 3 + 1];
				if (isHair) {
					if (y < job.cutY) return false;
				} else if (isBody) {
					if (y < job.cutY || y > 1.46 || Math.abs(x) > job.bodyX) return false;
				} else if (isFace) {
					if (y < job.cutY) return false;
				}
			}
			return true;
		};

		// Read base attributes once (all primitives in these meshes share the same POSITION accessor).
		const posIdx = mesh.primitives[0].attributes.POSITION;
		const positions = readAcc(posIdx);
		const vcount = positions.length / 3;
		let normalsRaw =
			mesh.primitives[0].attributes.NORMAL !== undefined
				? readAcc(mesh.primitives[0].attributes.NORMAL)
				: null;
		if (isBody && skin) {
			const jacc = doc.accessors[mesh.primitives[0].attributes.JOINTS_0];
			const wacc = doc.accessors[mesh.primitives[0].attributes.WEIGHTS_0];
			const joints = readAcc(mesh.primitives[0].attributes.JOINTS_0);
			const weights = readAcc(mesh.primitives[0].attributes.WEIGHTS_0);
			const jc = COMP[jacc.type],
				wc = COMP[wacc.type];
			for (let vi = 0; vi < vcount; vi++) {
				let nx = normalsRaw ? normalsRaw[vi * 3] : 0,
					ny = normalsRaw ? normalsRaw[vi * 3 + 1] : 0,
					nz = normalsRaw ? normalsRaw[vi * 3 + 2] : 0;
				let px = 0,
					py = 0,
					pz = 0,
					nX = 0,
					nY = 0,
					nZ = 0;
				for (let k = 0; k < jc; k++) {
					const w = weights[vi * wc + k];
					if (!w) continue;
					const jointNode = skin.joints[joints[vi * jc + k]];
					let armSide = null;
					if (armPose.left && isUnder(jointNode, armPose.left.node)) armSide = "left";
					else if (armPose.right && isUnder(jointNode, armPose.right.node)) armSide = "right";
					let x = positions[vi * 3],
						y = positions[vi * 3 + 1],
						z = positions[vi * 3 + 2];
					let vnx = nx,
						vny = ny,
						vnz = nz;
					if (armSide) {
						const ap = armPose[armSide];
						const q = M.point(M.rotZ(ap.ang, ap.pivot), [x, y, z]);
						x = q[0];
						y = q[1];
						z = q[2];
						const dn = M.rotDir(ap.ang, [vnx, vny, vnz]);
						vnx = dn[0];
						vny = dn[1];
						vnz = dn[2];
					}
					px += w * x;
					py += w * y;
					pz += w * z;
					nX += w * vnx;
					nY += w * vny;
					nZ += w * vnz;
				}
				positions[vi * 3] = px;
				positions[vi * 3 + 1] = py;
				positions[vi * 3 + 2] = pz;
				if (normalsRaw) {
					normalsRaw[vi * 3] = nX;
					normalsRaw[vi * 3 + 1] = nY;
					normalsRaw[vi * 3 + 2] = nZ;
				}
			}
		}
		const primSrc = mesh.primitives.map((p) => {
			const indices =
				p.indices !== undefined ? readAcc(p.indices) : Array.from({ length: vcount }, (_, i) => i);
			const tris = [];
			for (let t = 0; t + 2 < indices.length; t += 3) {
				const tri = [indices[t], indices[t + 1], indices[t + 2]];
				if (keepTri(mesh.name, positions, tri)) tris.push(tri);
			}
			return { p, tris };
		});

		// Union of kept vertices across surviving primitives.
		const used = new Set();
		for (const s of primSrc) for (const tri of s.tris) for (const vi of tri) used.add(vi);
		if (used.size === 0) continue;
		const kept = [...used].sort((a, b) => a - b);
		const map = new Int32Array(vcount).fill(-1);
		kept.forEach((vi, ni) => {
			map[vi] = ni;
		});

		const outPos = new Float32Array(kept.length * 3);
		kept.forEach((vi, ni) => {
			outPos[ni * 3] = -positions[vi * 3];
			outPos[ni * 3 + 1] = positions[vi * 3 + 1];
			outPos[ni * 3 + 2] = -positions[vi * 3 + 2];
		});
		const pv = addView(numToBuf(outPos, 5126), 34962);
		const min = [Infinity, Infinity, Infinity],
			max = [-Infinity, -Infinity, -Infinity];
		for (let i = 0; i < outPos.length; i += 3)
			for (let c = 0; c < 3; c++) {
				min[c] = Math.min(min[c], outPos[i + c]);
				max[c] = Math.max(max[c], outPos[i + c]);
			}
		const posAcc = addAccessor(pv, 5126, kept.length, "VEC3", { min, max });

		const makeAttr = (srcAttrIdx) => {
			if (srcAttrIdx === undefined) return undefined;
			const a = doc.accessors[srcAttrIdx];
			const raw = readAcc(srcAttrIdx);
			const comps = COMP[a.type];
			const arr = new Float32Array(kept.length * comps);
			kept.forEach((vi, ni) => {
				for (let c = 0; c < comps; c++) arr[ni * comps + c] = raw[vi * comps + c];
			});
			const kind = a.normalized ? 5126 : 5126;
			const v = addView(numToBuf(arr, kind), 34962);
			return addAccessor(v, 5126, kept.length, a.type);
		};
		const normals = normalsRaw;
		let normalAcc;
		if (normals) {
			const outN = new Float32Array(kept.length * 3);
			kept.forEach((vi, ni) => {
				outN[ni * 3] = -normals[vi * 3];
				outN[ni * 3 + 1] = normals[vi * 3 + 1];
				outN[ni * 3 + 2] = -normals[vi * 3 + 2];
			});
			const nv = addView(numToBuf(outN, 5126), 34962);
			normalAcc = addAccessor(nv, 5126, kept.length, "VEC3");
		}
		const texCoordAcc = makeAttr(mesh.primitives[0].attributes.TEXCOORD_0);

		// Face morphs: blink, smile, jaw open only.
		let morphTargetAccs = [];
		let morphNames = [];
		if (isFace) {
			const names = mesh.primitives[0].extras?.targetNames || mesh.extras?.targetNames || [];
			const wanted = [
				{ match: (n) => n.endsWith("Fcl_EYE_Close"), name: "eyeBlink" },
				{ match: (n) => n.endsWith("Fcl_ALL_Joy"), name: "mouthSmile" },
				{ match: (n) => n.endsWith("Fcl_MTH_A"), name: "jawOpen" },
			];
			for (const w of wanted) {
				const ti = names.findIndex((n) => w.match(n));
				if (ti < 0) {
					console.warn("missing morph", w.name);
					continue;
				}
				const target = mesh.primitives[0].targets?.[ti];
				if (!target || target.POSITION === undefined) continue;
				const raw = readAcc(target.POSITION);
				const arr = new Float32Array(kept.length * 3);
				kept.forEach((vi, ni) => {
					arr[ni * 3] = -raw[vi * 3];
					arr[ni * 3 + 1] = raw[vi * 3 + 1];
					arr[ni * 3 + 2] = -raw[vi * 3 + 2];
				});
				const tv = addView(numToBuf(arr, 5126));
				morphTargetAccs.push(addAccessor(tv, 5126, kept.length, "VEC3"));
				morphNames.push(w.name);
			}
		}

		const prims = [];
		for (const { p, tris } of primSrc) {
			if (tris.length === 0) continue;
			const idx = new Uint32Array(tris.length * 3);
			tris.forEach((tri, t) => {
				idx[t * 3] = map[tri[0]];
				idx[t * 3 + 1] = map[tri[1]];
				idx[t * 3 + 2] = map[tri[2]];
			});
			const iv = addView(numToBuf(idx, 5125), 34963);
			const idxAcc = addAccessor(iv, 5125, idx.length, "SCALAR");
			const prim = { attributes: { POSITION: posAcc }, indices: idxAcc, mode: 4 };
			if (normalAcc !== undefined) prim.attributes.NORMAL = normalAcc;
			if (texCoordAcc !== undefined) prim.attributes.TEXCOORD_0 = texCoordAcc;
			prim.material = mapMaterial(p.material);
			if (isFace && morphTargetAccs.length) {
				prim.targets = morphTargetAccs.map((a) => ({ POSITION: a }));
			}
			prims.push(prim);
		}
		const om = { name: mesh.name, primitives: prims, extras: { targetNames: morphNames } };
		outMeshes.push(om);
		outNodes.push({ mesh: outMeshes.length - 1, name: mesh.name });
	}

	const outDoc = {
		asset: { version: "2.0", generator: "Bluer Screen bust converter" },
		scene: 0,
		scenes: [{ nodes: outNodes.map((_, i) => i) }],
		nodes: outNodes,
		meshes: outMeshes,
		materials,
		textures,
		images,
		samplers,
		accessors,
		bufferViews: views,
		buffers: [{ byteLength }],
	};
	let jsonBuf = Buffer.from(JSON.stringify(outDoc), "utf8");
	const jpad = (4 - (jsonBuf.length % 4)) % 4;
	if (jpad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jpad, 0x20)]);
	const totalLen = 12 + 8 + jsonBuf.length + 8 + byteLength;
	const header = Buffer.alloc(12);
	header.writeUInt32LE(0x46546c67, 0);
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(totalLen, 8);
	const jh = Buffer.alloc(8);
	jh.writeUInt32LE(jsonBuf.length, 0);
	jh.writeUInt32LE(0x4e4f534a, 4);
	const bh = Buffer.alloc(8);
	bh.writeUInt32LE(byteLength, 0);
	bh.writeUInt32LE(0x004e4942, 4);
	const out = Buffer.concat([header, jh, jsonBuf, bh, ...chunks]);
	writeFileSync(job.out, out);
	console.log(
		job.out,
		"bytes",
		out.length,
		"meshes",
		outMeshes.length,
		"prims",
		outMeshes.reduce((a, m) => a + m.primitives.length, 0),
		"materials",
		materials.length,
		"images",
		images.length,
		"morphs",
		outMeshes[0].extras.targetNames,
	);
}
