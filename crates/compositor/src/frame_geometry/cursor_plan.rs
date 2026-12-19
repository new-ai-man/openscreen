//! Plan du curseur : placement, taille, alpha, impacts de clic et pointeur d'effet.

use super::*;

/// Le curseur, prêt à dessiner : où, à quelle taille, avec quelle traînée.
///
/// Extrait de la moitié « dessin » de `compose_frame` pour la même raison que
/// `plan_frame` : deux backends qui doivent poser le curseur au pixel près ne peuvent pas
/// entretenir deux copies de ce mapping. Le placement dépend de la coupe source, du zoom,
/// du padding et de l'inclinaison — autant d'endroits où deux implémentations dérivent.
pub struct CursorPlan {
    pub placement: CursorPlacement,
    /// Placement à `t - trail_frames/FPS`, pour la traînée. `placement` quand il n'y en a pas.
    pub prev_placement: CursorPlacement,
    /// Côté du sprite en px de sortie (bounce et padding déjà appliqués). Sous un angle fixe, le
    /// côté sur le plan qui donne cette taille au point de focus.
    pub size_px: f32,
    /// Nombre d'échantillons de la traînée. 1 = curseur net, pas d'accumulation.
    pub taps: u32,
    /// Rect de clip « Clip to canvas » (mode 4/7 du shader lit `fx`).
    pub clip: [f32; 4],
    /// État du curseur à cet instant (`arrow`, `pointer`, …) pour choisir le sprite.
    pub cursor_type: Option<String>,
    /// Opacité effective (0..1) tenant compte de l'inactivité (auto-hide) et du zoom.
    pub alpha: f32,
    /// Curseur modélisé (mode 15) : `Some` quand le réglage est allumé, que le thème est celui par
    /// défaut et que l'état résout un sprite (le sien, sinon la flèche) ; sa pose tient déjà compte
    /// de la part « pointeur » de ce sprite. Le placement est alors toujours `Tilted` (quad
    /// identité sur un écran droit), et le sprite est extrudé au lieu d'être posé à plat.
    pub model: Option<CursorPose>,
    /// L'impact des clics récents sur l'écran (mode 16), à dessiner SOUS le curseur. Vide sans
    /// curseur modélisé, sans clic récent ou à `clickBounce` nul.
    pub impacts: Vec<LayerCB>,
    /// Le curseur est de verre — le cristal de Prism Glow ou la lentille de Glass Lens en 3D, le
    /// verre à plat de Glass Lens sans elle (`SceneCursorSprite::glass`) : il réfracte l'image déjà
    /// composée, le métrage et ses flous de confidentialité, que le backend lui copie juste avant
    /// de le dessiner. Seuls des pixels floutés passent ainsi à travers le verre.
    pub glass: bool,
}

impl CursorPlan {
    /// Le plan tel qu'un backend le dessine. La traînée du curseur modélisé coûte une marche
    /// de rayons par copie : mesuré en 1080p (taille 10, 16 copies), +0,6 à +0,9 ms/frame sur GPU
    /// mais +68 à +98 ms sur WARP. Le backend logiciel ne dessine donc que la tête ; le sprite
    /// plat, lui, garde sa traînée partout.
    pub fn for_backend(mut self, cpu_backend: bool) -> CursorPlan {
        if cpu_backend && self.model.is_some() {
            self.taps = 1;
            self.prev_placement = self.placement;
        }
        self
    }
}

/// Ce que `plan_cursor` doit savoir en plus de `FrameGeometry`.
pub struct CursorPlanInput<'a> {
    pub render_px: [f32; 2],
    pub u_max: f32,
    pub v_max: f32,
    pub cfg: &'a Cfg,
    pub live: LiveParams,
    pub scene: Option<&'a Scene>,
    pub track: &'a crate::cursor::CursorTrack,
    /// Temps curseur, déjà résolu (`cursor_t_override` ou `frame / FPS`).
    pub t: f32,
}

