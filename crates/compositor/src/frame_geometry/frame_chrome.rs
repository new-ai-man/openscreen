//! Chrome du cadre : unité `u`, cadre de fenêtre, ombres portées, plan incliné (mode 12).

use super::cache_keys::LayerCB;
use super::{reframe_warped, ScreenMask, SHADOW_TUNING_REF_PX};

// ============ L'unité du cadre ============
//
// UNE longueur par boîte, la même sur x, y et z : tout ce qu'un cadre dessine s'y mesure — barre et
// filet de la fenêtre, lunettes, liseré, épaisseurs, rayons, socle et pied des appareils. Elle
// était autrefois la LARGEUR de la boîte écran pour les appareils et son PETIT CÔTÉ pour la fenêtre :
// autour d'un clip portrait, la largeur tombe au tiers de celle d'un clip paysage dans la même
// sortie, et la lunette avec elle. Le même cadre changeait d'épaisseur avec le ratio du clip.

/// L'UNITÉ DU CADRE `u`, en px de la boîte droite `s_px` (zoom compris) rendue dans `render_px`.
///
/// Le petit côté de la sortie, mis à l'échelle de la part de la sortie que la boîte occupe dans
/// sa dimension la plus remplie : `max(s_w / r_w, s_h / r_h) · min(r_w, r_h)`. Un clip est
/// contenu dans la zone paddée et la touche dans une dimension, quel que soit son ratio : `u`
/// vaut donc le petit côté de cette zone pour un clip 16:9, 9:16, 1:1, 4:3 ou 21:9, et le cadre
/// a la même épaisseur autour de chacun — seule l'ouverture change de forme. Elle suit le padding
/// et grandit avec le zoom comme la boîte ; et, quand la sortie a le ratio du clip, elle vaut le
/// petit côté de la boîte, la référence contre laquelle les proportions ci-dessous ont été réglées.
pub(crate) fn frame_unit_px(s_px: [f32; 2], render_px: [f32; 2]) -> f32 {
    let [rw, rh] = render_px.map(|v| v.max(1.0));
    (s_px[0] / rw).max(s_px[1] / rh) * rw.min(rh)
}

/// Hauteur de la barre de titre du cadre de fenêtre, en unités du cadre (`frame_unit_px`) :
/// environ 35 px sur une boîte de 864 px (1080p, padding 50 %), la proportion d'une barre de
/// titre de bureau à cette échelle.
pub(crate) const WINDOW_FRAME_BAR_FRAC: f32 = 0.04;
/// Épaisseur du filet qui borde le cadre, même unité : environ un pixel sur la même boîte.
/// Pas de plancher en px — il rendrait le filet plus épais, en proportion, dans la petite
/// preview qu'à l'export ; le shader l'estompe plutôt que de le faire disparaître.
pub(crate) const WINDOW_FRAME_LINE_FRAC: f32 = 0.0012;

/// Le cadre posé autour de l'écran (`effects.frame`) : chrome de fenêtre plat (mode 14) ou
/// appareil modelé en 3D (mode 17).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WindowFrame {
    /// Lequel des cadres. `SceneFrame::None` n'arrive jamais ici (pas de cadre = pas de
    /// `WindowFrame`).
    pub kind: crate::scene::SceneFrame,
    pub dark: bool,
    /// Marges du CORPS du cadre autour de `s_dst`, en FRACTION de cette boîte : gauche, haut,
    /// droite, bas (pour le chrome de fenêtre, le haut est la barre de titre et les trois autres
    /// le filet ; pour un appareil, sa lunette). Des fractions et non des px :
    /// `remap_box` agrandit la boîte sous un zoom (#179) et le cadre doit grandir avec elle. Ce
    /// sont aussi, prises en négatif ou au-delà de 1, les coordonnées du plan où
    /// `TiltedQuad::point_px` extrapole les coins du cadre sous un préset 3D. En px, ce sont des
    /// multiples de l'unité du cadre : la même bordure sur x et sur y.
    pub margins: [f32; 4],
    /// Rayons extérieurs du CORPS, coins HAUTS puis coins BAS, en px de la boîte droite :
    /// `concentric_radius` du rayon du métrage et des deux bordures qui s'y rejoignent. Les deux
    /// sont égaux pour la fenêtre (son mode 14 n'a qu'un rayon), le téléphone et le moniteur.
    pub radius: [f32; 2],
}

