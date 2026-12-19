//! Curseur modélisé en 3D : constantes, pose, vue et constant buffer (mode 15).
//! Inclut l'impact de clic (mode 16) et le poids des taps du flou de mouvement.

use super::cache_keys::LayerCB;
use super::{CursorPlacement, Scene};

/// Épaisseur du sprite extrudé : son dessus est en z = 0, son dessous en z = -épaisseur.
pub const MODEL_THICK: f32 = 0.19;
/// Rayon du chanfrein arrondi des arêtes du dessus et du dessous.
pub const MODEL_BEVEL: f32 = 0.045;
/// Direction VERS la lumière, repère caméra (x droite, y bas, z vers le spectateur) : en haut à
/// gauche, devant. Unitaire. Miroir de `MODEL_LIGHT` dans les trois shaders.
pub const MODEL_LIGHT: [f32; 3] = [-0.4194, -0.5792, 0.6990];

/// Garde au sol au repos, en unités du modèle.
pub(super) const MODEL_HOVER: f32 = 0.35;
/// Le geste du clic (`click_height`), à « Light » (1) : il prend son élan `MODEL_LIFT` au-dessus
/// du survol dès `MODEL_LEAD_S` avant le clic, plonge en `MODEL_DIVE_S` jusqu'à toucher le plan au
/// clic même, appuie `MODEL_HOLD_S` (dans la tenue de `CursorTrack::pinned_at`), remonte
/// `MODEL_OVERSHOOT` au-dessus du survol en `MODEL_RELEASE_S` et s'y repose en `MODEL_SETTLE_S` :
/// 720 ms, une vingtaine d'images à 30 i/s. « Strong » (2) prend moitié plus d'élan, plonge en
/// 96 ms, penche et rebondit deux fois plus. L'ancienne descente tenait entre deux images.
const MODEL_LEAD_S: f32 = 0.3;
const MODEL_LIFT: f32 = 0.4;
const MODEL_DIVE_S: f32 = 0.12;
const MODEL_HOLD_S: f32 = 0.08;
const MODEL_RELEASE_S: f32 = 0.14;
const MODEL_OVERSHOOT: f32 = 0.15;
const MODEL_SETTLE_S: f32 = 0.2;
/// Tangage au repos (queue relevée, pointe vers le bas). Il suit la hauteur, pour que pivot et
/// plongée ne fassent qu'un geste : la pointe se relève pendant l'élan (jusqu'à `LIFT_DEG` par
/// `MODEL_LIFT` d'élan) et plonge vers la cible en descendant (jusqu'à `DIVE_DEG` par niveau au
/// contact).
pub(super) const MODEL_PITCH_IDLE_DEG: f32 = 18.0;
const MODEL_PITCH_DIVE_DEG: f32 = 8.0;
const MODEL_PITCH_LIFT_DEG: f32 = 5.0;
/// Le supplément de tangage suit `clickBounce` rapporté à sa valeur par défaut, borné à 2× : 1,
/// « Light » (`DEFAULT_PROJECT_APPEARANCE`), donc « Strong » (2) en est le double. Restée à 2,5,
/// l'ancien défaut, elle ne donnait plus que 40 % de la pression à « Light » et 80 % à « Strong ».
pub(super) const MODEL_CLICK_BOUNCE_REF: f32 = 1.0;
/// Lacet maximal, et la vitesse (largeurs de l'écran par seconde) qui en donne 76 % (`tanh 1`).
pub(super) const MODEL_YAW_MAX_DEG: f32 = 25.0;
const MODEL_YAW_SPEED: f32 = 0.8;
/// Demi-fenêtre de la différence centrée qui mesure la vitesse (comme la parallaxe du plan).
const MODEL_YAW_HALF_WINDOW_S: f32 = 0.1;
/// Combien de temps avant un clic le modèle se tourne vers sa cible.
const MODEL_AIM_S: f32 = 0.3;
/// Hotspot → part « pointeur » (cf. `pointing_factor`) : sous `LO` (distance au centre rapportée
/// au demi-côté), un curseur centré ; au-delà de `HI`, un pointeur. La flèche est à 0,83.
const MODEL_POINTING_LO: f32 = 0.3;
const MODEL_POINTING_HI: f32 = 0.75;
/// Pénombre (miroir des shaders) : un point du plan est dans l'ombre douce quand son rayon vers
/// la lumière passe à moins de `t / MODEL_SOFTNESS` du modèle, `t` la distance parcourue, et
/// jamais au-delà de `MODEL_SHADOW_PAD` (la marche s'arrête à la boîte du modèle élargie d'autant).
pub(super) const MODEL_SOFTNESS: f32 = 6.0;
pub(super) const MODEL_SHADOW_PAD: f32 = 0.45;
/// Portée de l'ombre de contact (miroir des shaders), en unités du modèle.
pub(super) const MODEL_CONTACT_RADIUS: f32 = 0.12;

