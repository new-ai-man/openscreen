//! Curseur à plat : placement et `LayerCB` du sprite (modes 7 et 13) et du verre (mode 19).

use super::cache_keys::LayerCB;
use super::timeline::lerp;

/// Rect [x,y,w,h] normalisé d'un sprite de curseur de taille `w`×`h` dont le pivot `hotspot`
/// (fraction 0..1 de l'image) doit tomber exactement sur `center`.
///
/// L'invariant est que `center` reste sur le pixel désigné QUELLE QUE SOIT la taille : le
/// décalage grandit avec le sprite, donc il doit être une fraction de `w`/`h` et pas une
/// constante. Un pivot centré en dur (0.5) laissait la pointe dériver de plus en plus loin de
/// la zone visée à mesure qu'on agrandissait le curseur.
pub(crate) fn cursor_sprite_dst(center: [f32; 2], w: f32, h: f32, hotspot: [f32; 2]) -> [f32; 4] {
    [center[0] - w * hotspot[0], center[1] - h * hotspot[1], w, h]
}
/// Où poser le curseur, et dans quel repère.
///
/// Le curseur remplace un pointeur qui faisait partie de l'image capturée, donc il vit SUR la
/// surface de l'écran, pas dans un calque au-dessus. Quand cet écran est incliné en 3D, ce n'est
/// donc pas seulement sa position qu'il faut projeter mais son sprite entier : autrement il se
/// lit comme un autocollant plat posé sur une scène en perspective.
#[derive(Clone, Copy)]
pub enum CursorPlacement {
    /// Écran droit : centre en coordonnées sortie 0..1.
    Upright { center: [f32; 2] },
    /// Écran incliné : position 0..1 DANS le plan, plus de quoi projeter les coins du sprite.
    Tilted {
        /// Position du pivot dans le plan (0..1 depuis son coin haut-gauche).
        plane_pt: [f32; 2],
        quad: crate::regions::TiltedQuad,
        /// Centre du plan en px sortie — `quad.corners` y est relatif.
        center_px: [f32; 2],
        /// Taille du rect d'écran NON incliné en px : l'unité dans laquelle la taille du
        /// curseur est exprimée, et donc ce qui la convertit en fraction du plan.
        screen_px: [f32; 2],
        /// Taille de la cible de rendu en px, pour repasser des px aux 0..1 de la sortie.
        render_px: [f32; 2],
    },
}
impl CursorPlacement {
    /// Interpolation entre deux placements, pour les copies de la traînée de flou. Sur un plan
    /// incliné on interpole DANS le plan : la traînée suit alors la surface au lieu de couper
    /// droit à travers la perspective.
    ///
    /// Le plan lui-même est interpolé aussi. Sous un vrai tilt les deux bornes partagent le même
    /// quad (`a + (a - a) * f` rend `a` au bit près, rien ne bouge) ; mais le curseur modélisé
    /// sur écran droit porte un quad identité taillé dans `s_dst` d'un côté et `s_dst_prev` de
    /// l'autre, et garder celui de la queue décalerait la tête quand le zoom bouge.
    pub(crate) fn lerp(self, other: CursorPlacement, f: f32) -> CursorPlacement {
        match (self, other) {
            (
                CursorPlacement::Tilted { plane_pt: a, quad, center_px, screen_px, render_px },
                CursorPlacement::Tilted {
                    plane_pt: b,
                    quad: quad_b,
                    center_px: center_b,
                    screen_px: screen_b,
                    ..
                },
            ) => CursorPlacement::Tilted {
                plane_pt: [lerp(a[0], b[0], f), lerp(a[1], b[1], f)],
                quad: crate::regions::TiltedQuad {
                    corners: std::array::from_fn(|i| {
                        (
                            lerp(quad.corners[i].0, quad_b.corners[i].0, f),
                            lerp(quad.corners[i].1, quad_b.corners[i].1, f),
                        )
                    }),
                    scale: lerp(quad.scale, quad_b.scale, f),
                    depth_k: (
                        lerp(quad.depth_k.0, quad_b.depth_k.0, f),
                        lerp(quad.depth_k.1, quad_b.depth_k.1, f),
                    ),
                    rot: std::array::from_fn(|i| lerp(quad.rot[i], quad_b.rot[i], f)),
                    perspective: lerp(quad.perspective, quad_b.perspective, f),
                    offset: std::array::from_fn(|i| lerp(quad.offset[i], quad_b.offset[i], f)),
                    projective: quad.projective,
                    lamp: quad.lamp,
                },
                center_px: [lerp(center_px[0], center_b[0], f), lerp(center_px[1], center_b[1], f)],
                screen_px: [lerp(screen_px[0], screen_b[0], f), lerp(screen_px[1], screen_b[1], f)],
                render_px,
            },
            (a, b) => {
                let (p, q) = (a.upright_center(), b.upright_center());
                CursorPlacement::Upright {
                    center: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f],
                }
            }
        }
    }

    /// Le centre en coordonnées sortie, quel que soit le repère — ce dont ont besoin le curseur
    /// math de secours et le calcul de vélocité.
    pub(crate) fn upright_center(self) -> [f32; 2] {
        match self {
            CursorPlacement::Upright { center } => center,
            CursorPlacement::Tilted { plane_pt, quad, center_px, render_px, .. } => {
                let (px, py) = quad.point_px(plane_pt[0], plane_pt[1]);
                [(center_px[0] + px) / render_px[0], (center_px[1] + py) / render_px[1]]
            }
        }
    }
}

