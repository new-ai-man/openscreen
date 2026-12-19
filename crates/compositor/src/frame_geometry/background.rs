//! Paramètres live, clé de cache du fond et dégradés.

use super::cache_keys::LayerCB;
use super::color::parse_hex;

// Les quatre items qui suivent existaient en DOUBLE, un exemplaire par backend, et les
// commentaires macOS affirmaient « mêmes champs et même layout » puis « mêmes formules ».
// Les deux affirmations étaient fausses sur trois valeurs :
//
//     bg_color défaut          windows [0.10, 0.11, 0.14, 1.0]   macos [0, 0, 0, 0]
//     has_webcam défaut        windows true                       macos false
//     webcam_shape_code(_)     windows 3 ("rounded")              macos 0 ("rectangle")
//
// La troisième est celle qui mord : `live_params_from_scene` l'appelle, et `webcam_shape`
// vaut "rounded" par défaut côté app — donc la même scène décrivait une caméra arrondie
// sur Windows et rectangulaire sur macOS. Les valeurs Windows font foi : c'est le backend
// qui rend en production aujourd'hui.

/// Valeurs continues pilotées par l'inspector (celles qui étaient codées en dur dans
/// `compose_frame`). Le défaut reproduit le rendu actuel → bench/export inchangés.
/// Les booléens/taps (fond flouté, ombre on/off, coins on/off, motion blur) restent
/// portés par le `Cfg` que le thread live reconstruit depuis les switches.
#[derive(Clone, Copy)]
pub struct LiveParams {
    pub bg_color: [f32; 4],       // fond plat (mode couleur) quand non flouté
    pub shadow_scale: f32,        // multiplie l'opacité des ombres (1 = défaut, 0 = off)
    pub radius_scale: f32,        // multiplie le rayon des coins (1 = défaut, 0 = carré)
    pub padding: f32,             // 0..1 : inset supplémentaire du screen (0 = défaut fixture)
    pub webcam_size_scale: f32,   // multiplie la taille de la webcam (1 = défaut)
    pub webcam_mirror: bool,      // miroir horizontal de la webcam
    pub webcam_shape: u32,        // 0=rect, 1=circle, 2=square, 3=rounded (défaut)
    /// Beauty pass on the camera layer: [smooth, brighten, tone, slim, clarity], all zero = off.
    /// Zeroes keep the old camera output bit-for-bit (the shader skips the pass).
    pub webcam_beauty: [f32; 5],
    /// Virtual camera avatar: [enabled (0/1), size]. [0, 1] keeps the camera picture.
    pub webcam_avatar: [f32; 2],
    pub cursor_size_scale: f32,   // multiplie la taille du curseur (1 = défaut)
    pub cursor_bounce_scale: f32, // multiplie l'amplitude du click-bounce (1 = défaut, 0 = off)
    /// 0..1 : flou de mouvement DU CURSEUR (indépendant du motion blur écran/`cfg.mblur_n`).
    /// Approximé par le même mécanisme de traînée fantôme (taps décalés le long de la
    /// vélocité), pas par un flou gaussien variable comme le canvas web — plus simple à
    /// réutiliser côté GPU, effet de streak équivalent.
    pub cursor_motion_blur: f32,
    /// Flèche modélisée en 3D (mode 15, cf. `plan_cursor`). `false` = le sprite plat d'avant.
    pub cursor_model3d: bool,
    /// Masquage auto du curseur en cas d'inactivité.
    pub cursor_auto_hide: bool,
    /// False when the "webcam" decoder is actually just the screen video again (the TS side
    /// falls `webcamPath` back to the screen asset's own path when a clip has no real camera,
    /// purely so the decoder pipeline has something valid to open) — drawing the PiP box in
    /// that case duplicates the screen video into its own corner. Derived per clip from the
    /// screen/webcam paths via `webcam_is_real`: in `live.rs` for the preview, in
    /// `timeline_walk.rs` for every export. Defaults `true` (draw) so fixture/bench renders
    /// and any caller that never sets it keep their old behavior.
    pub has_webcam: bool,
}