/// Ce que le mode 15 sait du sprite qu'il extrude : son rect dans le repère du modèle et le haut
/// de sa silhouette. Tiré du PNG par `cursor_sdf::CursorSdf`, le hotspot venant de la scène.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpriteShape {
    /// Taille du sprite en unités du modèle : son plus grand côté vaut 1.
    pub size: [f32; 2],
    /// Hotspot, fraction du sprite (`SceneCursorSprite`).
    pub hotspot: [f32; 2],
    /// Haut de la silhouette (alpha 0,5), fraction de la hauteur du sprite.
    pub top: f32,
    /// Hauteur du modèle au-dessus de z = 0, en unités du modèle : 0 pour un sprite extrudé.
    pub max_height: f32,
    /// Épaisseur sous z = 0 : `MODEL_THICK` pour un sprite extrudé, celle du modèle pour un
    /// curseur sculpté (`sculpt::sculpted_shape`).
    pub thick: f32,
    /// Le curseur sculpté que dessine le shader (`sculpt`), 0 pour le sprite extrudé.
    pub sculpt: u32,
}

impl SpriteShape {
    /// Coin haut-gauche du sprite, repère du modèle.
    pub(crate) fn origin(&self) -> [f32; 2] {
        [-self.hotspot[0] * self.size[0], -self.hotspot[1] * self.size[1]]
    }

    /// La boîte englobante du modèle : le rect du sprite, sur toute l'épaisseur.
    pub(super) fn model_box(&self) -> ([f32; 3], [f32; 3]) {
        let [x, y] = self.origin();
        (
            [x, y, -self.thick],
            [x + self.size[0], y + self.size[1], self.max_height],
        )
    }

    /// Hauteur du hotspot du dessus quand le point le plus bas du modèle basculé de `pitch`
    /// affleure le plan : le bas du haut de la silhouette (y minimal, face du dessous) si la
    /// pointe plonge, toute la face du dessous à plat. Le chanfrein arrondit ce coin et laisse,
    /// basculé, un jour d'au plus ~1 % de l'unité, invisible sous l'ombre de contact.
    pub(super) fn contact_lift(&self, pitch: f32) -> f32 {
        let y_top = (self.top - self.hotspot[1]) * self.size[1];
        self.thick * pitch.cos() - y_top * pitch.sin()
    }
}

/// Part « pointeur » d'un sprite, de 0 à 1, d'après son seul hotspot : sa distance au centre du
/// sprite, rapportée au demi-côté (norme max). Près d'un bord (flèche, main qui pointe, aide,
/// flèche haute) le curseur désigne de sa pointe, et le modèle penche et tourne comme la flèche ;
/// au centre (I, croix, redimensionnements, déplacement, interdit, attente, poing fermé) il ne
/// fait ni l'un ni l'autre : tourner une flèche de redimensionnement en change le sens, et basculer
/// une forme autour de son centre en enfoncerait la moitié dans le plan.
pub fn pointing_factor(hotspot: [f32; 2]) -> f32 {
    let r = 2.0 * (hotspot[0] - 0.5).abs().max((hotspot[1] - 0.5).abs());
    let u = ((r - MODEL_POINTING_LO) / (MODEL_POINTING_HI - MODEL_POINTING_LO)).clamp(0.0, 1.0);
    u * u * (3.0 - 2.0 * u)
}

