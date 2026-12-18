//! Minimal glTF 2.0 (.glb) avatar loader and software rasterizer for the camera avatar.
//!
//! Avatar packs are plain GLB files: static meshes with optional morph targets named after
//! the blendshapes we drive (blink, jawOpen/mouthOpen, smile). No skeleton, no glTF
//! extensions — enough for a talking head that follows the face tracker. Rendering happens
//! on CPU into a small RGBA buffer (the avatar is a ~44px PiP bubble, so 192² is plenty),
//! which keeps the preview and export paths deterministic and identical on every backend.

use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use std::path::Path;

pub const AVATAR_TEX_SIZE: u32 = 384;

#[derive(Clone, Copy, Debug, Default)]
pub struct AvatarRenderPose {
    pub yaw: f32,
    pub pitch: f32,
    pub roll: f32,
    pub blink: f32,
    pub mouth: f32,
    pub smile: f32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum MorphChannel {
    BlinkLeft,
    BlinkRight,
    Blink,
    MouthOpen,
    SmileLeft,
    SmileRight,
    Smile,
    Unknown,
}

impl MorphChannel {
    fn from_name(name: &str) -> Self {
        let n: String = name
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect();
        let left = n.contains("left");
        let right = n.contains("right");
        if n.contains("blink") || n.contains("eyeclose") {
            if left {
                return MorphChannel::BlinkLeft;
            }
            if right {
                return MorphChannel::BlinkRight;
            }
            return MorphChannel::Blink;
        }
        if n.contains("smile") {
            if left {
                return MorphChannel::SmileLeft;
            }
            if right {
                return MorphChannel::SmileRight;
            }
            return MorphChannel::Smile;
        }
        if n.contains("jawopen")
            || n.contains("mouthopen")
            || n == "mouth"
            || n == "jaw"
            || (n.contains("viseme") && (n.contains("aa") || n == "visemea"))
        {
            return MorphChannel::MouthOpen;
        }
        MorphChannel::Unknown
    }

    fn weight(self, pose: &AvatarRenderPose) -> f32 {
        let clamp = |v: f32| if v.is_finite() { v.clamp(0.0, 1.0) } else { 0.0 };
        match self {
            MorphChannel::BlinkLeft | MorphChannel::BlinkRight | MorphChannel::Blink => {
                clamp(pose.blink)
            }
            MorphChannel::MouthOpen => clamp(pose.mouth),
            MorphChannel::SmileLeft | MorphChannel::SmileRight | MorphChannel::Smile => {
                clamp(pose.smile)
            }
            MorphChannel::Unknown => 0.0,
        }
    }
}

#[derive(Clone)]
struct AvatarTexture {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

#[derive(Clone)]
struct AvatarMaterial {
    base_color: [f32; 4],
    texture: Option<AvatarTexture>,
    alpha_cutoff: Option<f32>,
}

struct AvatarPrimitive {
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    uvs: Vec<[f32; 2]>,
    colors: Vec<[f32; 4]>,
    indices: Vec<u32>,
    morph_positions: Vec<Vec<[f32; 3]>>,
    morph_channels: Vec<MorphChannel>,
    material: Option<usize>,
}

pub struct AvatarModel {
    primitives: Vec<AvatarPrimitive>,
    materials: Vec<AvatarMaterial>,
}

#[derive(Clone, Copy, Default)]
struct Mat4([f32; 16]);

impl Mat4 {
    fn identity() -> Self {
        Self([1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0])
    }

    fn mul(self, rhs: Self) -> Self {
        let mut out = [0.0f32; 16];
        for col in 0..4 {
            for row in 0..4 {
                let mut sum = 0.0;
                for k in 0..4 {
                    sum += self.0[k * 4 + row] * rhs.0[col * 4 + k];
                }
                out[col * 4 + row] = sum;
            }
        }
        Self(out)
    }

    fn transform_point(self, p: [f32; 3]) -> [f32; 3] {
        let x = p[0];
        let y = p[1];
        let z = p[2];
        let w = self.0[3] * x + self.0[7] * y + self.0[11] * z + self.0[15];
        let w = if w.abs() > 1e-8 { w } else { 1.0 };
        [
            (self.0[0] * x + self.0[4] * y + self.0[8] * z + self.0[12]) / w,
            (self.0[1] * x + self.0[5] * y + self.0[9] * z + self.0[13]) / w,
            (self.0[2] * x + self.0[6] * y + self.0[10] * z + self.0[14]) / w,
        ]
    }