/// `LayerCB` du sprite de curseur, pour les trois backends : mode 7 sur écran droit, mode 13
/// posé sur le plan incliné.
///
/// `sprite_px` = taille du sprite en px de sortie (ratio de l'image déjà appliqué).
pub fn cursor_sprite_cb(
    placement: CursorPlacement,
    sprite_px: [f32; 2],
    hotspot: [f32; 2],
    alpha: f32,
    clip: [f32; 4],
    render_px: [f32; 2],
) -> LayerCB {
    let [pw, ph] = sprite_px;
    let [rw, rh] = render_px;
    match placement {
        CursorPlacement::Upright { center } => LayerCB {
            dst: cursor_sprite_dst(center, pw / rw, ph / rh, hotspot),
            src: [0.0, 0.0, 1.0, 1.0],
            mode: 7.0,
            color: [1.0, 1.0, 1.0, alpha],
            fx: clip,
            ..Default::default()
        },
        CursorPlacement::Tilted { plane_pt, quad, center_px, screen_px, .. } => {
            // Le sprite est posé DANS le plan : sa taille devient une fraction du plan
            // (l'unité de `size_px` est le rect d'écran non incliné), et ses 4 coins
            // traversent la même projection que la vidéo. La réduction due au tilt vient
            // donc de la projection elle-même — rien à multiplier à la main.
            let (wf, hf) = (pw / screen_px[0], ph / screen_px[1]);
            let x0 = plane_pt[0] - hotspot[0] * wf;
            let y0 = plane_pt[1] - hotspot[1] * hf;
            let corners =
                [(x0, y0), (x0 + wf, y0), (x0 + wf, y0 + hf), (x0, y0 + hf)].map(|(fx, fy)| {
                    let (px, py) = quad.point_px(fx, fy);
                    (center_px[0] + px, center_px[1] + py)
                });
            let (min_x, max_x) = corners
                .iter()
                .fold((f32::MAX, f32::MIN), |(mn, mx), &(x, _)| (mn.min(x), mx.max(x)));
            let (min_y, max_y) = corners
                .iter()
                .fold((f32::MAX, f32::MIN), |(mn, mx), &(_, y)| (mn.min(y), mx.max(y)));
            // Le quad projeté d'un sprite peut être très fin de biais : une bbox d'un pixel
            // de large ferait diverger le warp inverse, donc plancher à 1 px.
            let (bw, bh) = ((max_x - min_x).max(1.0), (max_y - min_y).max(1.0));
            let local = |(x, y): (f32, f32)| [x - min_x, y - min_y];
            let [tl0, tl1] = local(corners[0]);
            let [tr0, tr1] = local(corners[1]);
            let [br0, br1] = local(corners[2]);
            let [bl0, bl1] = local(corners[3]);
            LayerCB {
                dst: [min_x / rw, min_y / rh, bw / rw, bh / rh],
                quad_px: [bw, bh],
                mode: 13.0,
                color: [1.0, 1.0, 1.0, alpha],
                fx: [tl0, tl1, tr0, tr1],
                src_prev: [br0, br1, bl0, bl1],
                // Le clip vit ici et NON dans `fx` (mode 7) : `fx` porte les coins.
                dst_prev: clip,
                // `mb.x` : 1 = warp projectif (caméra réelle ou appareil, cf. `screen_tilt`).
                mb: [quad.warp_flag(), 0.0, 0.0, 0.0],
                ..Default::default()
            }
        }
    }
}