/// Le rayon extérieur d'un coin de corps CONCENTRIQUE à un coin intérieur de rayon `r`, sous les
/// bordures `bx` (le côté) et `by` (le haut ou le bas) qui s'y rejoignent, px.
///
/// LA fonction qui relie le contour intérieur (le métrage, l'ouverture) au contour extérieur (le
/// corps) : les deux arcs ont le même centre, et la bordure garde son épaisseur tout autour du
/// coin. `r + b` quand les deux bordures sont égales — le seul cas où deux arcs de cercle peuvent
/// être exactement concentriques. Quand elles diffèrent (le bas du portable, 0,0409 contre
/// 0,0356 + liseré), leur moyenne : le décalage des deux centres est alors perpendiculaire à la
/// diagonale du coin, et l'épaisseur y vaut la moyenne des deux bordures à 0,15 px près.
///
/// Elle vaut pour la fenêtre et le téléphone, dont le corps suit le slider. Le portable et le
/// moniteur n'y passent pas : leur coque garde ses rayons industriels (`device_shell_radius`) et
/// seul l'intérieur de la lunette s'arrondit — la lunette s'y épaissit donc au coin quand le
/// slider monte, comme sur les produits dont ils s'inspirent.
pub(crate) fn concentric_radius(r: f32, bx: f32, by: f32) -> f32 {
    r.max(0.0) + 0.5 * (bx + by)
}

/// Position du slider Roundness sur sa course, 0..1, lue dans la scène : `roundnessFrac` est la
/// valeur du slider (px) sur la référence FIXE de 1080 px (`sceneDescription.ts`), et non plus
/// sur le petit côté de la sortie — qui suit la source, si bien qu'une prise 4K recevait des
/// coins deux fois moins ronds qu'une prise 1080p. `ROUNDNESS_SLIDER_MAX_PX` est le miroir du
/// maximum du slider (`paramUnits.ts`).
pub(crate) const ROUNDNESS_SLIDER_MAX_PX: f32 = 64.0;

pub(crate) fn roundness_slider_position(scene: &crate::scene::Scene) -> f32 {
    (scene.effects.roundness_frac * SHADOW_TUNING_REF_PX / ROUNDNESS_SLIDER_MAX_PX).clamp(0.0, 1.0)
}

/// L'UNITÉ DE L'ÉCRAN, px : le petit côté du cadre qu'aurait cet écran dans une sortie à SON ratio.
///
/// `content_px` est l'enregistrement affiché au repos (crop compris, zoom exclu, en entier même
/// quand un slot en `cover` en rogne une partie). Divisé par `padding_scale`, il vaut exactement le
/// petit côté du cadre (`frame_min_px`) quand la sortie a le ratio de l'enregistrement — Auto, ou
/// un format fixe qui lui correspond : le rendu y est inchangé. Quand le format diffère (un clip
/// 16:9 dans une sortie 9:16), l'écran n'occupe plus qu'une bande du cadre et l'unité rétrécit
/// avec lui : le curseur, l'ombre et les coins gardent leur proportion À L'ÉCRAN au lieu de
/// grossir de 1,8× à côté de lui.
///
/// Ce n'est pas `frame_unit_px` : celle-ci est faite pour qu'un cadre d'appareil ait la même
/// épaisseur autour de n'importe quel clip d'une sortie, donc elle vaut `frame_min_px ×
/// padding_scale` pour tout clip contenu dans la zone paddée — y compris la bande 16:9 d'une
/// sortie 9:16, où elle ne corrigerait rien.
pub(crate) fn screen_unit_px(content_px: [f32; 2], padding_scale: f32) -> f32 {
    content_px[0].min(content_px[1]) / padding_scale.max(1e-3)
}

/// Le rayon des coins du métrage au BOUT de la course de Roundness sous chaque cadre, en unités
/// du cadre. Sous un cadre, le slider parcourt 0 → ce plafond : chaque position est belle pour
/// chaque cadre et chaque ratio, et un rendu laid n'est plus atteignable. Sans cadre, rien ne
/// change (`plan_frame`).
///
/// Réglés sur des objets réels :
/// - **fenêtre** : 0,035 u de métrage (+ le filet) garde le contour SOUS la hauteur de la barre
///   (0,04 u) : l'arc reste dans le chrome, les pastilles s'en écartent (leur premier centre est repoussé au-delà de l'arc, mode 14), et
///   les coins HAUTS du métrage restent carrés sous la barre — rien de ce qu'ils montrent (le
///   logo d'une app, ses menus) n'est rogné. En deçà, la course était invisible ;
/// - **portable, moniteur** : seule l'OUVERTURE suit le slider, la coque garde son rayon
///   industriel (`device_shell_radius`). 0,04 u : une course qui se voit, du coin vif à un coin
///   d'écran franchement arrondi, sans jamais atteindre celui d'un téléphone ;
/// - **téléphone** : de grands coins, ceux d'un téléphone moderne (14 % de sa largeur, debout
///   dans une sortie 16:9), concentriques au corps.
pub(crate) fn frame_roundness_cap(kind: crate::scene::SceneFrame) -> f32 {
    use crate::scene::SceneFrame as F;
    match kind {
        F::Window | F::WindowLight | F::WindowDark => 0.035,
        F::Laptop | F::Monitor => 0.04,
        F::Phone => 0.08,
        F::None => 0.0,
    }
}