/// Opacité du curseur à `t`, avant placement : 0 quand il est masqué (`cursor.show`), sinon
/// l'auto-hide × le `hideCursor` des régions de zoom. Partagée par `plan_cursor` et l'impact du
/// clic : le plan ne bascule que sous un pointeur qu'on voit.
pub fn cursor_alpha(
    scene: Option<&Scene>,
    cfg: &Cfg,
    live: &LiveParams,
    track: &crate::cursor::CursorTrack,
    t: f32,
) -> f32 {
    if !scene.map(|s| s.cursor.show).unwrap_or(cfg.cursor) {
        return 0.0;
    }
    let idle_alpha = track.opacity_at(t, live.cursor_auto_hide);
    let zoom_alpha = match scene {
        Some(s) => {
            let clock = crate::regions::ScreenClock::new(&s.speed_regions, s.active_clip_index);
            crate::regions::zoom_cursor_alpha(&s.zoom_regions, t, &clock)
        }
        None => 1.0,
    };
    idle_alpha * zoom_alpha
}

/// Où tombe la position curseur `p` (repère normalisé de l'écran) dans la coupe `cut` (UV
/// texture), en fraction 0..1 par axe ; `None` hors coupe. Le test « pointeur dans la coupe »
/// de `plan_cursor`, repris tel quel par l'impact du clic.
pub fn cursor_plane_point(cut: [f32; 4], uv_max: [f32; 2], p: (f32, f32)) -> Option<[f32; 2]> {
    let [su0, sv0, su1, sv1] = cut;
    let (hu, hv) = ((su1 - su0) * 0.5, (sv1 - sv0) * 0.5);
    let fx = (p.0 * uv_max[0] - su0) / (2.0 * hu);
    let fy = (p.1 * uv_max[1] - sv0) / (2.0 * hv);
    ((0.0..=1.0).contains(&fx) && (0.0..=1.0).contains(&fy)).then_some([fx, fy])
}

/// L'impact des clics (la bascule `regions::click_impact`, le recul `regions::click_press`) avec
/// les portes qui dépendent de la scène ; la porte du préset vient ensuite, dans `dynamic_tilt`
/// pour la bascule, dans `plan_frame` pour le recul.
///
/// - curseur visible (`cursor_alpha`) : `cursor.show` explicite, la piste étant chargée même
///   curseur masqué (le focus auto la suit) ;
/// - curseur caché par l'application (`visible: false`) : ses clics ne sont pas chargés
///   (`CursorTrack::load`). Un clic visible va au bout même si le pointeur disparaît juste après
///   (un glisser sur un champ numérique) : le couper là ferait sauter l'écran en plein creux ;
/// - clics dans la fenêtre source du clip actif seulement (cf. `click_impact`) ;
/// - vitesse : poids `clamp(2 − vitesse, 0, 1)`. À 100× une frame couvre 3,3 s de source, la
///   courbe serait échantillonnée une fois, au hasard : une secousse d'une frame ;
/// - masques de confidentialité : rien tant qu'un flou/mosaïque est visible. Le masque suit
///   déjà le quad dynamique (`privacy_mask`), c'est une marge de sûreté que la spec demande.
pub(super) fn click_impact_at(
    scene: &Scene,
    cfg: &Cfg,
    live: &LiveParams,
    track: &crate::cursor::CursorTrack,
    t: f32,
    cut: [f32; 4],
    uv_max: [f32; 2],
) -> ([f32; 3], f32) {
    let Some(clip) = scene.clips.get(scene.active_clip_index) else { return ([0.0; 3], 0.0) };
    let masked = scene.annotations.iter().any(|a| {
        a.kind == "blur" && a.blur.is_some() && t >= a.start_sec as f32 && t < a.end_sec as f32
    });
    if masked {
        return ([0.0; 3], 0.0);
    }
    let speed = crate::regions::speed_at(&scene.speed_regions, scene.active_clip_index, t as f64);
    let speed_weight = (2.0 - speed as f32).clamp(0.0, 1.0);
    let weight = cursor_alpha(Some(scene), cfg, live, track, t) * speed_weight;
    if weight <= 0.0 {
        return ([0.0; 3], 0.0);
    }
    let window = [clip.source_start_sec as f32, clip.source_end_sec as f32];
    let aim = |p| cursor_plane_point(cut, uv_max, p);
    (
        crate::regions::click_impact(t, track, window, aim).map(|d| d * weight),
        crate::regions::click_press(t, track, window, aim) * weight,
    )
}