/// La pose du curseur modélisé à un instant : une fonction pure de `t`, comme tout le reste de
/// la frame (preview == export, lecture == seek).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CursorPose {
    /// Garde au sol du point le plus bas, en unités du modèle : 0 = il touche le plan.
    pub clearance: f32,
    /// Tangage (rad) autour de l'axe x passant par le hotspot : la queue monte, la pointe descend.
    pub pitch: f32,
    /// Lacet (rad) autour de la normale du plan, appliqué après le tangage : positif = sens
    /// horaire à l'écran (y vers le bas), la pointe part vers la droite.
    pub yaw: f32,
}

fn smoothstep01(x: f32) -> f32 {
    let u = x.clamp(0.0, 1.0);
    u * u * (3.0 - 2.0 * u)
}

/// La hauteur du point le plus bas `tau` secondes après un clic (avant lui si négatif), au
/// niveau `s` de `clickBounce` (0 à 2) : élan au-dessus du survol, plongée qui accélère jusqu'au
/// contact au clic même, appui, remontée qui freine au-delà du survol, puis repos. Sous « Light »,
/// le geste est réduit d'autant : à 0, le modèle ne bouge pas.
fn click_height(tau: f32, s: f32) -> f32 {
    let top = MODEL_HOVER + MODEL_LIFT * (1.0 + s) * 0.5;
    let over = MODEL_HOVER + MODEL_OVERSHOOT * s;
    let dive = MODEL_DIVE_S * (1.2 - 0.2 * s.max(1.0));
    let release = MODEL_HOLD_S + MODEL_RELEASE_S;
    let full = if tau < -dive {
        MODEL_HOVER + (top - MODEL_HOVER) * smoothstep01((tau + MODEL_LEAD_S) / (MODEL_LEAD_S - dive))
    } else if tau < 0.0 {
        let u = (tau + dive) / dive;
        top * (1.0 - u * u)
    } else if tau < MODEL_HOLD_S {
        0.0
    } else if tau < release {
        let u = 1.0 - (tau - MODEL_HOLD_S) / MODEL_RELEASE_S;
        over * (1.0 - u * u)
    } else {
        over + (MODEL_HOVER - over) * smoothstep01((tau - release) / MODEL_SETTLE_S)
    };
    MODEL_HOVER + (full - MODEL_HOVER) * s.min(1.0)
}

