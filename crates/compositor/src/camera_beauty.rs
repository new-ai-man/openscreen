//! Portable portrait ("beauty") renderer for the webcam look used by RM-005.
//!
//! The macOS compositor renders beauty in `shaders.metal` (`ps_main`, mode 0) with
//! Apple Vision boxes and a B-spline slimming grid. Windows D3D11 and Linux wgpu do not
//! have a GPU beauty pass yet. This module is the shared CPU reference/fallback with the
//! same steps and constants, so a backend without a native shader can decode a webcam
//! frame to RGBA, call [`apply_beauty_rgba`], and upload the result:
//!
//! 1. optional face-local, roll-aligned B-spline slimming warp (14x16 control grid, 224
//!    pairs, fixed border rings, mouth pin, yaw/jaw/mouth gates, displacement clamped to
//!    [`BEAUTY_SLIM_MAX`] in face units) with a fallback ellipse when no face geometry is
//!    available;
//! 2. soft skin masks: chroma + light gated face ellipse rotated with the face, eye/lip
//!    guard for smoothing and lip attenuation for tone; GPU backends blend into this
//!    tracked mask with the smooth tracking presence;
//! 3. RGB-guided bilateral smoothing across a face-scaled radius with detail retention,
//!    so skin texture survives while blotches blend and dark eyes/lips keep their edges;
//! 4. Lab tone: linear brighten with shadow preservation/highlight roll-off, warm tint;
//! 5. clarity: soft-clipped eye/lip-only highlight sharpen (skin stays untouched).
//!
//! It is intentionally beauty-only: background effects and the virtual avatar renderer
//! stay out of this slice. Coordinates are top-left normalized frame uv for the full
//! frame (`src = [0, 0, 1, 1]`), the same convention as the Vision boxes in `LayerCB`.
//!
//! Linux (wgpu) also has the same pass in `vk_shaders/layer.wgsl` (mode 0), fed by
//! [`apply_beauty_layer_fallback`] with the shader's fallback face ellipse and slimming grid.
//! That pass is compile-validated with naga and advertised through `camera_effects::support`,
//! but has not been verified on Linux hardware yet. Windows has the matching HLSL pass and
//! layer packing wired into its D3D11 webcam draw, but neither has been compiled by FXC or
//! verified on Windows hardware here; capability advertisement stays off and the portable
//! CPU path remains available through the same fallback contract.
//!
//! The CPU path is not a GPU performance claim: callers should run it at the camera
//! preview resolution or as an explicit fallback, and a native GPU pass remains the
//! target for full-resolution real-time Windows/Linux rendering.
//!
//! [`beauty_backend`]: crate::camera_beauty::beauty_backend

use std::fmt;

use crate::frame_geometry::LayerCB;

/// Number of columns in the slimming control grid (matches the shader's `slim_meta.x`).
pub const BEAUTY_SLIM_COLS: usize = 14;
/// Number of rows in the slimming control grid (matches the shader's `slim_meta.y`).
pub const BEAUTY_SLIM_ROWS: usize = 16;
/// Number of `f32x4` pairs backing the 14×16 slimming control grid.
pub const BEAUTY_SLIM_PAIR_VECS: usize = BEAUTY_SLIM_COLS * BEAUTY_SLIM_ROWS / 2;
/// Maximum slimming displacement in face units (matches the shader's `slim_meta.w`).
/// `slim_meta.z` is the smooth tracked-face presence on native backends; the no-face fallback
/// layer uses 1.0 for slimming while the shader itself uses presence 0 for the skin mask.
pub const BEAUTY_SLIM_MAX: f32 = 0.32;
/// Fallback face box (raw uv top-left) used when no face is tracked.
pub const FALLBACK_FACE_BOX: [f32; 4] = [0.34, 0.25, 0.66, 0.65];
/// Fallback face ellipse center used by the shader when `face` is empty.
pub const FALLBACK_FACE_CENTER: [f32; 2] = [0.5, 0.45];
/// Fallback face ellipse half-size used by the shader when `face` is empty.
pub const FALLBACK_FACE_HALF: [f32; 2] = [0.16, 0.20];
/// Maximum number of tracked contour points carried with the face geometry.
pub const MAX_FACE_CONTOUR: usize = 24;

const FALLBACK_ANCHORS: [[f32; 2]; 4] = [[-0.72, 0.15], [-0.62, 0.65], [0.72, 0.15], [0.62, 0.65]];

/// Five normalized beauty amounts in the same order as `SceneWebcamBeauty`.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct BeautyAmounts {
    /// Skin smoothing strength, 0..1.
    pub smooth: f32,
    /// Brightening strength, 0..1.
    pub brighten: f32,
    /// Warm/rosy tone strength, 0..1.
    pub tone: f32,
    /// Face contour slimming strength, 0..1.
    pub slim: f32,
    /// Eye/lip clarity strength, 0..1.
    pub clarity: f32,
}

impl BeautyAmounts {
    /// Builds amounts from the `[smooth, brighten, tone, slim, clarity]` array used by
    /// live parameters and scene snapshots.
    pub fn from_array(values: [f32; 5]) -> Self {
        Self {
            smooth: values[0],
            brighten: values[1],
            tone: values[2],
            slim: values[3],
            clarity: values[4],
        }
    }

    /// Returns the live-parameter order `[smooth, brighten, tone, slim, clarity]`.
    pub fn to_array(self) -> [f32; 5] {
        [
            self.smooth,
            self.brighten,
            self.tone,
            self.slim,
            self.clarity,
        ]
    }

    /// True when at least one amount exceeds the shader's 0.001 activation threshold.
    pub fn is_active(self) -> bool {
        self.clamped().is_active_after_clamp()
    }

    fn clamped(self) -> Self {
        let sat = |v: f32| {
            if v.is_nan() {
                0.0
            } else {
                v.clamp(0.0, 1.0)
            }
        };
        Self {
            smooth: sat(self.smooth),
            brighten: sat(self.brighten),
            tone: sat(self.tone),
            slim: sat(self.slim),
            clarity: sat(self.clarity),
        }
    }

    fn is_active_after_clamp(self) -> bool {
        self.smooth
            .max(self.brighten)
            .max(self.tone)
            .max(self.slim)
            .max(self.clarity)
            > 0.001
    }
}

/// Packs `[smooth, brighten, tone, slim, clarity]` and the geometry-free fallback
/// ellipse/slimming grid into a mode-0 `LayerCB` for the beauty pass.
///
/// This is the shared contract for backends without face tracking: `layer.wgsl` on Linux
/// consumes the packed fields directly, and a CPU fallback can read the same values. It
/// overwrites the fallback geometry fields (`face`, eye/mouth boxes are zeroed) and
/// returns `true` when any amount is above the shader's activation threshold. Inactive
/// values leave `cb` untouched, matching the existing macOS no-op behavior.
pub fn apply_beauty_layer_fallback(cb: &mut LayerCB, values: [f32; 5]) -> bool {
    let amounts = BeautyAmounts::from_array(values).clamped();
    if !amounts.is_active_after_clamp() {
        return false;
    }
    cb.trail_a = [amounts.smooth, amounts.brighten, amounts.tone, amounts.slim];
    cb.trail_b = [amounts.clarity, 0.0, 0.0, 0.0];
    cb.face = [0.0; 4];
    cb.eye_l = [0.0; 4];
    cb.eye_r = [0.0; 4];
    cb.mouth = [0.0; 4];
    cb.slim_meta = [
        BEAUTY_SLIM_COLS as f32,
        BEAUTY_SLIM_ROWS as f32,
        1.0,
        BEAUTY_SLIM_MAX,
    ];
    cb.slim_pairs = fallback_slim_pairs();
    true
}

/// Face/eye/mouth boxes and optional contour in raw uv (origin top-left, full frame).
///
/// An empty box (`[0.0; 4]`) or a degenerate one leaves `has_face()` false and the
/// renderer falls back to the shader's default face ellipse and slimming anchors.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BeautyFaceGeometry {
    /// `[x0, y0, x1, y1]` face box.
    pub face: [f32; 4],
    /// `[x0, y0, x1, y1]` left eye box (protects smoothing, boosts clarity).
    pub eye_left: [f32; 4],
    /// `[x0, y0, x1, y1]` right eye box.
    pub eye_right: [f32; 4],
    /// `[x0, y0, x1, y1]` mouth box.
    pub mouth: [f32; 4],
    /// Tracked face contour points, raw uv; only the first `contour_count` are read.
    pub contour: [[f32; 2]; MAX_FACE_CONTOUR],
    /// Number of valid entries in `contour`.
    pub contour_count: usize,
    /// Smoothed head yaw in radians (0 = frontal). Reduces slimming in profile.
    pub yaw: f32,
    /// Smoothed mouth-open ratio 0..1. Softens slimming while the mouth is open.
    pub mouth_open: f32,
}