/// Qui porte l'ombre portée de l'écran, et avec quelle silhouette.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ShadowCaster {
    /// Rect droit (mode 2) : `dst` en fractions de sortie, `size_px` sa taille, `radius` en px.
    Upright { dst: [f32; 4], size_px: [f32; 2], radius: f32 },
    /// Quad incliné (mode 12) : coins TL, TR, BR, BL relatifs à `center_px`, rayon du plan.
    /// `mask` : le slot d'un layout en bloc, qui rogne le plan — l'ombre est alors celle de
    /// leur intersection, ce qu'on voit (`shadow_mask_fields`).
    Tilted { corners: [(f32, f32); 4], center_px: [f32; 2], radius: f32, mask: Option<ScreenMask> },
}

/// Les champs du mode 12 qui rognent l'ombre d'un plan incliné au slot qui le masque : `dst_prev`
/// = le slot en px LOCAUX à la boîte de l'ombre (x0, y0, x1, y1), `mb.w` = le rayon de ses coins.
/// `origin_px` : l'origine de ce repère local, en px de sortie, décalage de l'ombre NON compris —
/// le slot et le plan portent le même. Des zéros sans masque : le shader n'en fait rien.
pub fn shadow_mask_fields(
    mask: Option<ScreenMask>,
    origin_px: [f32; 2],
    render_px: [f32; 2],
) -> ([f32; 4], f32) {
    let Some(m) = mask else { return ([0.0; 4], 0.0) };
    let [x, y, w, h] = m.rect;
    let (x0, y0) = (x * render_px[0] - origin_px[0], y * render_px[1] - origin_px[1]);
    ([x0, y0, x0 + w * render_px[0], y0 + h * render_px[1]], m.radius_px)
}

/// Gain de l'éclairage de la caméra réelle : une lampe posée sur la caméra, dont la lumière
/// décroît avec le carré de la distance. 1 = la décroissance physique ; moins, pour que le
/// contenu reste lisible. L'œil en orbite passe loin de l'axe : à 22° d'azimut, l'écart d'un bord
/// à l'autre vaut `0,42·gain` en 16:9, soit ±4 % ici.
pub const CAMERA_LIGHT_GAIN: f32 = 0.2;

/// Le plan incliné une frame plus tôt, et le réglage du flou : ce que le mode 8 floute
/// (`FrameGeometry::tilt_trail`, `tilted_screen_cb`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TiltTrail {
    /// Coins TL, TR, BR, BL du quad à la frame précédente, en px relatifs au centre de la boîte
    /// COURANTE — le repère de `TiltedQuad::corners`.
    pub corners: [(f32, f32); 4],
    /// `[taps, force]` : ceux du mode 0 (`FrameGeometry::mb_taps`, `mb_amount`).
    pub mb: [f32; 2],
}