/// La pose à `t`. `click_bounce` est le réglage brut (0 à 2 : None, Light, Strong ; 1 par défaut),
/// `pointing` la part « pointeur » du sprite (`pointing_factor`).
///
/// - Hauteur : `MODEL_HOVER` au repos. Chaque clic est un geste en vraie profondeur
///   (`click_height`) : élan, plongée jusqu'à toucher le plan au clic même, appui, remontée,
///   repos. Il enjambe l'instant où le plan, le rebond d'échelle et l'impact lisent le contact
///   (49,5 ms). Le niveau règle le geste, comme le rebond d'échelle en 2D : « Strong » monte plus
///   haut, plonge plus vite et rebondit deux fois plus ; « None » ne bouge pas. Deux clics proches
///   se partagent le geste, l'appui l'emportant sur l'élan : un double clic ne remonte pas entre
///   eux. Tous les états.
/// - Tangage : 18° au repos, et il suit la hauteur : relevé pendant l'élan, plongé vers la cible
///   en descendant, jusqu'à +8° par niveau au contact.
/// - Lacet : vers la vitesse horizontale lissée (`follow_at`, différence centrée), et vers la
///   cible d'un clic dans les 300 ms qui le précèdent ; borné à ±25° en douceur (`tanh`), nul au
///   repos. Les contributions des clics montent avant eux et retombent sur la fenêtre de l'impact,
///   donc la pose reste continue en `t` ; à « None », seule la vitesse compte.
/// - Tangage et lacet sont multipliés par `pointing` : entiers pour la flèche, nuls pour un
///   curseur centré.
/// - Ni écrasement ni rebond d'échelle : le volume reste entier, le mouvement dit le clic.
pub fn cursor_pose(
    track: &crate::cursor::CursorTrack,
    t: f32,
    click_bounce: f32,
    pointing: f32,
) -> CursorPose {
    use crate::regions::CLICK_IMPACT_WINDOW_S;
    let strength = (click_bounce / MODEL_CLICK_BOUNCE_REF).clamp(0.0, 2.0);
    // Le dernier clic et le suivant : l'élan le plus haut, l'appui le plus profond, et l'appui
    // l'emporte. Un clic seul garde exactement sa courbe ; un double clic reste posé entre les deux.
    let near = track.last_click_at(t).into_iter();
    let near = near.chain(track.clicks_between(t, t + MODEL_LEAD_S).first().copied());
    let (mut lift, mut press) = (0.0f32, 0.0f32);
    for tc in near {
        let dh = click_height(t - tc, strength) - MODEL_HOVER;
        lift = lift.max(dh);
        press = press.max(-dh / MODEL_HOVER);
    }
    let clearance = (MODEL_HOVER + lift) * (1.0 - press);
    let dh = clearance - MODEL_HOVER;
    let tilt = if dh < 0.0 {
        -dh / MODEL_HOVER * MODEL_PITCH_DIVE_DEG * strength
    } else {
        -dh / MODEL_LIFT * MODEL_PITCH_LIFT_DEG
    };
    let pitch = pointing * (MODEL_PITCH_IDLE_DEG + tilt).to_radians();

    let smooth = smoothstep01;
    let h = MODEL_YAW_HALF_WINDOW_S;
    let mut v = match (track.follow_at(t - h), track.follow_at(t + h)) {
        (Some(a), Some(b)) => (b.0 - a.0) / (2.0 * h),
        _ => 0.0,
    };
    // La visée d'un clic fait partie de son geste : absente à « None », entière dès « Light ».
    let aim = strength.min(1.0);
    if let Some(here) = track.follow_at(t) {
        for (tc, target) in track.clicks_with_points(t - CLICK_IMPACT_WINDOW_S, t + MODEL_AIM_S) {
            let w = if tc > t {
                smooth(1.0 - (tc - t) / MODEL_AIM_S)
            } else {
                1.0 - smooth((t - tc) / CLICK_IMPACT_WINDOW_S)
            };
            v += aim * w * (target.0 - here.0) / MODEL_AIM_S;
        }
    }
    let yaw = pointing * MODEL_YAW_MAX_DEG.to_radians() * (v / MODEL_YAW_SPEED).tanh();
    CursorPose { clearance, pitch, yaw }
}

/// La forme que le mode 15 donne à `sprite` : son curseur sculpté s'il en a un
/// (`sculpt::sculpted_shape`), sinon le sprite extrudé (`sdf_shape`, du champ de son PNG) au
/// hotspot de la scène. Commun aux trois backends.
pub fn model_shape(sprite: &crate::scene::SceneCursorSprite, sdf_shape: SpriteShape) -> SpriteShape {
    sprite
        .sculpt
        .as_deref()
        .and_then(crate::sculpt::sculpted_shape)
        .unwrap_or(SpriteShape { hotspot: [sprite.hotspot_x, sprite.hotspot_y], ..sdf_shape })
}

/// Le sprite que les backends résoudraient pour `cursor_type` : c'est lui que le mode 15 modèle.
/// Même résolution qu'eux : l'état s'il a un sprite, sinon la flèche.
pub(super) fn modelled_sprite<'a>(
    scene: Option<&'a Scene>,
    cursor_type: Option<&str>,
) -> Option<&'a crate::scene::SceneCursorSprite> {
    let s = scene?;
    let sprites = &s.cursor.cursor_sprites;
    cursor_type.and_then(|k| sprites.get(k)).or_else(|| sprites.get("arrow"))
}