/// Pose un point de la piste (repère normalisé de l'écran) sur la sortie, à travers le zoom, le
/// layout et le tilt de la frame : ce que partagent le curseur dessiné (`plan_cursor`) et les
/// effets shader (`effect_pointer`), pour qu'un effet voie la pointe là où le curseur se dessine.
struct CursorPlacer<'a> {
    g: &'a FrameGeometry,
    track: &'a crate::cursor::CursorTrack,
    uv_max: [f32; 2],
    render_px: [f32; 2],
    /// Le rect d'écran non incliné, en px.
    s_px: [f32; 2],
    tilt: Option<crate::regions::TiltedQuad>,
    /// Centre du plan en px de sortie.
    quad_center_px: [f32; 2],
    model3d: bool,
}

impl<'a> CursorPlacer<'a> {
    fn new(g: &'a FrameGeometry, input: &CursorPlanInput<'a>, model3d: bool) -> Self {
        let [rw, rh] = input.render_px;
        let s_px = [g.s_dst[2] * rw, g.s_dst[3] * rh];
        CursorPlacer {
            g,
            track: input.track,
            uv_max: [input.u_max, input.v_max],
            render_px: input.render_px,
            s_px,
            tilt: g.screen_tilt(s_px),
            quad_center_px: [(g.s_dst[0] + g.s_dst[2] * 0.5) * rw, (g.s_dst[1] + g.s_dst[3] * 0.5) * rh],
            model3d,
        }
    }

    /// La pointe à `t`, posée sur le point cliqué brut à chaque clic (`pinned_at`), pas sur la piste
    /// lissée qui traîne derrière la souris. Sprite plat comme modèle 3D : le rebond, l'anneau
    /// d'impact et `ctx.clicks` se centrent sur ce point brut, la pointe doit s'y trouver.
    fn at(&self, t: f32) -> Option<(f32, f32)> {
        self.track.pinned_at(t)
    }

    /// `None` hors de la coupe courante (zoom serré, hors écran).
    fn place(&self, cxy: Option<(f32, f32)>, dst: [f32; 4]) -> Option<CursorPlacement> {
        let [rw, rh] = self.render_px;
        let [fx, fy] = cursor_plane_point(self.g.cut, self.uv_max, cxy?)?;
        Some(match self.tilt.as_ref() {
            Some(&quad) => CursorPlacement::Tilted {
                plane_pt: [fx, fy],
                quad,
                center_px: self.quad_center_px,
                screen_px: self.s_px,
                render_px: [rw, rh],
            },
            // Le curseur modélisé a toujours besoin d'un plan : sur écran droit, un plan
            // IDENTITÉ taillé dans `dst`. À rotation nulle `rotated_quad_corners_px` rend les
            // coins exacts (±w/2, ±h/2, échelle 1) : même caméra, même mode 15.
            None if self.model3d => {
                let screen_px = [dst[2] * rw, dst[3] * rh];
                CursorPlacement::Tilted {
                    plane_pt: [fx, fy],
                    quad: crate::regions::rotated_quad_corners_px(
                        screen_px[0],
                        screen_px[1],
                        [0.0; 3],
                        [0.0; 3],
                    ),
                    center_px: [(dst[0] + dst[2] * 0.5) * rw, (dst[1] + dst[3] * 0.5) * rh],
                    screen_px,
                    render_px: [rw, rh],
                }
            }
            None => CursorPlacement::Upright { center: [dst[0] + fx * dst[2], dst[1] + fy * dst[3]] },
        })
    }
}

/// Ce que les effets shader lisent du pointeur (`ctx.cursor`, `ctx.clicks`), en 0..1 de SORTIE,
/// zoom, layout et tilt appliqués : ce qu'un effet ne peut pas recalculer lui-même.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct EffectPointer {
    /// La pointe, là où le curseur se dessine ; `None` quand l'enregistrement l'a cachée
    /// (`visible: false`) ou qu'elle sort de la coupe.
    pub cursor: Option<[f32; 2]>,
    /// Les clics des `shader_fx::CLICK_WINDOW_S` dernières secondes, du plus récent au plus ancien,
    /// au plus `shader_fx::MAX_CLICKS` : le point de la pointe AU MOMENT du clic, et l'âge en
    /// secondes.
    pub clicks: Vec<([f32; 2], f32)>,
}