/// `LayerCB` de l'écran incliné (mode 8), pour les trois backends : le quad projeté est dessiné
/// dans sa BBOX et le fragment remonte au (s, t) du plan par le warp inverse.
///
/// - `src` : la coupe source en UV texture ; `center_px` : le centre du rect `s_px` à l'écran ;
/// - `radius` : le rayon de l'écran droit, que le plan réduit de `quad.scale` ;
/// - `top_lift_px` : sous le chrome de fenêtre, de combien son contour intérieur remonte au-dessus
///   du haut de l'écran (px de l'écran droit, `FrameGeometry::screen_top_lift_px`) ; 0 ailleurs.
///   Non nul, il carre les coins HAUTS de l'écran (`dst_prev.z` = 1) et rogne ceux-ci par l'arc
///   du cadre quand le rayon dépasse la barre (`color.z` = la même hauteur, px du plan) ;
/// - `dof` : la profondeur de champ tourne (`FrameGeometry::depth_of_field_on`).
///
/// `quad.projective` : `dst_prev.w` = 1 (warp projectif). Sous la caméra réelle (`quad.lamp`),
/// `color.xy` porte l'éclairage, `1 + color.x·(s − 0,5) + color.y·(t − 0,5)` : la lampe de la
/// caméra, fixe dans le monde comme l'œil, éclaire un peu plus le côté proche. Nuls sous un angle
/// fixe, dont l'exposition reste celle d'avant.
///
/// Sous le masque d'un layout en bloc (`mask`) : le plan penche DANS le slot, qui le rogne. Il est
/// dessiné dans le rect du slot au lieu de sa bbox, et `color.w` porte le rayon des coins du slot,
/// que le shader applique à ce rect. Nul sans masque, comme avant.
///
/// `trail` : le plan à la frame précédente (`FrameGeometry::tilt_pixel_trail`). Le shader floute
/// le contenu le long du chemin qu'a parcouru chaque pixel depuis, borné à une frame et réglé comme
/// le mode 0 (`trail_a`, `trail_b`, `trail_mb`). `None`, ou un seul tap : l'échantillon net, le
/// rendu d'avant à l'octet.
#[allow(clippy::too_many_arguments)]
pub fn tilted_screen_cb(
    quad: &crate::regions::TiltedQuad,
    s_px: [f32; 2],
    center_px: [f32; 2],
    src: [f32; 4],
    focus_plane: [f32; 2],
    radius: f32,
    top_lift_px: f32,
    dof: bool,
    render_px: [f32; 2],
    mask: Option<ScreenMask>,
    trail: Option<TiltTrail>,
) -> LayerCB {
    let [rw, rh] = render_px;
    let corners = quad.corners;
    // Taille du plan dans son propre repère, avant projection : c'est là que vit le rayon, pour
    // qu'il reste constant le long du bord au lieu de s'étirer avec la perspective.
    let plane_px = [s_px[0] * quad.scale, s_px[1] * quad.scale];
    let (min_x, max_x) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(x, _)| (mn.min(x), mx.max(x)));
    let (min_y, max_y) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(_, y)| (mn.min(y), mx.max(y)));
    let bbox_w = (max_x - min_x).max(1.0);
    let bbox_h = (max_y - min_y).max(1.0);
    // Coins en px LOCAUX à la bbox, pour matcher `i.local` du shader.
    let local = |(x, y): (f32, f32)| -> [f32; 2] { [x - min_x, y - min_y] };
    let [tl0, tl1] = local(corners[0]);
    let [tr0, tr1] = local(corners[1]);
    let [br0, br1] = local(corners[2]);
    let [bl0, bl1] = local(corners[3]);
    // `lamp` et non `projective` : sous un cadre d'appareil, un angle fixe passe au warp exact
    // (le mode 17 en a besoin) mais garde son exposition. La lampe vient avec la caméra réelle.
    let light = if quad.lamp {
        // Œil dans le repère du plan, et la dérivée de (d_centre / d)² au centre du plan.
        let eye = crate::regions::rotate_point_inv(
            [-quad.offset[0], -quad.offset[1], quad.perspective],
            quad.rot,
        );
        let e2 = eye[0] * eye[0] + eye[1] * eye[1] + eye[2] * eye[2];
        let k = 2.0 * CAMERA_LIGHT_GAIN / e2.max(1e-6);
        [k * plane_px[0] * eye[0], k * plane_px[1] * eye[1], 0.0, 0.0]
    } else {
        [0.0; 4]
    };
    let mut cb = LayerCB {
        dst: [(center_px[0] + min_x) / rw, (center_px[1] + min_y) / rh, bbox_w / rw, bbox_h / rh],
        src,
        quad_px: [bbox_w, bbox_h],
        // Le rayon suit la réduction du plan : l'écran incliné est plus petit, ses coins le sont
        // d'autant, exactement comme s'il s'éloignait.
        radius_px: radius * quad.scale,
        mode: 8.0,
        // `color.z` : la remontée du contour intérieur du chrome de fenêtre, dans le repère du
        // plan comme le rayon. Nulle sans fenêtre, comme avant.
        color: [light[0], light[1], top_lift_px * quad.scale, light[3]],
        fx: [tl0, tl1, tr0, tr1],
        src_prev: [br0, br1, bl0, bl1],
        dst_prev: [plane_px[0], plane_px[1], (top_lift_px > 0.0) as u8 as f32, quad.warp_flag()],
        // Gradient de profondeur du plan, profondeur du focus et `k` (`depth_mb`).
        mb: quad.depth_mb(s_px, focus_plane, dof),
        ..Default::default()
    };
    if let Some(trail) = trail {
        // Même repère local que les coins courants : sans mouvement, les deux quads coïncident
        // au bit près et le shader garde son échantillon net.
        let [a0, a1] = local(trail.corners[0]);
        let [b0, b1] = local(trail.corners[1]);
        let [c0, c1] = local(trail.corners[2]);
        let [d0, d1] = local(trail.corners[3]);
        cb.trail_a = [a0, a1, b0, b1];
        cb.trail_b = [c0, c1, d0, d1];
        cb.trail_mb = [trail.mb[0], trail.mb[1], 0.0, 0.0];
    }
    if let Some(mask) = mask {
        reframe_warped(&mut cb, mask.rect, render_px);
        // Négatif : coins hauts carrés, sous la barre de la fenêtre (`slot_alpha`, shaders).
        cb.color[3] = if mask.square_top { -mask.radius_px } else { mask.radius_px };
    }
    cb
}