/// La caméra et la pose d'un curseur modélisé posé en `placement` : de quoi projeter n'importe
/// quel point du modèle exactement comme le mode 15 le rend.
#[derive(Clone, Copy, Debug)]
pub(crate) struct ModelView {
    /// Rotation dessinée du plan, degrés (`TiltedQuad::rot`).
    pub(super) rot: [f32; 3],
    pub(super) perspective: f32,
    /// Translation du plan dans le repère caméra (`TiltedQuad::offset`).
    pub(super) offset: [f32; 2],
    /// L'unité du modèle (plus grand côté du sprite) en px du plan.
    pub(super) unit: f32,
    /// Hotspot du dessus, repère du plan (px).
    pub(super) tip: [f32; 3],
    /// Décalage écran qui pose la pointe sur le pixel du contenu (warp bilinéaire du mode 8).
    anchor: [f32; 2],
    pub(super) center: [f32; 2],
    pub(super) half: [f32; 2],
    pub(super) pose: CursorPose,
    pub(super) shape: SpriteShape,
}

impl ModelView {
    /// `None` pour un placement droit (`plan_cursor` n'en produit pas pour le modèle) ou une
    /// caméra dégénérée.
    ///
    /// Le hotspot est posé sur le rayon de vue qui passe par le point du contenu (`plane_pt`),
    /// à sa hauteur : la pointe reste donc sur le même pixel quand la flèche monte ou descend, et
    /// seule l'ombre dit la hauteur. Le contenu, lui, est dessiné par un warp BILINÉAIRE des coins
    /// projetés, qui s'écarte de la perspective exacte de quelques px : tout le rendu est décalé
    /// de l'écart au point visé (`anchor`), pour que la pointe tombe sur le pixel que montre
    /// l'écran.
    ///
    /// Le hotspot est posé à `clearance + contact_lift` : le point le plus bas du modèle posé,
    /// quel qu'il soit, est à `clearance` du plan, donc rien ne passe jamais dessous.
    pub(crate) fn new(
        placement: CursorPlacement,
        size_px: f32,
        pose: CursorPose,
        shape: SpriteShape,
    ) -> Option<Self> {
        let CursorPlacement::Tilted { plane_pt, quad, center_px, screen_px, .. } = placement else {
            return None;
        };
        let s = quad.scale;
        let half = [screen_px[0] * s * 0.5, screen_px[1] * s * 0.5];
        let perspective = quad.perspective;
        let unit = size_px * s;
        let eye = crate::regions::rotate_point_inv(
            [-quad.offset[0], -quad.offset[1], perspective],
            quad.rot,
        );
        if !(unit > 0.0) || !(eye[2] > 1e-3) {
            return None;
        }
        let ground =
            [(plane_pt[0] - 0.5) * 2.0 * half[0], (plane_pt[1] - 0.5) * 2.0 * half[1], 0.0];
        let height = unit * (pose.clearance + shape.contact_lift(pose.pitch));
        let k = height / eye[2];
        let tip =
            [ground[0] + (eye[0] - ground[0]) * k, ground[1] + (eye[1] - ground[1]) * k, height];
        let mut view = ModelView {
            rot: quad.rot,
            perspective,
            offset: quad.offset,
            unit,
            tip,
            anchor: [0.0; 2],
            center: center_px,
            half,
            pose,
            shape,
        };
        let exact = view.project(ground)?;
        let (bx, by) = quad.point_px(plane_pt[0], plane_pt[1]);
        view.anchor = [center_px[0] + bx - exact[0], center_px[1] + by - exact[1]];
        Some(view)
    }

    /// Point du modèle (unités) → repère du plan (px) : tangage, lacet, échelle, hotspot.
    pub(crate) fn model_to_plane(&self, q: [f32; 3]) -> [f32; 3] {
        let (cp, sp) = (self.pose.pitch.cos(), self.pose.pitch.sin());
        let (cy, sy) = (self.pose.yaw.cos(), self.pose.yaw.sin());
        let (x, y, z) = (q[0], q[1] * cp - q[2] * sp, q[1] * sp + q[2] * cp);
        let (x, y) = (x * cy - y * sy, x * sy + y * cy);
        [self.tip[0] + self.unit * x, self.tip[1] + self.unit * y, self.tip[2] + self.unit * z]
    }