/// La pointe et les clics récents pour les effets, que le curseur soit dessiné ou non. Masqué par
/// l'utilisateur (`cursor.show`, l'auto-hide, `hideCursor` d'un zoom), il reste la pointe de
/// l'enregistrement : un effet peut suivre la souris, ou remplacer le curseur par son propre
/// dessin. Seuls l'enregistrement qui la cache et la coupe qui la laisse dehors l'en privent.
pub fn effect_pointer(g: &FrameGeometry, input: &CursorPlanInput) -> EffectPointer {
    let model3d = input.live.cursor_model3d
        && modelled_sprite(input.scene, input.track.type_at(input.t)).is_some();
    let placer = CursorPlacer::new(g, input, model3d);
    let cursor = input
        .track
        .visible_at(input.t)
        .then(|| placer.place(placer.at(input.t), g.s_dst))
        .flatten()
        .map(|p| p.upright_center());
    let clicks = input
        .track
        .clicks_with_points(input.t - crate::shader_fx::CLICK_WINDOW_S, input.t)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .take(crate::shader_fx::MAX_CLICKS)
        .filter_map(|(tc, p)| Some((placer.place(Some(p), g.s_dst)?.upright_center(), input.t - tc)))
        .collect();
    EffectPointer { cursor, clicks }
}