impl Default for BeautyFaceGeometry {
    fn default() -> Self {
        Self {
            face: [0.0; 4],
            eye_left: [0.0; 4],
            eye_right: [0.0; 4],
            mouth: [0.0; 4],
            contour: [[0.0; 2]; MAX_FACE_CONTOUR],
            contour_count: 0,
            yaw: 0.0,
            mouth_open: 0.0,
        }
    }
}

impl BeautyFaceGeometry {
    /// True when the face box is usable, matching the shader's `has_face` test.
    pub fn has_face(&self) -> bool {
        self.face[2] > self.face[0] + 0.02 && self.face[3] > self.face[1] + 0.02
    }
}

/// Why an RGBA frame could not be processed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BeautyFrameError {
    /// Width or height is zero.
    EmptyFrame,
    /// `width * height * 4` overflows `usize`.
    DimensionOverflow,
    /// The pixel buffer is shorter than `width * height * 4`.
    BufferTooSmall { needed: usize, actual: usize },
}

impl fmt::Display for BeautyFrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyFrame => write!(f, "beauty frame has zero width or height"),
            Self::DimensionOverflow => write!(f, "beauty frame dimensions overflow"),
            Self::BufferTooSmall { needed, actual } => {
                write!(
                    f,
                    "beauty frame buffer too small: need {needed} bytes, have {actual}"
                )
            }
        }
    }
}

impl std::error::Error for BeautyFrameError {}

/// Which renderer actually draws webcam beauty into compositor output on this target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BeautyBackend {
    /// Native GPU pass inside the compositor (macOS Metal, Linux wgpu).
    NativeGpu,
    /// Portable CPU pass ([`apply_beauty_rgba`]) invoked by a platform pipeline.
    SoftwareFallback,
}