    fn transform_direction(self, v: [f32; 3]) -> [f32; 3] {
        [
            self.0[0] * v[0] + self.0[4] * v[1] + self.0[8] * v[2],
            self.0[1] * v[0] + self.0[5] * v[1] + self.0[9] * v[2],
            self.0[2] * v[0] + self.0[6] * v[1] + self.0[10] * v[2],
        ]
    }
}

fn normalize3(v: [f32; 3]) -> [f32; 3] {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len > 1e-8 {
        [v[0] / len, v[1] / len, v[2] / len]
    } else {
        [0.0, 0.0, 1.0]
    }
}

fn mat4_from_value(value: &Value) -> Mat4 {
    if let Some(matrix) = value.get("matrix").and_then(Value::as_array) {
        if matrix.len() == 16 {
            let mut m = [0.0f32; 16];
            for (i, v) in matrix.iter().enumerate() {
                m[i] = v.as_f64().unwrap_or(0.0) as f32;
            }
            return Mat4(m);
        }
    }
    let t = value
        .get("translation")
        .and_then(Value::as_array)
        .map(|a| {
            [
                a.first().and_then(Value::as_f64).unwrap_or(0.0) as f32,
                a.get(1).and_then(Value::as_f64).unwrap_or(0.0) as f32,
                a.get(2).and_then(Value::as_f64).unwrap_or(0.0) as f32,
            ]
        })
        .unwrap_or([0.0; 3]);
    let s = value
        .get("scale")
        .and_then(Value::as_array)
        .map(|a| {
            [
                a.first().and_then(Value::as_f64).unwrap_or(1.0) as f32,
                a.get(1).and_then(Value::as_f64).unwrap_or(1.0) as f32,
                a.get(2).and_then(Value::as_f64).unwrap_or(1.0) as f32,
            ]
        })
        .unwrap_or([1.0; 3]);
    let q = value
        .get("rotation")
        .and_then(Value::as_array)
        .map(|a| {
            [
                a.first().and_then(Value::as_f64).unwrap_or(0.0) as f32,
                a.get(1).and_then(Value::as_f64).unwrap_or(0.0) as f32,
                a.get(2).and_then(Value::as_f64).unwrap_or(0.0) as f32,
                a.get(3).and_then(Value::as_f64).unwrap_or(1.0) as f32,
            ]
        })
        .unwrap_or([0.0, 0.0, 0.0, 1.0]);
    let (x, y, z, w) = (q[0], q[1], q[2], q[3]);
    let rot = [
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y + z * w),
        2.0 * (x * z - y * w),
        0.0,
        2.0 * (x * y - z * w),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z + x * w),
        0.0,
        2.0 * (x * z + y * w),
        2.0 * (y * z - x * w),
        1.0 - 2.0 * (x * x + y * y),
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ];
    let rot_m = Mat4(rot);
    let scale_m = Mat4([
        s[0], 0.0, 0.0, 0.0, 0.0, s[1], 0.0, 0.0, 0.0, 0.0, s[2], 0.0, 0.0, 0.0, 0.0, 1.0,
    ]);
    let translate_m = Mat4([
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, t[0], t[1], t[2], 1.0,
    ]);
    translate_m.mul(rot_m).mul(scale_m)
}

struct AccessorReader<'a> {
    doc: &'a Value,
    bin: &'a [u8],
    base_dir: &'a Path,
}