    /// Point du repère du plan → px de sortie : la perspective exacte, puis l'ancrage.
    pub(crate) fn project(&self, p: [f32; 3]) -> Option<[f32; 2]> {
        let w = crate::regions::rotate_point(p, self.rot);
        let d = self.perspective - w[2];
        if !(d > 1e-3) {
            return None;
        }
        let f = self.perspective / d;
        let (x, y) = (w[0] + self.offset[0], w[1] + self.offset[1]);
        Some([self.center[0] + self.anchor[0] + x * f, self.center[1] + self.anchor[1] + y * f])
    }

    /// La lumière dans le repère du plan (elle est fixée à la caméra, pas au plan).
    pub(crate) fn light(&self) -> [f32; 3] {
        crate::regions::rotate_point_inv(MODEL_LIGHT, self.rot)
    }

    /// Boîte (px de sortie, `[x0, y0, x1, y1]`) qui contient le modèle ET son ombre : les huit
    /// coins de la boîte du modèle, et leur projection au sol le long de la lumière, élargie de la
    /// portée de la pénombre et du contact. Conservatrice : le shader ne dessine rien hors d'elle.
    ///
    /// Portée : un rayon qui passe à `d` d'un point du modèle part d'un point du sol décalé d'au
    /// plus `d / lz` de son ombre géométrique (`lz` = élévation de la lumière au-dessus du plan),
    /// et la pénombre s'arrête à `d = min(t / MODEL_SOFTNESS, MODEL_SHADOW_PAD)`.
    pub(crate) fn footprint(&self) -> Option<[f32; 4]> {
        let (lo, hi) = self.shape.model_box();
        let light = self.light();
        let lz = light[2].max(0.2);
        let corners: [[f32; 3]; 8] = std::array::from_fn(|i| {
            self.model_to_plane([
                if i & 1 == 0 { lo[0] } else { hi[0] },
                if i & 2 == 0 { lo[1] } else { hi[1] },
                if i & 4 == 0 { lo[2] } else { hi[2] },
            ])
        });
        let top = corners.iter().fold(0.0f32, |m, p| m.max(p[2])) / self.unit;
        // La marche du shader court jusqu'à la sortie de la boîte ÉLARGIE de `MODEL_SHADOW_PAD` :
        // sous une lumière rasante (`right`, `lz` ≈ 0,2), le rayon y va bien au-delà de `top / lz`,
        // et la pénombre avec lui.
        let penumbra = ((top + MODEL_SHADOW_PAD) / lz / MODEL_SOFTNESS).min(MODEL_SHADOW_PAD);
        let reach = (penumbra / lz + MODEL_CONTACT_RADIUS) * self.unit;
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        let mut add = |p: [f32; 2]| {
            b = [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])];
        };
        for p in corners {
            add(self.project(p)?);
            let h = p[2].max(0.0) / lz;
            let g = [p[0] - light[0] * h, p[1] - light[1] * h];
            for (dx, dy) in [(-reach, -reach), (reach, -reach), (reach, reach), (-reach, reach)] {
                add(self.project([g[0] + dx, g[1] + dy, 0.0])?);
            }
        }
        const PAD_PX: f32 = 2.0;
        Some([b[0] - PAD_PX, b[1] - PAD_PX, b[2] + PAD_PX, b[3] + PAD_PX])
    }
}