/// Renderer producing webcam beauty in compositor output on this target.
///
/// - macOS: native Metal pass.
/// - Linux: native wgpu WGSL pass, fed by the shared layer packing
///   ([`apply_beauty_layer_fallback`] / [`crate::camera_beauty_slim_pairs`]). It is
///   compile-validated with naga but not yet verified on Linux hardware.
/// - Windows and other targets: `None` until the Windows HLSL pass has been compiled and
///   verified on Windows hardware; the HLSL pass is present and wired, and
///   [`apply_beauty_rgba`] itself is compiled and available on every target.
///
/// `camera_effects::support().beauty` must agree with `beauty_backend().is_some()`.
pub const fn beauty_backend() -> Option<BeautyBackend> {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        Some(BeautyBackend::NativeGpu)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// True when the portable CPU beauty renderer is compiled for this target.
pub const fn software_beauty_available() -> bool {
    true
}

/// Applies the beauty pass to a tightly packed RGBA8 frame, in place.
///
/// Returns `Ok(true)` when pixels were rewritten, `Ok(false)` when all amounts are
/// below the shader's 0.001 threshold. Alpha is preserved. The buffer length must be at
/// least `width * height * 4` bytes.
pub fn apply_beauty_rgba(
    width: u32,
    height: u32,
    rgba: &mut [u8],
    amounts: BeautyAmounts,
    geometry: &BeautyFaceGeometry,
) -> Result<bool, BeautyFrameError> {
    if width == 0 || height == 0 {
        return Err(BeautyFrameError::EmptyFrame);
    }
    let pixels = (width as usize)
        .checked_mul(height as usize)
        .ok_or(BeautyFrameError::DimensionOverflow)?;
    let needed = pixels
        .checked_mul(4)
        .ok_or(BeautyFrameError::DimensionOverflow)?;
    if rgba.len() < needed {
        return Err(BeautyFrameError::BufferTooSmall {
            needed,
            actual: rgba.len(),
        });
    }
    let amounts = amounts.clamped();
    if !amounts.is_active_after_clamp() {
        return Ok(false);
    }

    let w = width as usize;
    let h = height as usize;
    let mut frame: Vec<[f32; 3]> = Vec::with_capacity(pixels);
    for chunk in rgba[..needed].chunks_exact(4) {
        frame.push([
            chunk[0] as f32 / 255.0,
            chunk[1] as f32 / 255.0,
            chunk[2] as f32 / 255.0,
        ]);
    }

    let width_f = width as f32;
    let height_f = height as f32;
    let qpx = [width_f, height_f];
    let has_face = geometry.has_face();
    let (face_c, face_h) = if has_face {
        let center = [
            (geometry.face[0] + geometry.face[2]) * 0.5,
            (geometry.face[1] + geometry.face[3]) * 0.5,
        ];
        let half = [
            ((geometry.face[2] - geometry.face[0]) * 0.5)
                .abs()
                .max(0.03),
            ((geometry.face[3] - geometry.face[1]) * 0.5)
                .abs()
                .max(0.03),
        ];
        (center, half)
    } else {
        (FALLBACK_FACE_CENTER, FALLBACK_FACE_HALF)
    };
    let slim_pairs = slim_pairs_for(geometry);
    let slim_active = amounts.slim > 0.001;
    let roll = if has_face {
        face_roll(geometry.face, geometry.eye_left, geometry.eye_right)
    } else {
        0.0
    };
    let roll_c = roll.cos();
    let roll_s = roll.sin();

    let mut out = frame.clone();
    for y in 0..h {
        for x in 0..w {
            let local = [x as f32 + 0.5, y as f32 + 0.5];
            let local01 = [local[0] / width_f, local[1] / height_f];

            let mut bp = local;
            if slim_active {
                if let Some(disp) = slim_displacement(
                    &slim_pairs,
                    local01,
                    face_c,
                    face_h,
                    amounts.slim,
                    roll,
                ) {
                    let warped = [
                        local01[0] + disp[0] * face_h[0],
                        local01[1] + disp[1] * face_h[1],
                    ];
                    bp = [warped[0] * qpx[0], warped[1] * qpx[1]];
                }
            }

            let c0 = sample_frame(&frame, w, h, bp, qpx);
            let cc = sat_vec3(c0);
            let yl = luma(cc);
            let cb = -0.168736 * cc[0] - 0.331264 * cc[1] + 0.5 * cc[2] + 0.5;
            let cr = 0.5 * cc[0] - 0.418688 * cc[1] - 0.081312 * cc[2] + 0.5;
            let skin_d = [(cb - 0.415) / 0.085, (cr - 0.61) / 0.085];
            let skin = (-0.5 * (skin_d[0] * skin_d[0] + skin_d[1] * skin_d[1])).exp();
            let fallback_d = [(cb - 0.46) / 0.12, (cr - 0.59) / 0.12];
            let fallback =
                (-0.5 * (fallback_d[0] * fallback_d[0] + fallback_d[1] * fallback_d[1])).exp();
            let light = smoothstep(0.12, 0.28, yl)
                * (1.0 - smoothstep(0.92, 1.0, yl))
                * smoothstep(0.04, 0.09, cr - cb);
            let skin = skin * light;
            let fallback = fallback * light;

            // Masks follow the warped source coordinate so ellipse and guard track the face.
            let mask01 = [bp[0] / qpx[0], bp[1] / qpx[1]];
            let face_mask = if has_face {
                // Same 0.48 vertical anchor and 1.6x/2.0x expansion as the Oil-style mask,
                // rotated with the face so the ellipse follows a tilted head.
                let raw_x = (mask01[0] - face_c[0]) / face_h[0].max(1e-4);
                let raw_y = (mask01[1] - face_c[1]) / face_h[1].max(1e-4);
                let rx = roll_c * raw_x + roll_s * raw_y;
                let ry = -roll_s * raw_x + roll_c * raw_y;
                let dx = rx / 1.60;
                let dy = (ry + 0.04) / 2.00;
                let ellipse = (dx * dx + dy * dy).sqrt();
                1.0 - smoothstep(0.60, 1.0, ellipse)
            } else {
                1.0
            };
            let base_skin = fallback + (skin - fallback) * 0.72;
            let region_mask = if has_face { skin * face_mask } else { base_skin };
            // Soft feathered guard protecting eyes/lips from smoothing.
            let feature_guard = if has_face {
                rect_mask(&geometry.eye_left, mask01, 1.35)
                    .max(rect_mask(&geometry.eye_right, mask01, 1.35))
                    .max(rect_mask(&geometry.mouth, mask01, 1.25))
            } else {
                0.0
            };
            let smooth_mask = region_mask * (1.0 - feature_guard);
            let tone_mask = region_mask * lip_attenuation(&geometry.mouth, mask01);

            let mut out_rgb = c0;
            let kernel_h0 = if has_face { face_h[0] } else { FALLBACK_FACE_HALF[0] };
            let face_w_px = (kernel_h0 * 2.0 * qpx[0]).max(24.0);
            let smooth_strength = amounts.smooth.clamp(0.0, 1.0);
            if smooth_strength > 0.001 && smooth_mask > 0.001 {
                let rad = (face_w_px * 0.008).max(1.0);
                let step_px = rad * 0.25;
                let mut sum = c0;
                let mut wsum = 1.0f32;
                for dy in -4i32..=4 {
                    for dx in -4i32..=4 {
                        if dx == 0 && dy == 0 {
                            continue;
                        }
                        let s = sample_frame(
                            &frame,
                            w,
                            h,
                            [
                                bp[0] + dx as f32 * step_px,
                                bp[1] + dy as f32 * step_px,
                            ],
                            qpx,
                        );
                        let delta = [s[0] - c0[0], s[1] - c0[1], s[2] - c0[2]];
                        let color2 = delta[0] * delta[0] + delta[1] * delta[1] + delta[2] * delta[2];
                        let spatial = (dx * dx + dy * dy) as f32 / 16.0;
                        let wgt = (-0.5 * (spatial + color2 / (0.22 * 0.22))).exp();
                        sum = [
                            sum[0] + s[0] * wgt,
                            sum[1] + s[1] * wgt,
                            sum[2] + s[2] * wgt,
                        ];
                        wsum += wgt;
                    }
                }
                let mean = [sum[0] / wsum, sum[1] / wsum, sum[2] / wsum];
                let retain = 0.35 + (0.05 - 0.35) * smooth_strength;
                out_rgb = lerp3(c0, mean, smooth_mask * smooth_strength * (1.0 - retain));
            }

            if amounts.brighten > 0.001 || amounts.tone > 0.001 {
                let lab = rs_lab(out_rgb);
                let eb = amounts.brighten.clamp(0.0, 1.0);
                let et = amounts.tone.clamp(0.0, 1.0);
                let shadow = smoothstep(24.0, 54.0, lab[0]);
                let peak = lab[0].max(out_rgb[0].max(out_rgb[1]).max(out_rgb[2]) * 100.0 * 0.86);
                let roll = 1.0 - smoothstep(68.0, 96.0, peak);
                let lift = eb * 16.0 * shadow * roll;
                let chroma_scale = 1.0 - 0.08 * (lift / 16.0).clamp(0.0, 1.0);
                let toned = [
                    lab[0] + lift,
                    lab[1] * chroma_scale + et * 4.5 * shadow * roll,
                    lab[2] * chroma_scale + et * 11.0 * shadow * roll,
                ];
                let toned = lab_to_rgb(toned);
                out_rgb = lerp3(out_rgb, toned, tone_mask);
            }

            if amounts.clarity > 0.001 {
                let ec = amounts.clarity.clamp(0.0, 1.0);
                let clarity_mask = if has_face { feature_guard } else { 0.0 };
                if clarity_mask > 0.001 {
                    let detail_px = (face_w_px * 0.003).max(0.75);
                    let n = average3([
                        sample_frame(&frame, w, h, [bp[0] - detail_px, bp[1]], qpx),
                        sample_frame(&frame, w, h, [bp[0] + detail_px, bp[1]], qpx),
                        sample_frame(&frame, w, h, [bp[0], bp[1] - detail_px], qpx),
                        sample_frame(&frame, w, h, [bp[0], bp[1] + detail_px], qpx),
                    ]);
                    let detail = luma([c0[0] - n[0], c0[1] - n[1], c0[2] - n[2]]);
                    let soft = detail / (1.0 + detail.abs() * 4.0);
                    let boost = soft * ec * 0.85 * clarity_mask;
                    out_rgb = [out_rgb[0] + boost, out_rgb[1] + boost, out_rgb[2] + boost];
                }
            }

            // 6. Overall light lift: open shadows and lower midtones of the whole frame while
            //    protecting highlights (matches the GPU shaders and WebGL preview).
            if amounts.brighten > 0.001 {
                let lift_amount =
                    (amounts.brighten.clamp(0.0, 1.0) / 0.2).clamp(0.0, 1.0) * 0.10;
                let lifted = sat_vec3(out_rgb);
                let lift_y = luma(lifted);
                let inv = (1.0 - lift_y).max(0.0);
                let shadow_lift = lift_amount * inv * inv * inv;
                out_rgb = [
                    lifted[0] + shadow_lift,
                    lifted[1] + shadow_lift,
                    lifted[2] + shadow_lift,
                ];
            }
            out[y * w + x] = sat_vec3(out_rgb);
        }
    }

    for (chunk, px) in rgba[..needed].chunks_exact_mut(4).zip(out.iter()) {
        chunk[0] = (px[0].clamp(0.0, 1.0) * 255.0).round() as u8;
        chunk[1] = (px[1].clamp(0.0, 1.0) * 255.0).round() as u8;
        chunk[2] = (px[2].clamp(0.0, 1.0) * 255.0).round() as u8;
    }
    Ok(true)
}

fn slim_pairs_for(geometry: &BeautyFaceGeometry) -> [[f32; 4]; BEAUTY_SLIM_PAIR_VECS] {
    if !geometry.has_face() {
        return fallback_slim_pairs();
    }
    let count = geometry.contour_count.min(MAX_FACE_CONTOUR);
    build_slim_pairs(
        geometry.face,
        &geometry.contour[..count],
        geometry.eye_left,
        geometry.eye_right,
        geometry.mouth,
        geometry.mouth_open,
        geometry.yaw,
    )
}

/// Face roll from the eye boxes in face-normalized units (same as the shaders).
fn face_roll(face: [f32; 4], eye_l: [f32; 4], eye_r: [f32; 4]) -> f32 {
    if face[2] <= face[0] + 1e-4 || face[3] <= face[1] + 1e-4 {
        return 0.0;
    }
    if eye_l[2] <= eye_l[0] + 1e-4
        || eye_r[2] <= eye_r[0] + 1e-4
        || eye_l[3] <= eye_l[1] + 1e-4
        || eye_r[3] <= eye_r[1] + 1e-4
    {
        return 0.0;
    }
    let fc = [(face[0] + face[2]) * 0.5, (face[1] + face[3]) * 0.5];
    let fh = [
        ((face[2] - face[0]) * 0.5).max(1e-4),
        ((face[3] - face[1]) * 0.5).max(1e-4),
    ];
    let mut a = [
        ((eye_l[0] + eye_l[2]) * 0.5 - fc[0]) / fh[0],
        ((eye_l[1] + eye_l[3]) * 0.5 - fc[1]) / fh[1],
    ];
    let mut b = [
        ((eye_r[0] + eye_r[2]) * 0.5 - fc[0]) / fh[0],
        ((eye_r[1] + eye_r[3]) * 0.5 - fc[1]) / fh[1],
    ];
    if a[0] > b[0] {
        std::mem::swap(&mut a, &mut b);
    }
    let d = [b[0] - a[0], b[1] - a[1]];
    if d[0] * d[0] + d[1] * d[1] < 1e-5 {
        return 0.0;
    }
    d[1].atan2(d[0]).clamp(-0.8, 0.8)
}

fn slim_displacement(
    slim_pairs: &[[f32; 4]; BEAUTY_SLIM_PAIR_VECS],
    local01: [f32; 2],
    face_c: [f32; 2],
    face_h: [f32; 2],
    strength: f32,
    roll: f32,
) -> Option<[f32; 2]> {
    let raw_f = [
        (local01[0] - face_c[0]) / face_h[0].max(1e-4),
        (local01[1] - face_c[1]) / face_h[1].max(1e-4),
    ];
    let roll_c = roll.cos();
    let roll_s = roll.sin();
    let f = [
        roll_c * raw_f[0] + roll_s * raw_f[1],
        -roll_s * raw_f[0] + roll_c * raw_f[1],
    ];
    let dom = [(f[0] + 1.25) / 2.5, (f[1] + 1.25) / 2.5];
    if dom[0] <= 0.0 || dom[0] >= 1.0 || dom[1] <= 0.0 || dom[1] >= 1.0 {
        return None;
    }
    let cols = BEAUTY_SLIM_COLS as i32;
    let rows = BEAUTY_SLIM_ROWS as i32;
    let sx = dom[0] * (cols - 3) as f32;
    let sy = dom[1] * (rows - 3) as f32;
    let i0 = (sx.floor() as i32).clamp(0, cols - 4);
    let j0 = (sy.floor() as i32).clamp(0, rows - 4);
    let bx = basis4(sx - i0 as f32);
    let by = basis4(sy - j0 as f32);
    let mut disp = [0.0f32; 2];
    for dj in 0..4 {
        for di in 0..4 {
            let idx = ((j0 + dj) * cols + (i0 + di)) as usize;
            let pair = slim_pairs[idx >> 1];
            let delta = if idx & 1 == 0 {
                [pair[0], pair[1]]
            } else {
                [pair[2], pair[3]]
            };
            let weight = bx[di as usize] * by[dj as usize];
            disp[0] += delta[0] * weight;
            disp[1] += delta[1] * weight;
        }
    }
    let edge = smoothstep01(dom[0] / 0.16)
        * smoothstep01((1.0 - dom[0]) / 0.16)
        * smoothstep01(dom[1] / 0.16)
        * smoothstep01((1.0 - dom[1]) / 0.16);
    disp[0] *= strength * edge;
    disp[1] *= strength * edge;
    let mag = (disp[0] * disp[0] + disp[1] * disp[1]).sqrt();
    if mag > BEAUTY_SLIM_MAX && mag > 1e-6 {
        let scale = BEAUTY_SLIM_MAX / mag;
        disp[0] *= scale;
        disp[1] *= scale;
    }
    Some([
        roll_c * disp[0] - roll_s * disp[1],
        roll_s * disp[0] + roll_c * disp[1],
    ])
}

fn fallback_slim_pairs() -> [[f32; 4]; BEAUTY_SLIM_PAIR_VECS] {
    let mut anchors = [[0.0f32; 2]; 4];
    for (anchor, p) in anchors.iter_mut().zip(FALLBACK_ANCHORS.iter()) {
        anchor[0] = FALLBACK_FACE_CENTER[0] + p[0] * FALLBACK_FACE_HALF[0];
        anchor[1] = FALLBACK_FACE_CENTER[1] + p[1] * FALLBACK_FACE_HALF[1];
    }
    build_slim_pairs(FALLBACK_FACE_BOX, &anchors, [0.0; 4], [0.0; 4], [0.0; 4], 0.0, 0.0)
}

/// Builds the 14x16 slimming control grid packed as 224 `[dx, dy]` displacements in 112
/// `f32x4` pairs (even index in `.xy`, odd index in `.zw`), matching the layout of
/// `LayerCB::slim_pairs` and the macOS `build_slim_pairs`.
#[allow(clippy::too_many_arguments)]
fn build_slim_pairs(
    face: [f32; 4],
    contour: &[[f32; 2]],
    eye_l: [f32; 4],
    eye_r: [f32; 4],
    mouth: [f32; 4],
    mouth_open: f32,
    yaw: f32,
) -> [[f32; 4]; BEAUTY_SLIM_PAIR_VECS] {
    let cols = BEAUTY_SLIM_COLS;
    let rows = BEAUTY_SLIM_ROWS;
    let mut out = [[0.0f32; 4]; BEAUTY_SLIM_PAIR_VECS];
    let (x0, y0, x1, y1) = (face[0], face[1], face[2], face[3]);
    if !(x1 > x0 + 0.01 && y1 > y0 + 0.01) {
        return out;
    }
    let cx = (x0 + x1) * 0.5;
    let cy = (y0 + y1) * 0.5;
    let hx = (x1 - x0) * 0.5;
    let hy = (y1 - y0) * 0.5;
    let roll = face_roll(face, eye_l, eye_r);
    let roll_c = roll.cos();
    let roll_s = roll.sin();
    let mut pts: Vec<[f32; 2]> = Vec::with_capacity(contour.len() + 4);
    let mut cheek_w = 0.0f32;
    let mut jaw_w = 0.0f32;
    for point in contour.iter().take(MAX_FACE_CONTOUR) {
        let fx = (point[0] - cx) / hx;
        let fy = (point[1] - cy) / hy;
        if fx.is_finite() && fy.is_finite() && fy > -0.6 && fy < 1.4 {
            let rx = roll_c * fx + roll_s * fy;
            let ry = -roll_s * fx + roll_c * fy;
            pts.push([rx, ry]);
            if ry > -0.15 && ry < 0.45 {
                cheek_w = cheek_w.max(rx.abs());
            }
            if ry >= 0.45 && ry < 1.15 {
                jaw_w = jaw_w.max(rx.abs());
            }
        }
    }
    let mut mouth_valid = false;
    let mut mouth_center = [0.0f32; 2];
    let mut mouth_half = [0.0f32; 2];
    if mouth[2] > mouth[0] + 1e-4 && mouth[3] > mouth[1] + 1e-4 {
        mouth_valid = true;
        let mcx = ((mouth[0] + mouth[2]) * 0.5 - cx) / hx;
        let mcy = ((mouth[1] + mouth[3]) * 0.5 - cy) / hy;
        mouth_center = [roll_c * mcx + roll_s * mcy, -roll_s * mcx + roll_c * mcy];
        let mhx = ((mouth[2] - mouth[0]) * 0.5) / hx;
        let mhy = ((mouth[3] - mouth[1]) * 0.5) / hy;
        mouth_half = [
            (roll_c.abs() * mhx + roll_s.abs() * mhy) * 1.25,
            (roll_s.abs() * mhx + roll_c.abs() * mhy) * 1.25,
        ];
    }
    let yaw_ratio = yaw.abs() / std::f32::consts::FRAC_PI_2;
    let yaw_vis = 1.0 - 0.85 * smoothstep01((yaw_ratio - 0.35) / 0.43);
    let open_soft = 1.0 - 0.22 * mouth_open.clamp(0.0, 1.0);
    let shape_gain = if cheek_w > 0.05 && jaw_w > 0.05 {
        0.36 + 0.64 * smoothstep01((jaw_w / cheek_w - 0.66) / 0.22)
    } else {
        1.0
    };
    let gate = yaw_vis * open_soft * shape_gain;
    if pts.is_empty() {
        pts = FALLBACK_ANCHORS.to_vec();
    }
    let mut disp = vec![[0.0f32; 2]; cols * rows];
    for j in 0..rows {
        for i in 0..cols {
            let gx = -1.25 + 2.5 * (i as f32 / (cols - 1) as f32);
            let gy = -1.25 + 2.5 * (j as f32 / (rows - 1) as f32);
            let mut w = 0.0f32;
            for p in &pts {
                let dx = (gx - p[0]) / 0.55;
                let dy = (gy - p[1]) / 0.65;
                let e = (-0.5 * (dx * dx + dy * dy)).exp();
                if e > w {
                    w = e;
                }
            }
            // Confine slimming to the outer cheeks and jaw line: the nose, eyes and mouth
            // must not drift sideways with the contour.
            let side = smoothstep01((gx.abs() - 0.40) / 0.45);
            let vert = smoothstep01(gy / 0.40) * (1.0 - smoothstep01((gy - 0.90) / 0.35));
            let taper =
                smoothstep01((1.25 - gx.abs()) / 0.35) * smoothstep01((1.25 - gy.abs()) / 0.35);
            let pin = if mouth_valid {
                let mx = (gx - mouth_center[0]).abs() / mouth_half[0].max(1e-4);
                let my = (gy - mouth_center[1]).abs() / mouth_half[1].max(1e-4);
                1.0 - smoothstep01((mx.max(my) - 0.65) / 0.5)
            } else {
                0.0
            };
            let mag = 0.225 * w * side * vert * taper * gate * (1.0 - 0.92 * pin);
            let dir = if gx >= 0.0 { 1.0 } else { -1.0 };
            disp[j * cols + i] = [dir * mag, 0.0];
        }
    }
    for _ in 0..2 {
        let prev = disp.clone();
        for j in 0..rows {
            for i in 0..cols {
                let mut sx = 0.0f32;
                let mut sy = 0.0f32;
                let mut n = 0.0f32;
                for dj in -1i32..=1 {
                    for di in -1i32..=1 {
                        let ii = i as i32 + di;
                        let jj = j as i32 + dj;
                        if ii >= 0 && ii < cols as i32 && jj >= 0 && jj < rows as i32 {
                            let d = prev[jj as usize * cols + ii as usize];
                            sx += d[0];
                            sy += d[1];
                            n += 1.0;
                        }
                    }
                }
                disp[j * cols + i] = [sx / n, sy / n];
            }
        }
    }
    // Oil-style fixed border rings: outer 3 control rings stay zero so the field has no
    // energy at the domain border.
    for j in 0..rows {
        for i in 0..cols {
            if i < 3 || i >= cols - 3 || j < 3 || j >= rows - 3 {
                disp[j * cols + i] = [0.0, 0.0];
            }
        }
    }
    for (idx, d) in disp.iter().enumerate() {
        let vec_i = idx / 2;
        if idx % 2 == 0 {
            out[vec_i][0] = d[0];
            out[vec_i][1] = d[1];
        } else {
            out[vec_i][2] = d[0];
            out[vec_i][3] = d[1];
        }
    }
    out
}

fn sample_frame(
    frame: &[[f32; 3]],
    w: usize,
    h: usize,
    local_px: [f32; 2],
    qpx: [f32; 2],
) -> [f32; 3] {
    let u = (local_px[0] / qpx[0]).clamp(0.0, 1.0);
    let v = (local_px[1] / qpx[1]).clamp(0.0, 1.0);
    let fx = (u * w as f32 - 0.5).clamp(0.0, (w - 1) as f32);
    let fy = (v * h as f32 - 0.5).clamp(0.0, (h - 1) as f32);
    let x0 = fx.floor() as usize;
    let y0 = fy.floor() as usize;
    let x1 = (x0 + 1).min(w - 1);
    let y1 = (y0 + 1).min(h - 1);
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;
    let c00 = frame[y0 * w + x0];
    let c10 = frame[y0 * w + x1];
    let c01 = frame[y1 * w + x0];
    let c11 = frame[y1 * w + x1];
    let mut out = [0.0f32; 3];
    for i in 0..3 {
        let top = c00[i] + (c10[i] - c00[i]) * tx;
        let bottom = c01[i] + (c11[i] - c01[i]) * tx;
        out[i] = top + (bottom - top) * ty;
    }
    out
}

/// Soft lip ellipse used only to pull back the warm/bright tone on the mouth.
fn lip_attenuation(rect: &[f32; 4], local01: [f32; 2]) -> f32 {
    if rect[2] <= rect[0] + 1e-4 || rect[3] <= rect[1] + 1e-4 {
        return 1.0;
    }
    let c = [(rect[0] + rect[2]) * 0.5, (rect[1] + rect[3]) * 0.5];
    let r = [
        ((rect[2] - rect[0]) * 0.65).max(1e-4),
        ((rect[3] - rect[1]) * 0.75).max(1e-4),
    ];
    let d = (((local01[0] - c[0]) / r[0]).powi(2) + ((local01[1] - c[1]) / r[1]).powi(2)).sqrt();
    1.0 - 0.45 * (1.0 - smoothstep(0.35, 1.10, d))
}

/// Feathered uv rect mask guarding facial features from smoothing (CPU twin of the shaders).
fn rect_mask(rect: &[f32; 4], local01: [f32; 2], expand: f32) -> f32 {
    if rect[2] <= rect[0] + 1e-4 || rect[3] <= rect[1] + 1e-4 {
        return 0.0;
    }
    let c = [(rect[0] + rect[2]) * 0.5, (rect[1] + rect[3]) * 0.5];
    let h = [
        ((rect[2] - rect[0]) * 0.5 * expand).max(1e-4),
        ((rect[3] - rect[1]) * 0.5 * expand).max(1e-4),
    ];
    let d = ((local01[0] - c[0]) / h[0]).abs().max(((local01[1] - c[1]) / h[1]).abs());
    1.0 - smoothstep(0.72, 1.15, d)
}

fn smoothstep01(t: f32) -> f32 {
    let c = t.clamp(0.0, 1.0);
    c * c * (3.0 - 2.0 * c)
}

fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    if edge1 <= edge0 {
        return if x < edge0 { 0.0 } else { 1.0 };
    }
    smoothstep01((x - edge0) / (edge1 - edge0))
}