// ============ Verre à plat (mode 19) ============
//
// Glass Lens, 3D éteinte : la lentille de son modèle (`sculpt.rs`, `s_glass` dans les shaders)
// vue de face, posée sur l'image comme le sprite plat (le quad projeté et le warp inverse du
// mode 13), mais dessinée par le shader, qui réfracte la copie de l'image composée
// (`CursorPlan::glass`) au travers d'un relief tiré des mêmes formes. Le PNG du thème ne sert plus
// qu'au sélecteur.
//
// Emplacements du `LayerCB` au mode 19 :
//   dst, quad_px  bbox du rect du modèle projeté (sortie 0..1, px)
//   fx, src_prev  coins TL, TR puis BR, BL, en px locaux à la bbox (comme au mode 13)
//   dst_prev      rect de clip « Clip to canvas » (sortie 0..1)
//   mb.x          1 = warp projectif (caméra réelle)
//   src.xy        l'unité du modèle en fractions de la sortie (x, y) : le décalage de la réfraction
//   color.rg      coin haut-gauche du rect, repère du modèle (unités), comme au mode 15
//   color.b       l'unité du modèle en px de sortie : l'antialiasing
//   color.a       opacité
//   radius_px     rapport w/h du rect (`sprite_size` des shaders)
//   trail_a.x     le curseur sculpté (`SpriteShape::sculpt`)
// Texture : la copie de l'image composée, t5/texture(5) (`texDof`) sous Windows et macOS, au
// binding 1 (`texY`) sous Linux, comme pour le cristal du mode 15.

/// Le verre à plat du curseur sculpté `name` posé en `placement` : la boîte du modèle a pour plus
/// grand côté `size_px`, comme au mode 15. `None` pour un nom qui n'est pas un modèle.
pub fn cursor_glass_cb(
    placement: CursorPlacement,
    size_px: f32,
    name: &str,
    alpha: f32,
    clip: [f32; 4],
    render_px: [f32; 2],
) -> Option<LayerCB> {
    let shape = crate::sculpt::sculpted_shape(name)?;
    let [rw, rh] = render_px;
    let sprite_px = [shape.size[0] * size_px, shape.size[1] * size_px];
    let mut cb = cursor_sprite_cb(placement, sprite_px, shape.hotspot, alpha, clip, render_px);
    if cb.mode < 12.5 {
        // Écran droit (mode 7) : son rect, sous la forme du mode 13. Le warp bilinéaire d'un
        // rect est exact.
        let [w, h] = [cb.dst[2] * rw, cb.dst[3] * rh];
        cb.quad_px = [w, h];
        cb.fx = [0.0, 0.0, w, 0.0];
        cb.src_prev = [w, h, 0.0, h];
        cb.dst_prev = clip;
    }
    // L'unité telle que le plan la montre : le bord gauche du rect projeté (TL -> BL).
    let unit_px = (cb.src_prev[2] - cb.fx[0]).hypot(cb.src_prev[3] - cb.fx[1]) / shape.size[1];
    cb.mode = 19.0;
    cb.src = [unit_px / rw, unit_px / rh, 0.0, 0.0];
    cb.color = [shape.origin()[0], shape.origin()[1], unit_px, alpha];
    cb.radius_px = shape.size[0] / shape.size[1];
    cb.trail_a = [shape.sculpt as f32, 0.0, 0.0, 0.0];
    Some(cb)
}