/// `LayerCB` du curseur modélisé (mode 15) posé en `placement`, pour les trois backends : le
/// sprite `shape` extrudé. `None` quand il n'y a rien à dessiner (placement droit, caméra
/// dégénérée). Voir l'en-tête de cette section pour l'emploi des emplacements.
pub fn cursor_model_cb(
    placement: CursorPlacement,
    size_px: f32,
    pose: CursorPose,
    shape: SpriteShape,
    alpha: f32,
    clip: [f32; 4],
) -> Option<LayerCB> {
    let view = ModelView::new(placement, size_px, pose, shape)?;
    let CursorPlacement::Tilted { render_px: [rw, rh], .. } = placement else { return None };
    let [x0, y0, x1, y1] = view.footprint()?;
    // Bords entiers : `local` vaut alors k + 0,5 au centre des pixels, comme le rastériseur.
    let (x0, y0, x1, y1) = (x0.floor(), y0.floor(), x1.ceil(), y1.ceil());
    let (bw, bh) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
    let r = view.rot.map(f32::to_radians);
    Some(LayerCB {
        dst: [x0 / rw, y0 / rh, bw / rw, bh / rh],
        src: [
            x0 - view.center[0] - view.anchor[0],
            y0 - view.center[1] - view.anchor[1],
            view.perspective,
            view.unit,
        ],
        quad_px: [bw, bh],
        mode: 15.0,
        // Les shaders multiplient encore l'épaisseur par `color.b` : plus rien ne l'écrase.
        color: [shape.origin()[0], shape.origin()[1], 1.0, alpha],
        fx: [r[0], r[1], r[2], pose.pitch],
        src_prev: [view.tip[0], view.tip[1], view.tip[2], pose.yaw],
        dst_prev: clip,
        mb: [view.half[0], view.half[1], view.offset[0], view.offset[1]],
        radius_px: shape.size[0] / shape.size[1],
        trail_a: [shape.sculpt as f32, shape.thick, shape.max_height, 0.0],
        ..Default::default()
    })
}

// ============ Impact du clic (mode 16) ============
//
// Sous le curseur modélisé, chaque clic laisse sur l'écran une tache de pression sous la pointe et
// un anneau qui s'étend depuis le point cliqué. Les deux sont posés SUR le plan, comme le sprite du
// mode 13 : un carré du plan centré sur le point, dont les coins passent par la projection du
// contenu, puis le warp inverse du shader. Ils suivent donc l'inclinaison et la caméra, et leur
// centre est le pixel cliqué. Rust calcule la courbe dans le temps ; les shaders ne dessinent
// que la forme de l'instant.
//
// Emplacements du `LayerCB` au mode 16 (longueurs en fractions du demi-côté du carré) :
//   dst, quad_px  bbox du carré projeté (sortie 0..1, px)
//   fx, src_prev  coins TL, TR puis BR, BL, en px locaux à la bbox (comme au mode 13)
//   mb.x          1 = warp projectif (caméra réelle)
//   mb.y, mb.z    rayon et opacité de la tache de pression
//   src           rayon de l'anneau, sa demi-épaisseur, son opacité, celle de son halo sombre
//   dst_prev      le carré en fractions du plan (x, y, l, h) : rien n'est dessiné hors de l'écran
//   radius_px     largeur de l'antialiasing
//   color         teinte de l'anneau (rgb), opacité du curseur (a)

/// L'impact part du creux de `tap`, l'instant du contact : la pression y est au plus fort.
pub(super) const IMPACT_DELAY_S: f32 = 0.0495;
/// Durée de l'anneau.
pub(super) const IMPACT_S: f32 = 0.4;
/// Demi-côté du carré de l'impact, en tailles de curseur, à `clickBounce` par défaut.
pub(super) const IMPACT_EXTENT: f32 = 0.7;