fn saturate(v: f32) -> f32 {
    v.clamp(0.0, 1.0)
}

fn sat_vec3(v: [f32; 3]) -> [f32; 3] {
    [saturate(v[0]), saturate(v[1]), saturate(v[2])]
}

fn lerp3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

fn average3(values: [[f32; 3]; 4]) -> [f32; 3] {
    let mut out = [0.0f32; 3];
    for value in values {
        out[0] += value[0];
        out[1] += value[1];
        out[2] += value[2];
    }
    [out[0] * 0.25, out[1] * 0.25, out[2] * 0.25]
}

fn luma(c: [f32; 3]) -> f32 {
    c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722
}

fn basis4(t: f32) -> [f32; 4] {
    let c = t.clamp(0.0, 1.0);
    let om = 1.0 - c;
    let c2 = c * c;
    let c3 = c2 * c;
    [
        om * om * om / 6.0,
        (3.0 * c3 - 6.0 * c2 + 4.0) / 6.0,
        (-3.0 * c3 + 3.0 * c2 + 3.0 * c + 1.0) / 6.0,
        c3 / 6.0,
    ]
}

fn srgb_to_linear(v: f32) -> f32 {
    if v > 0.04045 {
        ((v + 0.055) / 1.055).powf(2.4)
    } else {
        v / 12.92
    }
}