/// `LayerCB` d'une ombre portée par un quadrilatère (mode 12). `corners` (TL, TR, BR, BL) en px
/// de sortie ABSOLUS. Même boîte que `draw_quad_shadow` des backends : le quad élargi du
/// `spread`, pour que la pénombre ne se coupe pas net.
pub(crate) fn quad_shadow_cb(
    corners: &[(f32, f32); 4],
    radius: f32,
    spread: f32,
    opacity: f32,
    render_px: [f32; 2],
) -> LayerCB {
    let (min_x, max_x) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(x, _)| (mn.min(x), mx.max(x)));
    let (min_y, max_y) =
        corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(_, y)| (mn.min(y), mx.max(y)));
    let box_w = (max_x - min_x) + 2.0 * spread;
    let box_h = (max_y - min_y) + 2.0 * spread;
    let local = |(x, y): (f32, f32)| -> [f32; 2] { [x - min_x + spread, y - min_y + spread] };
    let [tl0, tl1] = local(corners[0]);
    let [tr0, tr1] = local(corners[1]);
    let [br0, br1] = local(corners[2]);
    let [bl0, bl1] = local(corners[3]);
    LayerCB {
        dst: [
            (min_x - spread) / render_px[0],
            (min_y - spread) / render_px[1],
            box_w / render_px[0],
            box_h / render_px[1],
        ],
        quad_px: [box_w, box_h],
        radius_px: radius,
        mode: 12.0,
        color: [0.0, 0.0, 0.0, opacity],
        fx: [tl0, tl1, tr0, tr1],
        src_prev: [br0, br1, bl0, bl1],
        mb: [0.0, spread, 1.0, 0.0],
        ..Default::default()
    }
}

/// Le plus grand rayon que le mode 12 accepte sur ce quad sans se retourner.
///
/// Le shader rentre chaque arête de `r` (`line_cross`) : dès que `r` dépasse la demi-distance
/// entre deux arêtes opposées, les arêtes rentrées se croisent et le quad « rentré » est retourné
/// — la pénombre sort alors n'importe où. La demi-distance se mesure du milieu d'une arête à la
/// droite de l'arête opposée (exact pour des arêtes parallèles, proche sous nos petits angles),
/// et `0.8×` garde une marge pour l'écart au parallélisme.
pub(crate) fn quad_shadow_max_radius(c: &[(f32, f32); 4]) -> f32 {
    let dist_to_line = |p: (f32, f32), a: (f32, f32), b: (f32, f32)| {
        let (ex, ey) = (b.0 - a.0, b.1 - a.1);
        ((p.0 - a.0) * ey - (p.1 - a.1) * ex).abs() / ex.hypot(ey).max(1e-6)
    };
    let mid = |a: (f32, f32), b: (f32, f32)| ((a.0 + b.0) * 0.5, (a.1 + b.1) * 0.5);
    let half_min = (0..4)
        .map(|k| {
            let (a, b) = (c[k], c[(k + 1) % 4]);
            let (o0, o1) = (c[(k + 2) % 4], c[(k + 3) % 4]);
            dist_to_line(mid(o0, o1), a, b) * 0.5
        })
        .fold(f32::MAX, f32::min);
    0.8 * half_min
}