fn same_source_path(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Période commune des mouvements de fond (s). Chaque période du shader (6, 10, 12, 15, 20,
/// 30 s) la divise, donc replier le temps dessus ne crée aucun raccord visible — et garde au
/// shader un temps borné, là où un `f32` de plusieurs heures perdrait la finesse du bruit.
pub const WALLPAPER_MOTION_PERIOD_S: f32 = 120.0;

/// Ce qui décide à lui seul du fond composé — sa description, la force de son flou, la couleur
/// de repli, la taille de rendu —, gardé avec sa copie (`bg_cache`) : tant que le fond demandé
/// lui est égal, le backend recopie le fond de la frame d'avant au lieu de le redessiner, ce qui
/// coûtait plus que l'écran lui-même (1,65 ms par frame 1080p sur une Radeon 610M, un wallpaper
/// 4K échantillonné sans mips).
///
/// La comparaison de chaque frame (`matches`) ne construit ni ne copie rien : une image en data
/// URI pèse plusieurs Mo. Seul `of`, au moment de garder un nouveau fond, la clone.
#[derive(Clone, PartialEq)]
pub struct BackgroundKey {
    background: Option<crate::scene::SceneBackground>,
    blur: f32,
    fallback: [f32; 4],
    render_px: [f32; 2],
}

impl BackgroundKey {
    /// La clé d'un fond fixe ; `None` pour un fond animé, qui change à chaque frame.
    pub fn of(
        background: Option<&crate::scene::SceneBackground>,
        blur: f32,
        fallback: [f32; 4],
        render_px: [f32; 2],
    ) -> Option<BackgroundKey> {
        use crate::scene::{SceneBackground as B, WallpaperMotion};
        if let Some(B::Gradient { motion, .. } | B::Image { motion, .. }) = background {
            if *motion != WallpaperMotion::None {
                return None;
            }
        }
        Some(BackgroundKey { background: background.cloned(), blur, fallback, render_px })
    }

    /// Le fond demandé est celui-ci.
    pub fn matches(
        &self,
        background: Option<&crate::scene::SceneBackground>,
        blur: f32,
        fallback: [f32; 4],
        render_px: [f32; 2],
    ) -> bool {
        self.background.as_ref() == background
            && self.blur == blur
            && self.fallback == fallback
            && self.render_px == render_px
    }
}

/// Emplacements libres des modes 5 (dégradé) et 6 (image) pour le fond animé : `fx.zw` = (temps
/// programme replié, indice du mouvement), `mb.x` = aspect w/h du rect rempli (les nappes de
/// l'aurore restent rondes).
///
/// `WallpaperMotion::None` rend les zéros d'avant l'animation, emplacement pour emplacement : le
/// fond immobile reste celui d'aujourd'hui, octet pour octet. Fonction pure du temps
/// programme, jamais d'un état porté de frame en frame — preview et export, lecture et seek
/// tombent sur la même image.
pub fn wallpaper_motion_slots(
    motion: crate::scene::WallpaperMotion,
    programme_t: f32,
    aspect: f32,
) -> ([f32; 2], [f32; 4]) {
    use crate::scene::WallpaperMotion as M;
    let index = match motion {
        M::None => return ([0.0, 0.0], [0.0; 4]),
        M::Drift => 1.0,
        M::Aurora => 2.0,
        M::Waves => 3.0,
    };
    (
        [programme_t.rem_euclid(WALLPAPER_MOTION_PERIOD_S), index],
        [aspect, 0.0, 0.0, 0.0],
    )
}

/// Un dégradé linéaire en calque du mode 5, stops compris : quatre nœuds `[r, g, b, position]`
/// dans `color`, `src_prev`, `dst_prev` puis `src`, dans l'ordre du dégradé. Le shader va de nœud
/// en nœud comme CSS, donc un stop du milieu est peint là où la vignette le montre. Avant, seuls
/// le premier et le dernier stop arrivaient au shader, et le milieu d'un dégradé à trois stops
/// (celui de l'ancien éditeur) disparaissait du rendu.
///
/// Positions : celles de l'app quand il y en a une par stop, sinon réparties à égale distance
/// (scène plus ancienne). Bornées à 0..1 et jamais en recul sur la précédente, comme en CSS. Un
/// stop illisible est sauté ; sans aucun stop lisible, `fallback` remplit tout. Moins de quatre
/// stops : le dernier se répète, en segments de longueur nulle qui ne peignent rien. Deux stops
/// à 0 et 1 rendent donc exactement l'ancien `lerp(c0, c1, t)`.
pub fn gradient_layer(stops: &[String], offsets: &[f32], fallback: [f32; 4]) -> LayerCB {
    let mut knots: Vec<[f32; 4]> = Vec::with_capacity(stops.len().max(4));
    let mut floor = 0.0f32;
    for (i, stop) in stops.iter().enumerate() {
        let Some(c) = parse_hex(stop) else { continue };
        let raw = if offsets.len() == stops.len() {
            offsets[i]
        } else if stops.len() > 1 {
            i as f32 / (stops.len() - 1) as f32
        } else {
            0.0
        };
        let at = if raw.is_finite() { raw.clamp(0.0, 1.0) } else { floor }.max(floor);
        floor = at;
        // Un stop translucide (le preset v1.5 `rgba(235,230,44,0.55)` vit dans des projets
        // enregistrés) est prémultiplié : le fond est la couche du dessous, posée sur le clear
        // noir, donc honorer son alpha revient exactement à `rgb · a`. CSS interpole aussi en
        // prémultiplié, d'où la rampe juste entre deux stops d'alphas différents. Le nœud n'a
        // pas de place pour l'alpha (w = position), et le shader rend le mode 5 opaque.
        knots.push([c[0] * c[3], c[1] * c[3], c[2] * c[3], at]);
    }
    if knots.is_empty() {
        knots.push([fallback[0], fallback[1], fallback[2], 0.0]);
    }
    // ponytail: quatre nœuds, les emplacements libres du mode 5. Au-delà (les presets v1.5 en
    // avaient jusqu'à sept), on retire tour à tour le stop intérieur que ses voisins reproduisent
    // le mieux. Une rampe en texture lèverait la limite si un dégradé plus riche devenait courant.
    while knots.len() > 4 {
        let miss = |i: usize| {
            let (p, k, n) = (knots[i - 1], knots[i], knots[i + 1]);
            let span = n[3] - p[3];
            if span <= 1e-6 {
                return 0.0; // stop de largeur nulle : il ne peint rien
            }
            let f = (k[3] - p[3]) / span;
            (0..3).map(|c| (k[c] - (p[c] + (n[c] - p[c]) * f)).abs()).sum::<f32>()
        };
        let drop = (1..knots.len() - 1).min_by(|&a, &b| miss(a).total_cmp(&miss(b))).unwrap_or(1);
        knots.remove(drop);
    }
    while knots.len() < 4 {
        let last = knots[knots.len() - 1];
        knots.push(last);
    }
    LayerCB {
        mode: 5.0,
        color: knots[0],
        src_prev: knots[1],
        dst_prev: knots[2],
        src: knots[3],
        ..Default::default()
    }
}

/// True when this clip really has a camera to draw.
///
/// TWO ways the app says "no camera", and both must be caught here, because the
/// webcam decoder is opened either way — the live path falls back to the SCREEN
/// file when the webcam path won't open, and `ExportDialog` sends the screen path
/// outright, so the decoder always yields frames. Whether those frames are the
/// camera or a second copy of the screen is decided HERE and nowhere else.
///
///   - the empty string, which is what `sceneDescription.ts` and
///     `NativeCompositorOverlay` send for an asset with no `cameraTrack`;
///   - the screen's own path, which `ExportDialog.tsx` sends and which older
///     scenes still use.
///
/// Missing the empty-string case is what put the screen recording inside the PiP
/// box: `"" != "/…/recording.mp4"`, so the box was drawn, and the decoder behind
/// it was the screen fallback.
pub fn webcam_is_real(webcam_path: &str, screen_path: &str) -> bool {
    !webcam_path.trim().is_empty() && !same_source_path(webcam_path, screen_path)
}

impl Default for LiveParams {
    fn default() -> Self {
        Self {
            bg_color: [0.10, 0.11, 0.14, 1.0],
            shadow_scale: 1.0,
            radius_scale: 1.0,
            padding: 0.0,
            webcam_size_scale: 1.0,
            webcam_mirror: false,
            webcam_shape: 3,
            webcam_beauty: [0.0; 5],
            webcam_avatar: [0.0, 1.0],
            cursor_size_scale: 1.0,
            cursor_bounce_scale: 1.0,
            cursor_motion_blur: 0.0,
            cursor_model3d: false,
            cursor_auto_hide: false,
            has_webcam: true,
        }
    }
}

/// "rectangle"|"circle"|"square"|"rounded" -> code webcam_shape (0/1/2/3). Partagé entre le
/// live (`live.rs::set_param_str`) et l'export (construit `LiveParams` depuis la scène) — une
/// seule table de vérité pour ce mapping.
pub fn webcam_shape_code(shape: &str) -> u32 {
    match shape {
        "rectangle" => 0,
        "circle" => 1,
        "square" => 2,
        _ => 3, // "rounded" (défaut)
    }
}

/// Construit les `LiveParams` équivalents à ce que l'inspector pousse en live, mais depuis la
/// scène de l'app — l'export est un rendu one-shot sans historique de sliders, donc il doit lire
/// directement la config déjà posée dans la scène plutôt que dupliquer un mécanisme d'inspector.
/// Unités identiques à `RightPanes.tsx` (mêmes conversions, pas de re-normalisation) : voir
/// `sceneDescription.ts` pour la correspondance settings -> champs de scène.
pub fn live_params_from_scene(s: &crate::scene::Scene) -> LiveParams {
    LiveParams {
        shadow_scale: s.effects.shadow,
        // `radius_scale` reste le multiplicateur du chemin INSPECTOR (bench/GUI standalone) ; le
        // rayon écran d'une scène vient désormais de `effects.roundness_frac`, lu directement
        // dans `compose_frame`. Le faire transiter ici obligeait à le normaliser par un rayon de
        // fixture (`p.screen.radius`, 24 px) pour ressortir la valeur de départ — un aller-retour
        // qui ne servait qu'à faire passer des pixels pour un ratio.
        padding: s.effects.padding,
        webcam_size_scale: s.layout.webcam_size,
        webcam_mirror: s.layout.webcam_mirror,
        webcam_shape: webcam_shape_code(&s.layout.webcam_shape),
        webcam_beauty: s
            .webcam_beauty
            .as_ref()
            .and_then(|b| b.active_params())
            .unwrap_or([0.0; 5]),
        webcam_avatar: s
            .webcam_avatar
            .as_ref()
            .filter(|a| a.enabled)
            .map(|a| {
                let size = if a.size.is_finite() { a.size.clamp(0.6, 1.8) } else { 1.0 };
                [1.0, size]
            })
            .unwrap_or([0.0, 1.0]),
        cursor_size_scale: s.cursor.size,
        cursor_bounce_scale: s.cursor.click_bounce,
        cursor_motion_blur: s.cursor.motion_blur,
        cursor_model3d: s.cursor.model3d,
        cursor_auto_hide: s.cursor.auto_hide,
        ..LiveParams::default()
    }
}