fn linear_to_srgb(v: f32) -> f32 {
    let c = v.max(0.0);
    if c > 0.0031308 {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    } else {
        12.92 * c
    }
}

fn rs_lab(rgb: [f32; 3]) -> [f32; 3] {
    let c = [
        srgb_to_linear(rgb[0]),
        srgb_to_linear(rgb[1]),
        srgb_to_linear(rgb[2]),
    ];
    let xyz = [
        (c[0] * 0.4124564 + c[1] * 0.3575761 + c[2] * 0.1804375) / 0.95047,
        c[0] * 0.2126729 + c[1] * 0.7151522 + c[2] * 0.0721750,
        (c[0] * 0.0193339 + c[1] * 0.1191920 + c[2] * 0.9503041) / 1.08883,
    ];
    let f = xyz.map(|v| {
        if v > 0.008856 {
            v.max(0.0).cbrt()
        } else {
            7.787037 * v + 16.0 / 116.0
        }
    });
    [
        116.0 * f[1] - 16.0,
        500.0 * (f[0] - f[1]),
        200.0 * (f[1] - f[2]),
    ]
}

fn lab_to_rgb(lab: [f32; 3]) -> [f32; 3] {
    let y = (lab[0] + 16.0) / 116.0;
    let f = [y + lab[1] / 500.0, y, y - lab[2] / 200.0];
    let scales = [0.95047, 1.0, 1.08883];
    let xyz = [
        (if f[0] > 6.0 / 29.0 {
            f[0] * f[0] * f[0]
        } else {
            (f[0] - 16.0 / 116.0) / 7.787037
        }) * scales[0],
        (if f[1] > 6.0 / 29.0 {
            f[1] * f[1] * f[1]
        } else {
            (f[1] - 16.0 / 116.0) / 7.787037
        }) * scales[1],
        (if f[2] > 6.0 / 29.0 {
            f[2] * f[2] * f[2]
        } else {
            (f[2] - 16.0 / 116.0) / 7.787037
        }) * scales[2],
    ];
    let rgb = [
        (xyz[0] * 3.2404542 + xyz[1] * -1.5371385 + xyz[2] * -0.4985314),
        (xyz[0] * -0.9692660 + xyz[1] * 1.8760108 + xyz[2] * 0.0415560),
        (xyz[0] * 0.0556434 + xyz[1] * -0.2040259 + xyz[2] * 1.0572252),
    ];
    sat_vec3([
        linear_to_srgb(rgb[0]),
        linear_to_srgb(rgb[1]),
        linear_to_srgb(rgb[2]),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid_frame(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..w * h {
            out.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
        }
        out
    }

    fn pixel(frame: &[u8], w: usize, x: usize, y: usize) -> [u8; 3] {
        let i = (y * w + x) * 4;
        [frame[i], frame[i + 1], frame[i + 2]]
    }

    fn luma8(rgb: [u8; 3]) -> f32 {
        rgb[0] as f32 * 0.299 + rgb[1] as f32 * 0.587 + rgb[2] as f32 * 0.114
    }

    #[test]
    fn identity_amounts_are_byte_for_byte_noop() {
        let mut frame = solid_frame(8, 8, [205, 150, 120]);
        let original = frame.clone();
        let changed = apply_beauty_rgba(
            8,
            8,
            &mut frame,
            BeautyAmounts::default(),
            &BeautyFaceGeometry::default(),
        )
        .unwrap();
        assert!(!changed);
        assert_eq!(frame, original);
        assert!(!BeautyAmounts {
            smooth: 0.001,
            ..Default::default()
        }
        .is_active());
        assert!(BeautyAmounts {
            clarity: 0.002,
            ..Default::default()
        }
        .is_active());
        assert_eq!(
            BeautyAmounts::from_array([0.1, 0.2, 0.3, 0.4, 0.5]).to_array(),
            [0.1, 0.2, 0.3, 0.4, 0.5]
        );
    }

    #[test]
    fn rejects_empty_and_short_frames() {
        let mut empty = [];
        assert_eq!(
            apply_beauty_rgba(
                0,
                4,
                &mut empty,
                BeautyAmounts {
                    smooth: 1.0,
                    ..Default::default()
                },
                &BeautyFaceGeometry::default()
            ),
            Err(BeautyFrameError::EmptyFrame)
        );
        let mut short = vec![0u8; 15];
        assert_eq!(
            apply_beauty_rgba(
                2,
                2,
                &mut short,
                BeautyAmounts {
                    tone: 1.0,
                    ..Default::default()
                },
                &BeautyFaceGeometry::default()
            ),
            Err(BeautyFrameError::BufferTooSmall {
                needed: 16,
                actual: 15
            })
        );
    }

    #[test]
    fn fallback_slim_grid_is_bounded_symmetric_and_vertical_masked() {
        let pairs = fallback_slim_pairs();
        let mut any = false;
        for j in 0..BEAUTY_SLIM_ROWS {
            for i in 0..BEAUTY_SLIM_COLS {
                let idx = j * BEAUTY_SLIM_COLS + i;
                let pair = pairs[idx >> 1];
                let d = if idx % 2 == 0 {
                    [pair[0], pair[1]]
                } else {
                    [pair[2], pair[3]]
                };
                assert!(d[0].is_finite() && d[1].is_finite());
                assert!(d[0].abs() <= 0.16 + 1e-5);
                assert_eq!(d[1], 0.0);
                let gx = -1.25 + 2.5 * (i as f32 / (BEAUTY_SLIM_COLS - 1) as f32);
                if gx > 0.01 {
                    assert!(d[0] >= 0.0, "right side pulls right: {d:?}");
                }
                if gx < -0.01 {
                    assert!(d[0] <= 0.0, "left side pulls left: {d:?}");
                }
                if j == 0 {
                    assert_eq!(d[0], 0.0);
                }
                any |= d[0].abs() > 1e-4;
            }
        }
        assert!(any, "fallback grid must produce a non-zero field");
    }

    #[test]
    fn build_slim_pairs_rejects_missing_face_and_clamps_contour() {
        assert_eq!(
            build_slim_pairs([0.0; 4], &[], [0.0; 4], [0.0; 4], [0.0; 4], 0.0, 0.0),
            [[0.0; 4]; BEAUTY_SLIM_PAIR_VECS]
        );
        let contour = [[0.3, 0.4], [f32::NAN, 0.5], [0.7, 0.5], [0.5, 5.0]];
        let pairs = build_slim_pairs(
            [0.25, 0.2, 0.75, 0.8],
            &contour,
            [0.0; 4],
            [0.0; 4],
            [0.0; 4],
            0.0,
            0.0,
        );
        assert!(pairs.iter().flatten().all(|v| v.is_finite()));
        assert!(pairs.iter().any(|p| p[0].abs() > 1e-4 || p[2].abs() > 1e-4));
    }

    #[test]
    fn brightening_lifts_skin_and_global_shadows_but_not_highlights() {
        let skin = [205u8, 150, 120];
        let mut frame = solid_frame(32, 32, skin);
        // Dark non-skin corner: global shadow lift brightens it too, without making it skin.
        for y in 0..4 {
            for x in 0..4 {
                let i = (y * 32 + x) * 4;
                frame[i..i + 3].copy_from_slice(&[40, 80, 200]);
            }
        }
        // Near-white highlight: the shadow lift rolls off to almost nothing here.
        for y in 0..4 {
            for x in 28..32 {
                let i = (y * 32 + x) * 4;
                frame[i..i + 3].copy_from_slice(&[248, 248, 248]);
            }
        }
        let before = frame.clone();
        let changed = apply_beauty_rgba(
            32,
            32,
            &mut frame,
            BeautyAmounts {
                brighten: 1.0,
                ..Default::default()
            },
            &BeautyFaceGeometry::default(),
        )
        .unwrap();
        assert!(changed);
        let dark = pixel(&frame, 32, 0, 0);
        let dark_before = pixel(&before, 32, 0, 0);
        for c in 0..3 {
            assert!(
                dark[c] > dark_before[c],
                "global shadow lift should raise dark blue: {dark_before:?} -> {dark:?}"
            );
        }
        assert!(dark[2] > dark[0] + 100, "blue should stay blue: {dark:?}");
        assert_eq!(
            pixel(&frame, 32, 30, 1),
            pixel(&before, 32, 30, 1),
            "near-white highlight must stay unchanged"
        );
        let after_skin = pixel(&frame, 32, 16, 16);
        assert!(
            luma8(after_skin) > luma8(skin) + 5.0,
            "skin should brighten: {skin:?} -> {after_skin:?}"
        );
    }

    #[test]
    fn tracked_face_brightens_inside_soft_ellipse_and_pulls_tone_back_on_lips() {
        let face = [0.25, 0.15, 0.75, 0.85];
        let geometry = BeautyFaceGeometry {
            face,
            eye_left: [0.35, 0.35, 0.45, 0.43],
            eye_right: [0.55, 0.35, 0.65, 0.43],
            mouth: [0.42, 0.60, 0.58, 0.68],
            ..Default::default()
        };
        let skin = [205u8, 150, 120];
        let mut frame = solid_frame(64, 64, skin);
        let original = frame.clone();
        let amounts = BeautyAmounts {
            brighten: 1.0,
            tone: 1.0,
            ..Default::default()
        };
        apply_beauty_rgba(64, 64, &mut frame, amounts, &geometry).unwrap();
        // Corner is far outside the face ellipse: it gets only the small global shadow lift,
        // not the skin brightening.
        let corner = pixel(&frame, 64, 1, 1);
        let corner_before = pixel(&original, 64, 1, 1);
        for c in 0..3 {
            let delta = corner[c] as i32 - corner_before[c] as i32;
            assert!(
                (0..=2).contains(&delta),
                "corner should get only a slight global lift: {corner_before:?} -> {corner:?}"
            );
        }
        // Cheek inside the ellipse brightens.
        assert!(luma8(pixel(&frame, 64, 32, 34)) > luma8(skin));
        // The lip ellipse pulls the tone/brighten back on the mouth, while a pixel just
        // above the lips gets the full skin lift.
        let lip = luma8(pixel(&frame, 64, 32, 41));
        let above = luma8(pixel(&frame, 64, 32, 37));
        assert!(
            lip < above,
            "lips should receive less lift than surrounding skin: lip {lip} vs above {above}"
        );
        assert!(above > luma8(skin), "skin above the lips should brighten");

        // Luminance-guided smoothing removes skin noise while a dark eye keeps its edge.
        let mut noisy = solid_frame(64, 64, skin);
        for y in 20..44 {
            for x in 18..46 {
                let n = if (x + y) % 2 == 0 { 8i16 } else { -8i16 };
                let i = (y as usize * 64 + x as usize) * 4;
                for c in 0..3 {
                    noisy[i + c] = (skin[c] as i16 + n).clamp(0, 255) as u8;
                }
            }
        }
        for y in 23..28 {
            for x in 23..28 {
                let i = (y * 64 + x) * 4;
                noisy[i..i + 3].copy_from_slice(&[45, 35, 30]);
            }
        }
        let base = noisy.clone();
        apply_beauty_rgba(
            64,
            64,
            &mut noisy,
            BeautyAmounts {
                smooth: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let delta = |x: usize, y: usize| -> i32 {
            let a = pixel(&noisy, 64, x, y);
            let b = pixel(&base, 64, x, y);
            (a[0] as i32 - b[0] as i32).abs()
                + (a[1] as i32 - b[1] as i32).abs()
                + (a[2] as i32 - b[2] as i32).abs()
        };
        let eye_center = delta(25, 25);
        let cheek = delta(34, 30);
        assert!(cheek > 0, "cheek should be smoothed");
        assert!(
            eye_center * 4 < cheek,
            "dark eye edge should stay sharp: eye {eye_center} vs cheek {cheek}"
        );
    }

    #[test]
    fn full_smooth_even_skin_texture_and_clarity_does_not_amplify_plain_skin() {
        let geometry = BeautyFaceGeometry {
            face: [0.25, 0.15, 0.75, 0.85],
            ..Default::default()
        };
        let skin = [205u8, 150, 120];
        let mut base = solid_frame(128, 128, skin);
        for y in 24..104 {
            for x in 24..104 {
                let n = if (x * 3 + y * 5) % 2 == 0 { 12i16 } else { -12i16 };
                let i = (y * 128 + x) * 4;
                for c in 0..3 {
                    base[i + c] = (skin[c] as i16 + n).clamp(0, 255) as u8;
                }
            }
        }
        let variance = |frame: &[u8]| -> f64 {
            let mut count = 0.0f64;
            let mut sum = 0.0f64;
            let mut sum2 = 0.0f64;
            for y in 36..92 {
                for x in 36..92 {
                    let l = luma8(pixel(frame, 128, x, y)) as f64;
                    count += 1.0;
                    sum += l;
                    sum2 += l * l;
                }
            }
            sum2 / count - (sum / count).powi(2)
        };
        let smoothed = {
            let mut frame = base.clone();
            apply_beauty_rgba(
                128,
                128,
                &mut frame,
                BeautyAmounts {
                    smooth: 1.0,
                    ..Default::default()
                },
                &geometry,
            )
            .unwrap();
            frame
        };
        let clear = {
            let mut frame = base.clone();
            apply_beauty_rgba(
                128,
                128,
                &mut frame,
                BeautyAmounts {
                    clarity: 1.0,
                    ..Default::default()
                },
                &geometry,
            )
            .unwrap();
            frame
        };
        let v0 = variance(&base);
        let vs = variance(&smoothed);
        let vc = variance(&clear);
        assert!(
            vs < v0 * 0.6,
            "smooth 100% should visibly even skin texture: {v0:.1} -> {vs:.1}"
        );
        assert!(
            (vc - v0).abs() < v0 * 0.02,
            "clarity should leave plain skin alone when no eye/lip is tracked: {v0:.1} -> {vc:.1}"
        );
    }

    #[test]
    fn smoothing_blends_yellow_blemishes_and_clarity_does_not_amplify_them() {
        let geometry = BeautyFaceGeometry {
            face: [0.1, 0.05, 0.9, 0.95],
            eye_left: [0.34, 0.34, 0.44, 0.42],
            eye_right: [0.56, 0.34, 0.66, 0.42],
            mouth: [0.0; 4],
            ..Default::default()
        };
        let skin = [205u8, 150, 120];
        let spot = [225u8, 185, 95];
        // Use a 1080p-scale face (~410 px wide) so the tight pore-radius kernel spans
        // several pixels; at 128 px the same radius is only 1 px and cannot reach past a
        // 3x3 blemish, which is expected for a pore-scale filter.
        let mut base = solid_frame(512, 512, skin);
        for y in 255..258 {
            for x in 255..258 {
                let i = (y * 512 + x) * 4;
                base[i..i + 3].copy_from_slice(&spot);
            }
        }
        let centre = |frame: &[u8]| -> f32 {
            let p = pixel(frame, 512, 256, 256);
            p[2] as f32 - p[0] as f32
        };
        let skin_blue_red = {
            let p = pixel(&base, 512, 80, 80);
            p[2] as f32 - p[0] as f32
        };
        let contrast = |frame: &[u8]| -> f32 { (centre(frame) - skin_blue_red).abs() };
        let mut smoothed = base.clone();
        apply_beauty_rgba(
            512,
            512,
            &mut smoothed,
            BeautyAmounts {
                smooth: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let before = contrast(&base);
        let after = contrast(&smoothed);
        assert!(
            after < before * 0.9,
            "smoothing should blend a yellow blotch into nearby skin: {before:.1} -> {after:.1}"
        );

        let mut clear = base.clone();
        apply_beauty_rgba(
            512,
            512,
            &mut clear,
            BeautyAmounts {
                clarity: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let cleared = contrast(&clear);
        assert!(
            (cleared - before).abs() < 0.1,
            "clarity (eye/lip only) must not amplify a skin blotch: {before:.1} -> {cleared:.1}"
        );
    }

    #[test]
    fn dark_clothes_inside_tracked_face_ellipse_get_global_lift_only() {
        let geometry = BeautyFaceGeometry {
            face: [0.12, 0.08, 0.88, 0.92],
            ..Default::default()
        };
        let cloth = [14u8, 16, 22];
        let mut frame = solid_frame(128, 128, cloth);
        let base = frame.clone();
        apply_beauty_rgba(
            128,
            128,
            &mut frame,
            BeautyAmounts {
                smooth: 1.0,
                brighten: 1.0,
                tone: 1.0,
                slim: 1.0,
                clarity: 1.0,
            },
            &geometry,
        )
        .unwrap();
        let before = pixel(&base, 128, 64, 64);
        let after = pixel(&frame, 128, 64, 64);
        let deltas: [i32; 3] = [
            after[0] as i32 - before[0] as i32,
            after[1] as i32 - before[1] as i32,
            after[2] as i32 - before[2] as i32,
        ];
        // The global shadow lift opens dark cloth by ~21 levels at the default look, equally
        // across channels; the skin-only beauty passes must add nothing on top of it.
        for d in deltas {
            assert!(
                (19..=23).contains(&d),
                "dark cloth should get only the global lift: {before:?} -> {after:?}"
            );
        }
        assert!(
            deltas.iter().max().unwrap() - deltas.iter().min().unwrap() <= 1,
            "global lift must stay neutral on cloth chroma: {before:?} -> {after:?}"
        );
    }

    #[test]
    fn clarity_sharpens_eye_detail_and_protects_it_from_smoothing() {
        let geometry = BeautyFaceGeometry {
            face: [0.25, 0.15, 0.75, 0.85],
            eye_left: [0.35, 0.35, 0.50, 0.50],
            ..Default::default()
        };
        let skin = [205u8, 150, 120];
        let mut base = solid_frame(128, 128, skin);
        for y in 24..104 {
            for x in 24..104 {
                let n = if (x + y) % 2 == 0 { 10i16 } else { -10i16 };
                let i = (y * 128 + x) * 4;
                for c in 0..3 {
                    base[i + c] = (skin[c] as i16 + n).clamp(0, 255) as u8;
                }
            }
        }
        let fine_contrast = |frame: &[u8], x0: usize, x1: usize, y0: usize, y1: usize| -> f64 {
            let mut total = 0.0f64;
            let mut count = 0.0f64;
            for y in y0..y1 {
                for x in x0..x1 {
                    let a = luma8(pixel(frame, 128, x, y)) as f64;
                    let b = luma8(pixel(frame, 128, x + 1, y)) as f64;
                    total += (a - b).abs();
                    count += 1.0;
                }
            }
            total / count
        };
        let mut smooth_only = base.clone();
        apply_beauty_rgba(
            128,
            128,
            &mut smooth_only,
            BeautyAmounts {
                smooth: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let mut smooth_and_clear = base.clone();
        apply_beauty_rgba(
            128,
            128,
            &mut smooth_and_clear,
            BeautyAmounts {
                smooth: 1.0,
                clarity: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let raw_eye = fine_contrast(&base, 48, 62, 48, 62);
        let smoothed_eye = fine_contrast(&smooth_only, 48, 62, 48, 62);
        let cleared_eye = fine_contrast(&smooth_and_clear, 48, 62, 48, 62);
        let raw_skin = fine_contrast(&base, 70, 88, 62, 82);
        let smoothed_skin = fine_contrast(&smooth_only, 70, 88, 62, 82);
        let cleared_skin = fine_contrast(&smooth_and_clear, 70, 88, 62, 82);
        assert!(
            (smoothed_eye - raw_eye).abs() < raw_eye * 0.15,
            "eye region is protected from smoothing: {raw_eye:.2} -> {smoothed_eye:.2}"
        );
        assert!(
            cleared_eye > raw_eye * 1.05,
            "clarity should sharpen eye detail: {raw_eye:.2} -> {cleared_eye:.2}"
        );
        assert!(
            smoothed_skin < raw_skin * 0.6,
            "full smoothing should soften plain skin texture: {raw_skin:.2} -> {smoothed_skin:.2}"
        );
        assert!(
            (cleared_skin - smoothed_skin).abs() < smoothed_skin * 0.03,
            "clarity must not re-sharpen plain skin: {smoothed_skin:.2} -> {cleared_skin:.2}"
        );
    }

    #[test]
    fn slimming_warps_only_inside_the_face_domain() {
        let mut frame = solid_frame(96, 96, [205, 150, 120]);
        // Dark vertical stripes through the face sides so the warp has edges to move.
        for y in 18..82 {
            for x in [34usize, 36, 58, 60] {
                let i = (y * 96 + x) * 4;
                frame[i..i + 3].copy_from_slice(&[70, 50, 40]);
            }
        }
        let original = frame.clone();
        apply_beauty_rgba(
            96,
            96,
            &mut frame,
            BeautyAmounts {
                slim: 1.0,
                ..Default::default()
            },
            &BeautyFaceGeometry::default(),
        )
        .unwrap();
        assert_eq!(pixel(&frame, 96, 2, 2), pixel(&original, 96, 2, 2));
        assert_eq!(pixel(&frame, 96, 94, 94), pixel(&original, 96, 94, 94));
        let changed = (0..96 * 96).any(|i| frame[i * 4..i * 4 + 3] != original[i * 4..i * 4 + 3]);
        assert!(changed, "slimming must move pixels inside the face domain");
    }

    #[test]
    fn clarity_boosts_eye_detail_more_than_plain_skin() {
        let geometry = BeautyFaceGeometry {
            face: [0.25, 0.15, 0.75, 0.85],
            eye_left: [0.35, 0.35, 0.45, 0.43],
            eye_right: [0.55, 0.35, 0.65, 0.43],
            mouth: [0.0; 4],
            ..Default::default()
        };
        let skin = [205u8, 150, 120];
        let mut base = solid_frame(64, 64, skin);
        // Add a fine dark/light feature inside the left eye box.
        for x in 24..30 {
            let i = (25 * 64 + x) * 4;
            base[i..i + 3].copy_from_slice(&[60, 45, 40]);
        }
        let mut enhanced = base.clone();
        apply_beauty_rgba(
            64,
            64,
            &mut enhanced,
            BeautyAmounts {
                clarity: 1.0,
                ..Default::default()
            },
            &geometry,
        )
        .unwrap();
        let b = pixel(&base, 64, 27, 24);
        let e = pixel(&enhanced, 64, 27, 24);
        assert!(
            luma8(e) > luma8(b),
            "feature pixel should gain contrast: {b:?} -> {e:?}"
        );
        // Flat skin away from features has no local detail to boost.
        let b2 = pixel(&base, 64, 32, 34);
        let e2 = pixel(&enhanced, 64, 32, 34);
        assert!((luma8(e2) - luma8(b2)).abs() <= 3.0);
    }

    #[test]
    fn capability_contract_matches_output_backend() {
        assert!(software_beauty_available());
        let support = crate::camera_effects::support();
        assert_eq!(support.beauty, beauty_backend().is_some());
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        assert_eq!(beauty_backend(), Some(BeautyBackend::NativeGpu));
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        assert_eq!(beauty_backend(), None);
    }

    #[test]
    fn hlsl_layer_shader_declares_the_beauty_contract() {
        let hlsl = include_str!("shaders.hlsl");
        let start = hlsl.find("cbuffer Layer").expect("cbuffer Layer");
        let end = hlsl[start..].find("};").expect("cbuffer end") + start;
        let block = &hlsl[start..end];
        let mut cursor = 0;
        for field in [
            " dst;",
            " src;",
            " quad_px;",
            " radius_px;",
            " mode;",
            " color;",
            " fx;",
            " src_prev;",
            " dst_prev;",
            " mb;",
            " trail_a;",
            " trail_b;",
            " trail_mb;",
            " face;",
            " eye_l;",
            " eye_r;",
            " mouth;",
            " slim_meta;",
            " slim_pairs[",
        ] {
            let at = block[cursor..]
                .find(field)
                .unwrap_or_else(|| panic!("cbuffer Layer missing `{field}` after offset {cursor}"))
                + cursor;
            cursor = at + field.len();
        }
        assert!(hlsl.contains("beauty_sample_yuv("));
        assert!(hlsl.contains("beauty_rect_mask("));
        assert!(hlsl.contains("bs_lab("));
        assert!(hlsl.contains("float2 fg_mask_uv = uv_now;"));
        assert!(hlsl.contains("rgb = saturate(out_rgb);"));
        assert!(hlsl.contains("float2 mask_uv = fg_mask_uv / max(fx.xy, 1e-6);"));
    }

    #[test]
    fn fallback_layer_cb_packs_clamped_amounts_and_grid() {
        let mut cb = LayerCB::default();
        assert!(!apply_beauty_layer_fallback(
            &mut cb,
            [0.0, 0.0005, f32::NAN, 0.0, 0.0]
        ));
        assert_eq!(cb.trail_a, [0.0; 4]);
        assert_eq!(cb.trail_b, [0.0; 4]);
        assert_eq!(cb.slim_meta, [0.0; 4]);

        assert!(apply_beauty_layer_fallback(
            &mut cb,
            [1.4, -0.2, 0.5, 0.75, 2.0]
        ));
        assert_eq!(cb.trail_a, [1.0, 0.0, 0.5, 0.75]);
        assert_eq!(cb.trail_b, [1.0, 0.0, 0.0, 0.0]);
        assert_eq!(cb.face, [0.0; 4]);
        assert_eq!(cb.eye_l, [0.0; 4]);
        assert_eq!(cb.eye_r, [0.0; 4]);
        assert_eq!(cb.mouth, [0.0; 4]);
        assert_eq!(
            cb.slim_meta,
            [BEAUTY_SLIM_COLS as f32, BEAUTY_SLIM_ROWS as f32, 1.0, BEAUTY_SLIM_MAX]
        );
        assert_eq!(cb.slim_pairs, fallback_slim_pairs());
        assert!(cb.slim_pairs.iter().flatten().any(|v| v.abs() > 1e-4));
    }

    #[test]
    fn linux_layer_shader_validates_with_beauty_fields() {
        for models in ["false", "true"] {
            let src = format!(
                "const LAYER_MODELS: bool = {models};\n{}",
                include_str!("vk_shaders/layer.wgsl")
            );
            let module = naga::front::wgsl::parse_str(&src).expect("layer.wgsl parses");
            naga::valid::Validator::new(
                naga::valid::ValidationFlags::all(),
                naga::valid::Capabilities::empty(),
            )
            .validate(&module)
            .unwrap_or_else(|e| panic!("layer.wgsl validates (models={models}): {e:?}"));
        }
    }
}