/// L'impact d'un clic, `age` secondes après lui, à la force `strength` (`clickBounce` rapporté à
/// sa valeur par défaut). `None` hors de sa fenêtre.
///
/// L'anneau part de 12 % du carré et s'arrête à 80 % en décélérant (cubique), s'amincit de moitié
/// et s'éteint en `(1 − u)²`. La tache de pression, elle, ne dure que le contact et son rebond.
pub(super) fn impact_at(age: f32, strength: f32) -> Option<Impact> {
    let u = (age - IMPACT_DELAY_S) / IMPACT_S;
    if !(0.0..1.0).contains(&u) {
        return None;
    }
    let smooth = |a: f32, b: f32, x: f32| {
        let v = ((x - a) / (b - a)).clamp(0.0, 1.0);
        v * v * (3.0 - 2.0 * v)
    };
    let grow = 1.0 - (1.0 - u).powi(3);
    let fade = (1.0 - u).powi(2) * smooth(0.0, 0.05, u) * strength.min(1.0);
    Some(Impact {
        ring_r: 0.12 + 0.68 * grow,
        ring_w: 0.05 * (1.0 - 0.5 * grow),
        ring_a: 0.9 * fade,
        halo_a: 0.3 * fade,
        spot_r: 0.3,
        spot_a: 0.3 * (1.0 - smooth(0.0, 0.45, u)) * smooth(0.0, 0.05, u) * strength.min(1.0),
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Impact {
    pub(super) ring_r: f32,
    pub(super) ring_w: f32,
    pub(super) ring_a: f32,
    pub(super) halo_a: f32,
    pub(super) spot_r: f32,
    pub(super) spot_a: f32,
}

/// `LayerCB` de l'impact (mode 16) centré sur le point du plan de `placement`, carré de demi-côté
/// `half_px` (px du rect d'écran non incliné, l'unité de la taille du curseur). `None` pour un
/// placement droit : le curseur modélisé a toujours un plan.
pub(super) fn cursor_impact_cb(
    placement: CursorPlacement,
    half_px: f32,
    impact: Impact,
    alpha: f32,
) -> Option<LayerCB> {
    let CursorPlacement::Tilted { plane_pt, quad, center_px, screen_px, render_px: [rw, rh] } =
        placement
    else {
        return None;
    };
    let (hx, hy) = (half_px / screen_px[0], half_px / screen_px[1]);
    let (x0, y0) = (plane_pt[0] - hx, plane_pt[1] - hy);
    let corners = [(x0, y0), (x0 + 2.0 * hx, y0), (x0 + 2.0 * hx, y0 + 2.0 * hy), (x0, y0 + 2.0 * hy)]
        .map(|(fx, fy)| {
            let (px, py) = quad.point_px(fx, fy);
            (center_px[0] + px, center_px[1] + py)
        });
    let (min_x, max_x) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(x, _)| (mn.min(x), mx.max(x)));
    let (min_y, max_y) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(_, y)| (mn.min(y), mx.max(y)));
    let (bw, bh) = ((max_x - min_x).max(1.0), (max_y - min_y).max(1.0));
    let local = |(x, y): (f32, f32)| [x - min_x, y - min_y];
    let [tl0, tl1] = local(corners[0]);
    let [tr0, tr1] = local(corners[1]);
    let [br0, br1] = local(corners[2]);
    let [bl0, bl1] = local(corners[3]);
    Some(LayerCB {
        dst: [min_x / rw, min_y / rh, bw / rw, bh / rh],
        src: [impact.ring_r, impact.ring_w, impact.ring_a, impact.halo_a],
        quad_px: [bw, bh],
        // Un px à l'écran, en fractions du demi-côté, pris sur le petit axe de la bbox.
        radius_px: 2.0 / bw.min(bh),
        mode: 16.0,
        color: [1.0, 1.0, 1.0, alpha],
        fx: [tl0, tl1, tr0, tr1],
        src_prev: [br0, br1, bl0, bl1],
        dst_prev: [x0, y0, 2.0 * hx, 2.0 * hy],
        mb: [quad.warp_flag(), impact.spot_r, impact.spot_a, 0.0],
        ..Default::default()
    })
}

/// Poids d'un échantillon du flou de mouvement de curseur (0 = queue/passé, taps-1 = tête/courant).
///
/// Poids croissant de 0.25 (queue) à 1.0 (tête), normalisé pour que la somme valle 1.0.
/// La somme des (0.25 + 0.75 * k / (taps - 1)) pour k de 0 à taps-1 vaut taps * (0.25 + 1.0) / 2 = taps * 0.625.
#[inline]
pub fn cursor_tap_weight(k: u32, taps: u32) -> f32 {
    if taps <= 1 {
        return 1.0;
    }
    let t = k as f32 / (taps - 1) as f32;
    let ramp = 0.25 + 0.75 * t;
    let sum = taps as f32 * 0.625;
    ramp / sum
}