impl<'a> AccessorReader<'a> {
    fn buffer_view<'b>(&'b self, view_index: usize) -> Result<(&'b Value, &'a [u8], usize, usize)> {
        let view = self
            .doc
            .get("bufferViews")
            .and_then(|v| v.get(view_index))
            .ok_or_else(|| anyhow!("bufferView {view_index} missing"))?;
        let offset = view.get("byteOffset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let length = view
            .get("byteLength")
            .and_then(Value::as_u64)
            .unwrap_or(self.bin.len().saturating_sub(offset) as u64)
            as usize;
        let end = offset.saturating_add(length).min(self.bin.len());
        let slice = self
            .bin
            .get(offset..end)
            .ok_or_else(|| anyhow!("bufferView {view_index} out of range"))?;
        Ok((view, slice, offset, length))
    }

    fn accessor_info(&self, index: usize) -> Result<(usize, usize, usize, bool, usize)> {
        let accessor = self
            .doc
            .get("accessors")
            .and_then(|v| v.get(index))
            .ok_or_else(|| anyhow!("accessor {index} missing"))?;
        let count = accessor.get("count").and_then(Value::as_u64).unwrap_or(0) as usize;
        let component_type = accessor.get("componentType").and_then(Value::as_u64).unwrap_or(0);
        let kind = accessor.get("type").and_then(Value::as_str).unwrap_or("SCALAR");
        let comps = match kind {
            "SCALAR" => 1,
            "VEC2" => 2,
            "VEC3" => 3,
            "VEC4" => 4,
            _ => return Err(anyhow!("unsupported accessor type {kind}")),
        };
        let normalized = accessor.get("normalized").and_then(Value::as_bool).unwrap_or(false);
        let view_index = accessor
            .get("bufferView")
            .and_then(Value::as_u64)
            .ok_or_else(|| anyhow!("sparse accessors unsupported"))? as usize;
        Ok((count, component_type as usize, comps, normalized, view_index))
    }

    fn read_f32(&self, index: usize, expected_comps: usize) -> Result<Vec<f32>> {
        let (count, component_type, comps, normalized, view_index) = self.accessor_info(index)?;
        if comps != expected_comps {
            return Err(anyhow!("accessor {index} has {comps} components, expected {expected_comps}"));
        }
        let accessor = &self.doc["accessors"][index];
        let acc_offset = accessor.get("byteOffset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let (view, slice, _, _) = self.buffer_view(view_index)?;
        let view_stride = view.get("byteStride").and_then(Value::as_u64).map(|v| v as usize);
        let comp_size = match component_type {
            5120 | 5121 => 1,
            5122 | 5123 => 2,
            5125 | 5126 => 4,
            other => return Err(anyhow!("unsupported componentType {other}")),
        };
        let stride = view_stride.unwrap_or(comps * comp_size);
        let mut out = Vec::with_capacity(count * comps);
        for i in 0..count {
            let base = acc_offset + i * stride;
            for c in 0..comps {
                let at = base + c * comp_size;
                let bytes = slice
                    .get(at..at + comp_size)
                    .ok_or_else(|| anyhow!("accessor {index} out of bounds"))?;
                let value = match component_type {
                    5126 => f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
                    5121 => {
                        let v = bytes[0] as f32;
                        if normalized {
                            v / 255.0
                        } else {
                            v
                        }
                    }
                    5123 => {
                        let v = u16::from_le_bytes([bytes[0], bytes[1]]) as f32;
                        if normalized {
                            v / 65535.0
                        } else {
                            v
                        }
                    }
                    5120 => {
                        let v = bytes[0] as i8 as f32;
                        if normalized {
                            (v / 127.0).max(-1.0)
                        } else {
                            v
                        }
                    }
                    5122 => {
                        let v = i16::from_le_bytes([bytes[0], bytes[1]]) as f32;
                        if normalized {
                            (v / 32767.0).max(-1.0)
                        } else {
                            v
                        }
                    }
                    5125 => {
                        let v = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
                        v as f32
                    }
                    _ => 0.0,
                };
                out.push(value);
            }
        }
        Ok(out)
    }

    fn read_indices(&self, index: usize) -> Result<Vec<u32>> {
        let (count, component_type, comps, _, view_index) = self.accessor_info(index)?;
        if comps != 1 {
            return Err(anyhow!("index accessor must be scalar"));
        }
        let accessor = &self.doc["accessors"][index];
        let acc_offset = accessor.get("byteOffset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let (view, slice, _, _) = self.buffer_view(view_index)?;
        let stride = view
            .get("byteStride")
            .and_then(Value::as_u64)
            .map(|v| v as usize)
            .unwrap_or_else(|| match component_type {
                5121 => 1,
                5123 => 2,
                _ => 4,
            });
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let at = acc_offset + i * stride;
            let value = match component_type {
                5121 => {
                    let b = slice.get(at).ok_or_else(|| anyhow!("index accessor {index} out of bounds"))?;
                    *b as u32
                }
                5123 => {
                    let bytes = slice
                        .get(at..at + 2)
                        .ok_or_else(|| anyhow!("index accessor {index} out of bounds"))?;
                    u16::from_le_bytes([bytes[0], bytes[1]]) as u32
                }
                5125 => {
                    let bytes = slice
                        .get(at..at + 4)
                        .ok_or_else(|| anyhow!("index accessor {index} out of bounds"))?;
                    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
                }
                other => return Err(anyhow!("unsupported index componentType {other}")),
            };
            out.push(value);
        }
        Ok(out)
    }

    fn load_texture(&self, texture_index: usize) -> Result<Option<AvatarTexture>> {
        let texture = self
            .doc
            .get("textures")
            .and_then(|v| v.get(texture_index))
            .ok_or_else(|| anyhow!("texture {texture_index} missing"))?;
        let source_index = match texture.get("source").and_then(Value::as_u64) {
            Some(v) => v as usize,
            None => return Ok(None),
        };
        let image = self
            .doc
            .get("images")
            .and_then(|v| v.get(source_index))
            .ok_or_else(|| anyhow!("image {source_index} missing"))?;
        let bytes = if let Some(view_index) = image.get("bufferView").and_then(Value::as_u64) {
            let (_, slice, _, _) = self.buffer_view(view_index as usize)?;
            slice.to_vec()
        } else if let Some(uri) = image.get("uri").and_then(Value::as_str) {
            if let Some(encoded) = uri.strip_prefix("data:") {
                let full = format!("data:{encoded}");
                crate::frame_geometry::decode_data_uri(&full)
                    .ok_or_else(|| anyhow!("unsupported avatar image data URI"))?
            } else {
                std::fs::read(self.base_dir.join(uri))
                    .with_context(|| format!("reading avatar texture {uri}"))?
            }
        } else {
            return Ok(None);
        };
        let decoded = image::load_from_memory(&bytes)
            .context("decoding avatar texture")?
            .to_rgba8();
        Ok(Some(AvatarTexture {
            width: decoded.width(),
            height: decoded.height(),
            rgba: decoded.into_raw(),
        }))
    }
}

fn parse_glb(bytes: &[u8]) -> Result<(&[u8], &[u8])> {
    if bytes.len() < 12 || &bytes[0..4] != b"glTF" {
        return Err(anyhow!("not a GLB file"));
    }
    let version = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if version != 2 {
        return Err(anyhow!("unsupported GLB version {version}"));
    }
    let mut cursor = 12usize;
    let mut json: Option<&[u8]> = None;
    let mut bin: &[u8] = &[];
    while cursor + 8 <= bytes.len() {
        let len = u32::from_le_bytes([
            bytes[cursor],
            bytes[cursor + 1],
            bytes[cursor + 2],
            bytes[cursor + 3],
        ]) as usize;
        let kind = u32::from_le_bytes([
            bytes[cursor + 4],
            bytes[cursor + 5],
            bytes[cursor + 6],
            bytes[cursor + 7],
        ]);
        let start = cursor + 8;
        let end = start.saturating_add(len).min(bytes.len());
        let chunk = &bytes[start..end];
        match kind {
            0x4E4F534A => json = Some(chunk),
            0x004E4942 => bin = chunk,
            _ => {}
        }
        cursor = end;
    }
    let json = json.ok_or_else(|| anyhow!("GLB has no JSON chunk"))?;
    Ok((json, bin))
}

fn read_material(
    reader: &AccessorReader,
    doc: &Value,
    index: usize,
    textures: &mut Vec<Option<AvatarTexture>>,
) -> Result<AvatarMaterial> {
    let Some(mat) = doc.get("materials").and_then(|m| m.get(index)) else {
        return Ok(AvatarMaterial {
            base_color: [1.0, 1.0, 1.0, 1.0],
            texture: None,
            alpha_cutoff: None,
        });
    };
    let pbr = mat.get("pbrMetallicRoughness");
    let base_color = pbr
        .and_then(|p| p.get("baseColorFactor"))
        .and_then(Value::as_array)
        .map(|a| {
            [
                a.first().and_then(Value::as_f64).unwrap_or(1.0) as f32,
                a.get(1).and_then(Value::as_f64).unwrap_or(1.0) as f32,
                a.get(2).and_then(Value::as_f64).unwrap_or(1.0) as f32,
                a.get(3).and_then(Value::as_f64).unwrap_or(1.0) as f32,
            ]
        })
        .unwrap_or([1.0, 1.0, 1.0, 1.0]);
    let texture_index = pbr
        .and_then(|p| p.get("baseColorTexture"))
        .and_then(|t| t.get("index"))
        .and_then(Value::as_u64)
        .map(|v| v as usize);
    let texture = if let Some(ti) = texture_index {
        if let Some(slot) = textures.get_mut(ti) {
            if slot.is_none() {
                *slot = reader.load_texture(ti)?;
            }
            slot.clone()
        } else {
            None
        }
    } else {
        None
    };
    let alpha_cutoff = mat
        .get("alphaMode")
        .and_then(Value::as_str)
        .filter(|mode| *mode == "MASK")
        .map(|_| mat.get("alphaCutoff").and_then(Value::as_f64).unwrap_or(0.5) as f32);
    Ok(AvatarMaterial {
        base_color,
        texture,
        alpha_cutoff,
    })
}

fn mesh_target_names(doc: &Value, mesh_index: usize, primitive: &Value) -> Vec<String> {
    let names = primitive
        .get("extras")
        .and_then(|e| e.get("targetNames"))
        .and_then(Value::as_array)
        .or_else(|| {
            doc.get("meshes")
                .and_then(|m| m.get(mesh_index))
                .and_then(|m| m.get("extras"))
                .and_then(|e| e.get("targetNames"))
                .and_then(Value::as_array)
        });
    names
        .map(|a| {
            a.iter()
                .map(|v| v.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn collect_mesh_instances(
    doc: &Value,
    node_index: usize,
    parent: Mat4,
    out: &mut Vec<(usize, Mat4)>,
    depth: usize,
) {
    if depth > 32 {
        return;
    }
    let Some(nodes) = doc.get("nodes").and_then(Value::as_array) else {
        return;
    };
    let Some(node) = nodes.get(node_index) else {
        return;
    };
    let world = parent.mul(mat4_from_value(node));
    if let Some(mesh) = node.get("mesh").and_then(Value::as_u64) {
        out.push((mesh as usize, world));
    }
    if let Some(children) = node.get("children").and_then(Value::as_array) {
        for child in children {
            if let Some(idx) = child.as_u64() {
                collect_mesh_instances(doc, idx as usize, world, out, depth + 1);
            }
        }
    }
}

fn read_mesh_primitives(
    reader: &AccessorReader,
    doc: &Value,
    mesh_index: usize,
    world: Mat4,
    materials: &mut Vec<Option<AvatarMaterial>>,
    textures: &mut Vec<Option<AvatarTexture>>,
) -> Result<Vec<AvatarPrimitive>> {
    let Some(mesh) = doc.get("meshes").and_then(|m| m.get(mesh_index)) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    let Some(primitives) = mesh.get("primitives").and_then(Value::as_array) else {
        return Ok(out);
    };
    for primitive in primitives {
        if primitive.get("mode").and_then(Value::as_u64).unwrap_or(4) != 4 {
            continue; // only triangle lists for the avatar rasterizer
        }
        let Some(attributes) = primitive.get("attributes") else {
            continue;
        };
        let Some(pos_index) = attributes.get("POSITION").and_then(Value::as_u64) else {
            continue;
        };
        let raw_positions = reader.read_f32(pos_index as usize, 3)?;
        let vertex_count = raw_positions.len() / 3;
        if vertex_count == 0 {
            continue;
        }
        let positions: Vec<[f32; 3]> = raw_positions
            .chunks_exact(3)
            .map(|c| world.transform_point([c[0], c[1], c[2]]))
            .collect();

        let normals = if let Some(idx) = attributes.get("NORMAL").and_then(Value::as_u64) {
            let raw = reader.read_f32(idx as usize, 3)?;
            raw.chunks_exact(3)
                .map(|c| normalize3(world.transform_direction([c[0], c[1], c[2]])))
                .collect()
        } else {
            Vec::new()
        };
        let uvs = if let Some(idx) = attributes.get("TEXCOORD_0").and_then(Value::as_u64) {
            let raw = reader.read_f32(idx as usize, 2)?;
            raw.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
        } else {
            Vec::new()
        };
        let colors = if let Some(idx) = attributes.get("COLOR_0").and_then(Value::as_u64) {
            let (_, _, comps, _, _) = reader.accessor_info(idx as usize)?;
            let raw = reader.read_f32(idx as usize, comps)?;
            raw.chunks_exact(comps)
                .map(|c| {
                    [
                        c.first().copied().unwrap_or(1.0),
                        c.get(1).copied().unwrap_or(1.0),
                        c.get(2).copied().unwrap_or(1.0),
                        c.get(3).copied().unwrap_or(1.0),
                    ]
                })
                .collect()
        } else {
            Vec::new()
        };
        let indices = if let Some(idx) = primitive.get("indices").and_then(Value::as_u64) {
            reader.read_indices(idx as usize)?
        } else {
            (0..vertex_count as u32).collect()
        };
        let target_names = mesh_target_names(doc, mesh_index, primitive);
        let mut morph_positions = Vec::new();
        let mut morph_channels = Vec::new();
        if let Some(targets) = primitive.get("targets").and_then(Value::as_array) {
            for (ti, target) in targets.iter().enumerate() {
                let name = target_names.get(ti).map(String::as_str).unwrap_or("");
                morph_channels.push(MorphChannel::from_name(name));
                if let Some(idx) = target.get("POSITION").and_then(Value::as_u64) {
                    let raw = reader.read_f32(idx as usize, 3)?;
                    let deltas: Vec<[f32; 3]> = raw
                        .chunks_exact(3)
                        .map(|c| world.transform_direction([c[0], c[1], c[2]]))
                        .collect();
                    morph_positions.push(deltas);
                } else {
                    morph_positions.push(vec![[0.0; 3]; vertex_count]);
                }
            }
        }
        let material_index = primitive.get("material").and_then(Value::as_u64).map(|v| v as usize);
        let material = if let Some(mi) = material_index {
            while materials.len() <= mi {
                materials.push(None);
            }
            if materials[mi].is_none() {
                materials[mi] = Some(read_material(reader, doc, mi, textures)?);
            }
            Some(mi)
        } else {
            None
        };
        out.push(AvatarPrimitive {
            positions,
            normals,
            uvs,
            colors,
            indices,
            morph_positions,
            morph_channels,
            material,
        });
    }
    Ok(out)
}

impl AvatarModel {
    pub fn load(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        let bytes = std::fs::read(path).with_context(|| format!("reading avatar {}", path.display()))?;
        let (json_bytes, bin) = parse_glb(&bytes)?;
        let doc: Value = serde_json::from_slice(json_bytes).context("parsing avatar JSON")?;
        let base_dir = path.parent().unwrap_or_else(|| Path::new("."));
        let reader = AccessorReader { doc: &doc, bin, base_dir };
        let mut materials: Vec<Option<AvatarMaterial>> = Vec::new();
        let texture_count = doc
            .get("textures")
            .and_then(Value::as_array)
            .map(|a| a.len())
            .unwrap_or(0);
        let mut textures: Vec<Option<AvatarTexture>> = vec![None; texture_count];
        let mut instances: Vec<(usize, Mat4)> = Vec::new();
        if let Some(nodes) = doc.get("nodes").and_then(Value::as_array) {
            let scene_index = doc
                .get("scene")
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .unwrap_or(0);
            let roots = doc
                .get("scenes")
                .and_then(|s| s.get(scene_index))
                .and_then(|s| s.get("nodes"))
                .and_then(Value::as_array)
                .cloned()
                .or_else(|| {
                    // No scene: treat every parentless node as a root.
                    let parents: Vec<usize> = nodes
                        .iter()
                        .filter_map(|n| n.get("children").and_then(Value::as_array))
                        .flatten()
                        .filter_map(Value::as_u64)
                        .map(|v| v as usize)
                        .collect();
                    Some(
                        (0..nodes.len())
                            .filter(|i| !parents.contains(i))
                            .map(|i| Value::from(i as u64))
                            .collect::<Vec<_>>(),
                    )
                })
                .unwrap_or_default();
            for root in roots {
                if let Some(idx) = root.as_u64() {
                    collect_mesh_instances(&doc, idx as usize, Mat4::identity(), &mut instances, 0);
                }
            }
        }
        if instances.is_empty() {
            let count = doc
                .get("meshes")
                .and_then(Value::as_array)
                .map(|m| m.len())
                .unwrap_or(0);
            for i in 0..count {
                instances.push((i, Mat4::identity()));
            }
        }
        let mut primitives = Vec::new();
        for (mesh_index, world) in instances {
            let mut part = read_mesh_primitives(
                &reader,
                &doc,
                mesh_index,
                world,
                &mut materials,
                &mut textures,
            )?;
            primitives.append(&mut part);
        }
        if primitives.is_empty() {
            return Err(anyhow!("avatar GLB has no triangle meshes"));
        }

        // Normalize the model once: center on X/Y, unit height, so the shader only has to
        // apply the head pose and the user's size setting.
        let mut min = [f32::INFINITY; 3];
        let mut max = [f32::NEG_INFINITY; 3];
        for primitive in &primitives {
            for p in &primitive.positions {
                for axis in 0..3 {
                    min[axis] = min[axis].min(p[axis]);
                    max[axis] = max[axis].max(p[axis]);
                }
            }
        }
        let height = (max[1] - min[1]).max(1e-4);
        let scale = 1.0 / height;
        let center = [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];
        for primitive in &mut primitives {
            for p in &mut primitive.positions {
                p[0] = (p[0] - center[0]) * scale;
                p[1] = (p[1] - center[1]) * scale;
                p[2] = (p[2] - center[2]) * scale;
            }
            for target in &mut primitive.morph_positions {
                for d in target {
                    d[0] *= scale;
                    d[1] *= scale;
                    d[2] *= scale;
                }
            }
        }
        let materials = materials.into_iter().flatten().collect();
        Ok(Self { primitives, materials })
    }

    pub fn render_rgba(&self, pose: &AvatarRenderPose, width: u32, height: u32) -> Vec<u8> {
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        if width == 0 || height == 0 {
            return pixels;
        }
        let mut zbuf = vec![f32::NEG_INFINITY; (width * height) as usize];
        let yaw = if pose.yaw.is_finite() { (pose.yaw * 1.15).clamp(-0.9, 0.9) } else { 0.0 };
        let pitch = if pose.pitch.is_finite() { (pose.pitch * 1.0).clamp(-0.7, 0.7) } else { 0.0 };
        let roll = if pose.roll.is_finite() { (pose.roll * 1.0).clamp(-0.8, 0.8) } else { 0.0 };
        let cy = yaw.cos();
        let sy = yaw.sin();
        let cp = pitch.cos();
        let sp = pitch.sin();
        let cr = roll.cos();
        let sr = roll.sin();
        let rotate = |p: [f32; 3]| -> [f32; 3] {
            // yaw around Y
            let x1 = p[0] * cy + p[2] * sy;
            let y1 = p[1];
            let z1 = -p[0] * sy + p[2] * cy;
            // pitch around X
            let x2 = x1;
            let y2 = y1 * cp - z1 * sp;
            let z2 = y1 * sp + z1 * cp;
            // roll around Z
            [x2 * cr - y2 * sr, x2 * sr + y2 * cr, z2]
        };
        let px_scale = width.min(height) as f32 * 0.9;
        let cx = width as f32 * 0.5;
        let cy_px = height as f32 * 0.5;
        let light = normalize3([-0.35, 0.55, 0.76]);
        let view_fill = normalize3([0.4, 0.2, 0.85]);

        for primitive in &self.primitives {
            let vcount = primitive.positions.len();
            if vcount == 0 || primitive.indices.len() < 3 {
                continue;
            }
            let weights: Vec<f32> = primitive
                .morph_channels
                .iter()
                .map(|c| c.weight(pose))
                .collect();
            let mut screen: Vec<[f32; 3]> = Vec::with_capacity(vcount);
            let mut world_n: Vec<[f32; 3]> = Vec::with_capacity(vcount);
            for vi in 0..vcount {
                let mut p = primitive.positions[vi];
                for (ti, target) in primitive.morph_positions.iter().enumerate() {
                    let w = weights.get(ti).copied().unwrap_or(0.0);
                    if w <= 0.0 {
                        continue;
                    }
                    if let Some(delta) = target.get(vi) {
                        p[0] += delta[0] * w;
                        p[1] += delta[1] * w;
                        p[2] += delta[2] * w;
                    }
                }
                let r = rotate(p);
                screen.push([
                    cx + r[0] * px_scale,
                    cy_px - r[1] * px_scale,
                    r[2],
                ]);
                let n = primitive
                    .normals
                    .get(vi)
                    .copied()
                    .map(|n| normalize3(rotate(n)))
                    .unwrap_or([0.0, 0.0, 1.0]);
                world_n.push(n);
            }
            let material = primitive
                .material
                .and_then(|mi| self.materials.get(mi));
            let base_color = material.map(|m| m.base_color).unwrap_or([1.0, 1.0, 1.0, 1.0]);
            let texture = material.and_then(|m| m.texture.as_ref());
            let cutoff = material.and_then(|m| m.alpha_cutoff);

            for tri in primitive.indices.chunks_exact(3) {
                let (i0, i1, i2) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
                let (Some(a), Some(b), Some(c)) = (
                    screen.get(i0).copied(),
                    screen.get(i1).copied(),
                    screen.get(i2).copied(),
                ) else {
                    continue;
                };
                let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
                if area.abs() < 1e-4 {
                    continue;
                }
                let minx = a[0].min(b[0]).min(c[0]).floor().max(0.0) as i32;
                let maxx = a[0].max(b[0]).max(c[0]).ceil().min((width - 1) as f32) as i32;
                let miny = a[1].min(b[1]).min(c[1]).floor().max(0.0) as i32;
                let maxy = a[1].max(b[1]).max(c[1]).ceil().min((height - 1) as f32) as i32;
                if minx > maxx || miny > maxy {
                    continue;
                }
                // Face normal fallback when the mesh has no NORMAL attribute.
                let face_n = normalize3([
                    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
                    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
                    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
                ]);
                for y in miny..=maxy {
                    let py = y as f32 + 0.5;
                    for x in minx..=maxx {
                        let pxf = x as f32 + 0.5;
                        let w0 = ((b[0] - pxf) * (c[1] - py) - (b[1] - py) * (c[0] - pxf)) / area;
                        let w1 = ((c[0] - pxf) * (a[1] - py) - (c[1] - py) * (a[0] - pxf)) / area;
                        let w2 = 1.0 - w0 - w1;
                        if w0 < -0.0001 || w1 < -0.0001 || w2 < -0.0001 {
                            continue;
                        }
                        let z = a[2] * w0 + b[2] * w1 + c[2] * w2;
                        let idx = (y * width as i32 + x) as usize;
                        if z <= zbuf[idx] {
                            continue;
                        }
                        let mut color = base_color;
                        if let Some(tex) = texture {
                            if let (Some(uv0), Some(uv1), Some(uv2)) = (
                                primitive.uvs.get(i0),
                                primitive.uvs.get(i1),
                                primitive.uvs.get(i2),
                            ) {
                                let u = uv0[0] * w0 + uv1[0] * w1 + uv2[0] * w2;
                                let v = uv0[1] * w0 + uv1[1] * w1 + uv2[1] * w2;
                                let texel = sample_texture(tex, u, v);
                                color[0] *= texel[0];
                                color[1] *= texel[1];
                                color[2] *= texel[2];
                                color[3] *= texel[3];
                            }
                        }
                        if let (Some(c0), Some(c1), Some(c2)) = (
                            primitive.colors.get(i0),
                            primitive.colors.get(i1),
                            primitive.colors.get(i2),
                        ) {
                            color[0] *= c0[0] * w0 + c1[0] * w1 + c2[0] * w2;
                            color[1] *= c0[1] * w0 + c1[1] * w1 + c2[1] * w2;
                            color[2] *= c0[2] * w0 + c1[2] * w1 + c2[2] * w2;
                            color[3] *= c0[3] * w0 + c1[3] * w1 + c2[3] * w2;
                        }
                        if let Some(limit) = cutoff {
                            if color[3] < limit {
                                continue;
                            }
                        }
                        if color[3] <= 0.01 {
                            continue;
                        }
                        let n = if primitive.normals.is_empty() {
                            face_n
                        } else {
                            let n0 = world_n[i0];
                            let n1 = world_n[i1];
                            let n2 = world_n[i2];
                            normalize3([
                                n0[0] * w0 + n1[0] * w1 + n2[0] * w2,
                                n0[1] * w0 + n1[1] * w1 + n2[1] * w2,
                                n0[2] * w0 + n1[2] * w1 + n2[2] * w2,
                            ])
                        };
                        // Back-facing surfaces still light from the camera side: imported
                        // avatars may face either +Z or -Z and both have to read.
                        let oriented = if n[2] < 0.0 { [-n[0], -n[1], -n[2]] } else { n };
                        let diff = (oriented[0] * light[0]
                            + oriented[1] * light[1]
                            + oriented[2] * light[2])
                            .max(0.0);
                        let fill = (oriented[0] * view_fill[0]
                            + oriented[1] * view_fill[1]
                            + oriented[2] * view_fill[2])
                            .max(0.0);
                        let shade = 0.42 + 0.52 * diff + 0.16 * fill;
                        zbuf[idx] = z;
                        let out = &mut pixels[idx * 4..idx * 4 + 4];
                        out[0] = (color[0] * shade * 255.0).clamp(0.0, 255.0) as u8;
                        out[1] = (color[1] * shade * 255.0).clamp(0.0, 255.0) as u8;
                        out[2] = (color[2] * shade * 255.0).clamp(0.0, 255.0) as u8;
                        out[3] = (color[3] * 255.0).clamp(0.0, 255.0) as u8;
                    }
                }
            }
        }
        pixels
    }
}

fn sample_texture(tex: &AvatarTexture, u: f32, v: f32) -> [f32; 4] {
    let w = tex.width.max(1);
    let h = tex.height.max(1);
    let x = (u.rem_euclid(1.0) * (w as f32 - 1.0)).clamp(0.0, (w - 1) as f32);
    let y = (v.rem_euclid(1.0) * (h as f32 - 1.0)).clamp(0.0, (h - 1) as f32);
    let x0 = x.floor() as u32;
    let y0 = y.floor() as u32;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let fx = x - x0 as f32;
    let fy = y - y0 as f32;
    let at = |px: u32, py: u32| -> [f32; 4] {
        let off = ((py * w + px) * 4) as usize;
        [
            tex.rgba[off] as f32 / 255.0,
            tex.rgba[off + 1] as f32 / 255.0,
            tex.rgba[off + 2] as f32 / 255.0,
            tex.rgba[off + 3] as f32 / 255.0,
        ]
    };
    let c00 = at(x0, y0);
    let c10 = at(x1, y0);
    let c01 = at(x0, y1);
    let c11 = at(x1, y1);
    let mut out = [0.0f32; 4];
    for i in 0..4 {
        let top = c00[i] * (1.0 - fx) + c10[i] * fx;
        let bottom = c01[i] * (1.0 - fx) + c11[i] * fx;
        out[i] = top * (1.0 - fy) + bottom * fy;
    }
    // The compositor shader expects premultiplied RGB (`at.rgb / at.a`).
    out[0] *= out[3];
    out[1] *= out[3];
    out[2] *= out[3];
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn builtin_path(name: &str) -> String {
        format!("{}/../../public/avatars/{name}", env!("CARGO_MANIFEST_DIR"))
    }

    #[test]
    fn loads_builtin_pack_and_renders_visible_pixels() {
        let model = AvatarModel::load(builtin_path("original-amber.glb")).expect("load avatar");
        let pixels = model.render_rgba(&AvatarRenderPose::default(), AVATAR_TEX_SIZE, AVATAR_TEX_SIZE);
        let covered = pixels.chunks_exact(4).filter(|p| p[3] > 200).count();
        assert!(covered > 3000, "avatar should cover a meaningful part of the texture, got {covered}");
        let opaque = pixels.chunks_exact(4).find(|p| p[3] > 200).expect("opaque pixel");
        assert!(opaque[0] > 0 || opaque[1] > 0 || opaque[2] > 0);
    }

    #[test]
    fn morph_targets_and_head_pose_change_the_render() {
        let model = AvatarModel::load(builtin_path("original-amber.glb")).expect("load avatar");
        let neutral = model.render_rgba(&AvatarRenderPose::default(), AVATAR_TEX_SIZE, AVATAR_TEX_SIZE);
        let blink = model.render_rgba(
            &AvatarRenderPose { blink: 1.0, ..Default::default() },
            AVATAR_TEX_SIZE,
            AVATAR_TEX_SIZE,
        );
        let mouth = model.render_rgba(
            &AvatarRenderPose { mouth: 1.0, smile: 1.0, ..Default::default() },
            AVATAR_TEX_SIZE,
            AVATAR_TEX_SIZE,
        );
        let turn = model.render_rgba(
            &AvatarRenderPose { yaw: 0.4, pitch: 0.2, roll: 0.1, ..Default::default() },
            AVATAR_TEX_SIZE,
            AVATAR_TEX_SIZE,
        );
        assert_ne!(neutral, blink);
        assert_ne!(neutral, mouth);
        assert_ne!(neutral, turn);
    }

    #[test]
    fn rejects_non_glb_input() {
        assert!(parse_glb(b"not a glb file").is_err());
    }
}