/// `None` = rien à dessiner cette frame : curseur masqué, pointeur hors du rect source
/// courant (zoom serré, hors écran), ou sprite réduit à rien au creux d'un click bounce
/// extrême — un état normal en lecture, pas une erreur.
pub fn plan_cursor(g: &FrameGeometry, input: &CursorPlanInput) -> Option<CursorPlan> {
    if !g.show_screen {
        return None;
    }
    let (rw, rh) = (input.render_px[0], input.render_px[1]);

    // Caché par l'application (`visible: false`) : rien de ce plan n'est dessiné, ni le sprite,
    // ni le modèle et son ombre, ni l'anneau d'un clic. Les trois backends passent tous par ici.
    if !input.track.visible_at(input.t) {
        return None;
    }
    let alpha = cursor_alpha(input.scene, input.cfg, &input.live, input.track, input.t);
    if alpha <= 0.001 {
        return None;
    }

    let cursor_type = input.track.type_at(input.t);
    let sprite = modelled_sprite(input.scene, cursor_type);
    let model_sprite = sprite.filter(|_| input.live.cursor_model3d);
    let model3d = model_sprite.is_some();
    let placer = CursorPlacer::new(g, input, model3d);
    let (s_px, tilt, quad_center_px) = (placer.s_px, placer.tilt, placer.quad_center_px);
    let place = |cxy: Option<(f32, f32)>, dst: [f32; 4]| placer.place(cxy, dst);
    let placement = place(placer.at(input.t), g.s_dst)?;

    let lp = input.live;
    // `cursor_bounce_scale` est le clickBounce brut (0..5) : au-delà de 1/0.24 ≈ 4.17, le creux
    // de la pression (0.76) passe sous zéro. Une taille négative retournerait le sprite, donc
    // plancher à 0 — le curseur disparaît le temps du creux, c'est ce qu'une telle amplitude dit.
    // Le curseur modélisé n'a pas de rebond d'échelle : le clic le fait toucher le plan à la place.
    let bounce = if model3d {
        1.0
    } else {
        (1.0 + (input.track.bounce(input.t) - 1.0) * lp.cursor_bounce_scale).max(0.0)
    };
    let size_px =
        CURSOR_BASE_SIZE_FRAC * g.screen_unit_px * lp.cursor_size_scale * bounce * g.padding_scale;
    // Sous un angle fixe, le plan tourne autour du centre de sa boîte ZOOMÉE, réduit de son
    // containment : au point de focus, un px du plan vaut `scale·P/(P − z)` px de sortie, ~0,84 au
    // zoom doré. Le curseur y rapetissait donc pendant que le zoom grossissait l'image. Il est
    // taillé pour faire `size_px` au focus ; ailleurs, seule la perspective le change. La caméra
    // réelle n'en a pas besoin : elle vise déjà le point regardé.
    let size_px = match (tilt.as_ref(), g.camera) {
        (Some(quad), None) => {
            let z = quad.depth_mb(s_px, g.focus_plane, false)[2];
            size_px * (quad.perspective - z) / (quad.perspective * quad.scale)
        }
        _ => size_px,
    };
    // Taille nulle = rien à dessiner, et surtout rien à projeter : sur un plan incliné les quatre
    // coins du sprite se confondent, et le warp inverse du mode 13 résout alors 0/0. Son rejet
    // ne tiendrait qu'à des comparaisons avec NaN, que Metal (fast-math) ne garantit pas.
    // Couvre aussi la traînée : ses copies partagent `size_px`.
    if !(size_px > 0.0) {
        return None;
    }

    let blur01 = lp.cursor_motion_blur.clamp(0.0, 1.0);
    let has_scene = input.scene.is_some();
    // La traînée ne remonte pas dans une phase cachée : à sa réapparition, le curseur ne vient pas
    // de là où il était caché.
    let trail_from = |t: f32| {
        let prev = if input.track.visible_at(t) { place(placer.at(t), g.s_dst_prev) } else { None };
        prev.unwrap_or(placement)
    };
    let (taps, prev_placement) = if !has_scene {
        let taps = input.cfg.mblur_n;
        let prev = if taps <= 1 {
            placement
        } else {
            trail_from(input.t - 1.0 / FPS)
        };
        (taps, prev)
    } else if blur01 <= 0.001 {
        (1, placement)
    } else {
        // Intervalle d'obturateur court, borné à 1 frame (100% blur = 1 frame d'exposition)
        let trail_dt = blur01 / FPS;
        let prev = trail_from(input.t - trail_dt);
        let c_now = placement.upright_center();
        let c_prev = prev.upright_center();
        let dist_px = ((c_now[0] - c_prev[0]) * rw).hypot((c_now[1] - c_prev[1]) * rh);
        if dist_px < 1.0 {
            // Quasi immobile : pas de copies superflues
            (1, placement)
        } else {
            // Densité d'échantillonnage adaptée à la distance pour éliminer les fantômes discrets
            let needed = (dist_px / 2.5).ceil() as u32;
            let taps = needed.clamp(2, 16);
            (taps, prev)
        }
    };

    // « Clip to canvas » : la BOUNDING BOX des quatre coins projetés du plan — le rect dans
    // lequel le curseur a le droit d'exister (`pout` est en 0..1 sortie, comme ce rect).
    let cursor_bounds: [f32; 4] = match tilt.as_ref() {
        None => g.s_dst,
        Some(quad) => {
            let (hx, hy) = quad.half_extents_px();
            [
                (quad_center_px[0] - hx) / rw,
                (quad_center_px[1] - hy) / rh,
                2.0 * hx / rw,
                2.0 * hy / rh,
            ]
        }
    };
    let clip = match input.scene {
        Some(s) if s.cursor.clip_to_bounds => cursor_bounds,
        _ => [-1.0, -1.0, 3.0, 3.0],
    };
    // Le curseur est sur le métrage : sous le masque d'un layout en bloc, le slot le rogne aussi.
    let clip = match g.screen_mask {
        Some(m) => intersect_rect(clip, m.rect),
        None => clip,
    };

    // L'impact : un anneau par clic récent, centré sur son point BRUT, là où la pointe se pose.
    let strength = (lp.cursor_bounce_scale / MODEL_CLICK_BOUNCE_REF).clamp(0.0, 2.0);
    let impacts = if model3d && strength > 0.0 {
        let half_px = IMPACT_EXTENT * size_px * (0.75 + 0.25 * strength);
        input
            .track
            .clicks_with_points(input.t - IMPACT_DELAY_S - IMPACT_S, input.t - IMPACT_DELAY_S)
            .filter_map(|(tc, p)| {
                let impact = impact_at(input.t - tc, strength)?;
                let mut cb = cursor_impact_cb(place(Some(p), g.s_dst)?, half_px, impact, alpha)?;
                if let Some(m) = g.screen_mask {
                    let dst = m.clip(cb.dst)?;
                    reframe_warped(&mut cb, dst, [rw, rh]);
                }
                Some(cb)
            })
            .collect()
    } else {
        Vec::new()
    };

    Some(CursorPlan {
        placement,
        prev_placement,
        size_px,
        taps,
        clip,
        cursor_type: cursor_type.map(str::to_string),
        alpha,
        model: model_sprite.map(|s| {
            let pointing = pointing_factor([s.hotspot_x, s.hotspot_y]);
            cursor_pose(input.track, input.t, lp.cursor_bounce_scale, pointing)
        }),
        impacts,
        glass: match model_sprite {
            Some(s) => s.sculpt.as_deref().is_some_and(crate::sculpt::refracts),
            None => sprite.and_then(|s| s.glass.as_deref()).is_some_and(|n| crate::sculpt::sculpted_shape(n).is_some()),
        },
    })
}
