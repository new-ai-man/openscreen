//! What each compiled compositor backend can render for the webcam look
//! (`Scene.webcam_beauty` and `Scene.webcam_avatar`).
//!
//! This is the capability contract behind RM-005. The renderer used to decide whether a
//! recording could keep the raw camera plus a look snapshot by asking the platform
//! (`darwin`), which only stayed true while macOS was the sole backend rendering the
//! effects. Asking the compiled backend keeps that answer honest once Windows or Linux
//! gains either renderer, and lets the renderer fall back to the already-processed camera
//! stream everywhere else.
//!
//! Add a field here only alongside the backend renderer it describes; never guess from
//! the platform in the renderer.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CameraEffectsSupport {
    /// The native beauty pass (smoothing, tone, clarity, slimming) is rendered.
    pub beauty: bool,
    /// The native virtual avatar renderer (procedural + GLB) is rendered.
    pub avatar: bool,
    /// Per-frame face detection feeds the live camera preview and avatar tracking.
    pub face_tracking: bool,
}

/// Capabilities of the compositor compiled for this target.
///
/// - macOS: Metal + Apple Vision render beauty and the virtual avatar, and supply face
///   tracking.
/// - Linux: the wgpu compositor renders beauty through its WGSL pass on both the preview
///   and the export paths; the virtual avatar and face tracking are still unimplemented.
///   The pass is compile-validated with naga and covered by the shared layer packing, but
///   has not been verified on Linux hardware yet.
/// - Windows: the beauty fields are wired into the D3D11 webcam draw and the HLSL pass is
///   present, but it has not been compiled by FXC or verified on Windows hardware yet, so
///   capability advertisement stays off (RM-005). Neither `webcam_avatar` nor face
///   detection has a Windows renderer; the portable CPU beauty fallback is available as a
///   building block.
/// - Where native beauty is unavailable (Windows and other targets), recording keeps using
///   the renderer-processed camera stream.
#[cfg(target_os = "macos")]
pub const fn support() -> CameraEffectsSupport {
    CameraEffectsSupport {
        beauty: true,
        avatar: true,
        face_tracking: true,
    }
}

#[cfg(target_os = "linux")]
pub const fn support() -> CameraEffectsSupport {
    CameraEffectsSupport {
        beauty: true,
        avatar: false,
        face_tracking: false,
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
pub const fn support() -> CameraEffectsSupport {
    CameraEffectsSupport {
        beauty: false,
        avatar: false,
        face_tracking: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn support_matches_the_compiled_backend() {
        let support = support();
        #[cfg(target_os = "macos")]
        assert_eq!(
            support,
            CameraEffectsSupport {
                beauty: true,
                avatar: true,
                face_tracking: true,
            }
        );
        #[cfg(target_os = "linux")]
        assert_eq!(
            support,
            CameraEffectsSupport {
                beauty: true,
                avatar: false,
                face_tracking: false,
            }
        );
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        assert_eq!(
            support,
            CameraEffectsSupport {
                beauty: false,
                avatar: false,
                face_tracking: false,
            }
        );
    }

    #[test]
    fn face_tracking_agrees_with_the_face_detector() {
        // `vision_face_from_rgba` is the only detector the compositor exposes; a target
        // without it cannot claim face tracking.
        assert_eq!(support().face_tracking, cfg!(target_os = "macos"));
    }
}
