//! Caméra : conversion des codes RGB BT.709 vers l'espace de travail sRGB.
//!
//! La caméra (Chromium getUserMedia, WebM enregistré avec les mêmes codes) livre des valeurs
//! RGB encodées BT.709. AVFoundation/QuickTime les affiche après passage ColorSync en sRGB ;
//! afficher ces codes directement comme du sRGB décale les ombres et les demi-teintes. Cette
//! rampe 256 entrées reproduit cette conversion, comme `cameraWorkingRGB` d'Oil Studio :
//! ColorSync sur macOS, identité ailleurs (tant que les backends Windows/Linux n'ont pas la
//! même couche de gestion des couleurs).
//!
//! Les shaders (Metal pour le compositeur, WebGL pour la preview live) échantillonnent la même
//! table : preview, prévisualisation éditeur et export restent alignés.

/// Nombre d'entrées de la rampe (niveaux 0..255).
pub const CAMERA_COLOR_LUT_SIZE: usize = 256;

/// Rampe BT.709 -> sRGB, une entrée par code d'entrée 0..255.
pub type CameraColorLut = [f32; CAMERA_COLOR_LUT_SIZE];

fn identity_lut() -> CameraColorLut {
    let mut lut = [0.0f32; CAMERA_COLOR_LUT_SIZE];
    for (i, entry) in lut.iter_mut().enumerate() {
        *entry = i as f32 / 255.0;
    }
    lut
}

#[cfg(target_os = "macos")]
extern "C" {
    fn openscreen_camera_bt709_to_srgb_lut(out: *mut f32) -> bool;
}

/// Rampe de travail de la caméra, calculée une fois. ColorSync sur macOS ; identité si la
/// conversion n'est pas disponible (le rendu reste alors l'ancien comportement).
pub fn camera_working_lut() -> CameraColorLut {
    use std::sync::OnceLock;
    static LUT: OnceLock<CameraColorLut> = OnceLock::new();
    *LUT.get_or_init(|| {
        #[cfg(target_os = "macos")]
        {
            let mut lut = [0.0f32; CAMERA_COLOR_LUT_SIZE];
            let ok = unsafe { openscreen_camera_bt709_to_srgb_lut(lut.as_mut_ptr()) };
            if ok {
                return lut;
            }
            eprintln!(
                "[compositor] ColorSync BT.709->sRGB lookup unavailable; camera keeps BT.709 codes"
            );
        }
        identity_lut()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lookup_has_endpoints_and_is_monotonic() {
        let lut = camera_working_lut();
        assert_eq!(lut.len(), CAMERA_COLOR_LUT_SIZE);
        assert!(lut[0].abs() < 1e-5);
        assert!((lut[255] - 1.0).abs() < 1e-3, "white stayed at {}", lut[255]);
        for pair in lut.windows(2) {
            assert!(pair[1] >= pair[0], "lut must stay monotonic: {:?}", pair);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_lookup_converts_bt709_to_srgb_through_colorsync() {
        let lut = camera_working_lut();
        // ColorSync ITU-R BT.709 -> sRGB maps code 128 (0.502) to ~0.4746, unlike identity.
        assert!(
            (lut[128] - 0.47457).abs() < 0.002,
            "expected ColorSync BT.709->sRGB ramp at 128, got {}",
            lut[128]
        );
    }
}
