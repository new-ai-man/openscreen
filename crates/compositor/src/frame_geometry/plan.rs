//! `plan_frame` : placements de tous les calques d'une frame, sans GPU.

use super::*;

/// Où va chaque calque, pour une frame — sans toucher au GPU.
///
/// C'est la première moitié de `compose_frame`, mot pour mot : 353 lignes qui ne
/// contenaient pas un seul appel D3D11. Les deux backends doivent produire ces
/// placements au pixel près (la propriété « iso-render » que le projet mesure), et la
/// seule façon fiable d'y arriver est qu'ils appellent la même fonction.
pub fn plan_frame(input: &FrameGeometryInput) -> FrameGeometry {
    let (rw, rh) = (input.render_px[0], input.render_px[1]);
    let (stw, sth) = (input.screen_tex_px[0], input.screen_tex_px[1]);
    let (scw, sch) = (input.screen_visible_px[0], input.screen_visible_px[1]);
    let (wcw, wch) = (input.webcam_visible_px[0], input.webcam_visible_px[1]);
    let (u_max, v_max) = (input.u_max, input.v_max);
    let (frame, cfg) = (input.frame, input.cfg);
    let mut lp = input.live;
    let scene = input.scene;
    let cursor = input.cursor;
    let layout_time = input.timeline_t_override.unwrap_or(frame / FPS);
    let sampled_layout = scene.and_then(|s| s.layout_at(layout_time));
    // A cut has no layout velocity. Keep the previous zoom sample, but never trail
    // the old layout into a new passage whose transition was intentionally disabled.
    let previous_layout_time = if sampled_layout.as_ref().is_some_and(|s| s.hard_cut) {
        layout_time
    } else { layout_time - 1.0 / FPS };
    let previous_layout = scene.and_then(|s| s.layout_at(previous_layout_time));
    if let Some(shape) = sampled_layout.as_ref().and_then(|s| s.layout.webcam_shape.as_ref()) {
        lp.webcam_shape = webcam_shape_code(shape);
    }

        // Scène de l'app présente → placements du layout preset (ou, mieux, le rect résolu par
        // l'app dans `layout.webcam_rect`) ; sinon planning fixture (bench).
        let scene_preset: Option<String> =
            sampled_layout.as_ref().map(|s| s.preset.to_owned()).or_else(|| scene.map(|s| s.layout.preset.clone()));
        // Webcam rect résolu par l'app (= `computeCompositeLayout`, source de vérité unique
        // entre preview et natif) : quand il est présent ET que la scène est posée, on l'utilise
        // COMME placement de base. Sinon, fallback sur `preset_placements` historique (PiP
        // codé en dur à 320 px + 40 px de marge — l'arrangement qui dérivait de la preview).
        let app_webcam_rect: Option<[f32; 4]> = sampled_layout.as_ref().map(|s| s.layout.webcam_rect)
            .unwrap_or_else(|| scene.and_then(|s| s.layout.webcam_rect))
            .map(|r| [r.x, r.y, r.width, r.height]);
        // Idem pour l'écran. Les deux rects viennent du MÊME appel `computeCompositeLayout`, donc
        // les consommer ensemble est la seule façon de garder le bloc écran+caméra cohérent :
        // n'en prendre qu'un revenait à mélanger la géométrie de l'app et un placement fixture.
        let app_screen_rect: Option<[f32; 4]> = sampled_layout.as_ref().map(|s| Some(s.layout.screen_rect))
            .unwrap_or_else(|| scene.and_then(|s| s.layout.screen_rect))
            .map(|r| [r.x, r.y, r.width, r.height]);
        let (mut p, mut pp) = match &scene_preset {
            Some(preset) => {
                // Chaque rect résolu par l'app remplace INDÉPENDAMMENT sa contrepartie du
                // preset ; sinon celle du preset reste (le padding slider l'insèrera ensuite
                // dans `scale_frame`).
                //
                // Avant, ce match portait sur `app_webcam_rect` et le rect ÉCRAN n'était donc
                // honoré que si un rect webcam arrivait aussi. Un layout sans caméra gardait
                // l'écran plein cadre du preset — pendant que `fit_screen` (plus bas) coupait
                // quand même son fit au ratio du crop, puisqu'un `app_screen_rect` était bien
                // présent. Résultat : un clip recadré sans caméra était étiré, et aucune des
                // deux voies ne le rattrapait. Coupler l'écran à la présence de la caméra
                // n'avait aucune raison d'être — ce sont deux calques indépendants.
                let mut fp = preset_placements(preset);
                if let Some(wr) = app_webcam_rect {
                    fp.webcam.dst = wr;
                }
                if let Some(sr) = app_screen_rect {
                    fp.screen.dst = sr;
                }
                (fp, fp) // layout statique → vélocité nulle
            }
            None => (timeline(frame, cfg), timeline(frame - 1.0, cfg)),
        };
        if let Some(previous) = previous_layout.as_ref() {
            let r = previous.layout.screen_rect;
            pp.screen.dst = [r.x, r.y, r.width, r.height];
            if let Some(r) = previous.layout.webcam_rect {
                pp.webcam.dst = [r.x, r.y, r.width, r.height];
            } else {
                pp.webcam.dst = [0.0; 4];
            }
        }
        // Motion blur écran : quand la scène (contrat de l'app) est posée, c'est elle qui pilote
        // (parité inspector : 1.0 + motion_blur*15 taps), sinon on retombe sur `cfg.mblur_n`
        // (le bench fixture continue d'utiliser ses taps explicites).
        let mb_taps = scene
            .map(|s| 1.0 + s.effects.motion_blur.clamp(0.0, 1.0) * 15.0)
            .unwrap_or(cfg.mblur_n as f32);
        let mb_amount = scene
            .map(|s| s.effects.motion_blur.clamp(0.0, 1.0))
            .unwrap_or(if cfg.mblur_n > 1 { 1.0 } else { 0.0 });

        // Zoom regions + Full Camera : filtrées en amont pour le clip actif et échantillonnées
        // dans le même référentiel source que le PTS du décodeur écran.
        let empty_zoom: Vec<crate::scene::SceneZoomRegion> = Vec::new();
        let empty_cam: Vec<crate::scene::SceneCameraFullscreenRegion> = Vec::new();
        let zoom_regions = scene.map(|s| &s.zoom_regions).unwrap_or(&empty_zoom);
        let cam_regions =
            scene.map(|s| &s.camera_fullscreen_regions).unwrap_or(&empty_cam);
        let webcam_reactive = sampled_layout.as_ref().map(|s| s.webcam_reactive_zoom)
            .unwrap_or_else(|| scene.map(|s| s.layout.webcam_reactive_zoom as u8 as f32).unwrap_or(0.0));
        let webcam_reactive_prev = previous_layout.as_ref().map(|s| s.webcam_reactive_zoom).unwrap_or(webcam_reactive);
        let source_t = input.timeline_t_override.unwrap_or(frame / FPS);
        // Les transitions se mesurent à l'écran (`ScreenClock`), la frame précédente aussi : une
        // frame d'écran plus tôt, ce qui donne au flou de mouvement du zoom la même traînée qu'à 1×,
        // y compris sur la première frame après une frontière de vitesse.
        let clock = scene
            .map(|s| crate::regions::ScreenClock::new(&s.speed_regions, s.active_clip_index))
            .unwrap_or_default();
        // Bornée au début du clip : la frame qui précède la première d'un clip n'est pas dans ce
        // clip, elle tombe dans le trou d'un trim ou dans le clip d'avant. Les régions y valent
        // ce qu'elles valent hors du clip (Full Camera coupée par un trim : 0), et le flou de
        // mouvement traînait la caméra plein cadre jusqu'à son coin PiP sur la frame de la coupe.
        // Comparé en f32, comme les bornes des régions : la première frame d'un clip tombe pile
        // sur son début, et un début inexact en f32 (11.388) relu en f64 passait sous la borne.
        let source_t_prev = clock.source_at(clock.at(source_t) - 1.0 / FPS);
        let source_t_prev = match scene.and_then(|s| s.clips.get(s.active_clip_index)) {
            Some(clip) if source_t >= clip.source_start_sec as f32 => {
                source_t_prev.max(clip.source_start_sec as f32)
            }
            _ => source_t_prev,
        };
        // le focus "auto" (suivi curseur) réutilise la même piste que le rendu du curseur.
        let cursor_for_zoom = cursor;
        // `pp` porte le zoom de la frame précédente, pour le flou de mouvement ; celui du plan
        // incliné y ajoute sa rotation de base et le poids de la caméra réelle (`tilt_trail`).
        let mut zoom_rotation = [0.0f32; 3];
        let mut zoom_rotation_prev = [0.0f32; 3];
        let mut zoom_tilt = 0.0f32;
        let mut zoom_camera = 0.0f32;
        let mut zoom_camera_prev = 0.0f32;
        let mut zoom_strength = 0.0f32;
        let mut zoom_strength_prev = 0.0f32;
        let mut zoom_aim = [0.5f32; 2];
        let mut zoom_orbit = [0.5f32; 2];
        let (mut zoom_aim_prev, mut zoom_orbit_prev) = ([0.5f32; 2], [0.5f32; 2]);
        // Curseur masqué → pas de piste pour ce qui anime le plan (parallaxe, impact, orbite en
        // focus auto) : un plan ne bouge que sous un pointeur qu'on voit. Preview et export
        // chargent la piste dans tous les cas (le focus auto la suit), cette porte fait le reste.
        let parallax_track = cursor_for_zoom.filter(|_| scene.is_some_and(|s| s.cursor.show));
        // A turned clip is planned in what the viewer sees: its crop (stored in source
        // coordinates) is mirrored here, its cursor track is mirrored where it is loaded, and
        // only the screen layer's sampling maps back to the texture (`screen_src`).
        let screen_turn = scene.is_some_and(|s| s.screen_turned());
        let active_crop = scene
            .and_then(|scene| scene.crop_by_clip.get(scene.active_clip_index).copied().flatten())
            .map(|c| {
                if screen_turn {
                    SceneCrop { x: 1.0 - c.x - c.width, y: 1.0 - c.y - c.height, ..c }
                } else {
                    c
                }
            });
        if !zoom_regions.is_empty() {
            // L'orbite en focus auto lit le curseur dans l'image SOURCE recadrée — pas dans la
            // coupe zoomée, qu'un focus auto recentre sur lui — et ignore ce qu'une coupe retire.
            let camera = crate::regions::CameraFrame {
                track: parallax_track,
                crop: normalized_crop(active_crop),
                window: scene
                    .and_then(|s| s.clips.get(s.active_clip_index))
                    .map(|c| [c.source_start_sec as f32, c.source_end_sec as f32])
                    .unwrap_or([f32::NEG_INFINITY, f32::INFINITY]),
            };
            let zs =
                crate::regions::zoom_state_in(zoom_regions, source_t, cursor_for_zoom, &camera, &clock);
            p.zoom = zs.scale;
            p.focus = zs.focus;
            zoom_rotation = zs.rotation;
            zoom_tilt = zs.tilt;
            zoom_camera = zs.camera;
            zoom_strength = zs.strength;
            zoom_aim = zs.aim;
            zoom_orbit = zs.orbit;
            // Même `CameraFrame` qu'à la frame courante : la caméra réelle d'avant (poids, visée,
            // orbite) sert au flou du mode 8. Échelle et focus n'en dépendent pas.
            let zs_p = crate::regions::zoom_state_in(
                zoom_regions,
                source_t_prev,
                cursor_for_zoom,
                &camera,
                &clock,
            );
            pp.zoom = zs_p.scale;
            pp.focus = zs_p.focus;
            zoom_rotation_prev = zs_p.rotation;
            zoom_camera_prev = zs_p.camera;
            zoom_strength_prev = zs_p.strength;
            zoom_aim_prev = zs_p.aim;
            zoom_orbit_prev = zs_p.orbit;
        }
        // Full Camera ignore le rétrécissement réactif de la webcam (design web : mélanger
        // "rétrécit pour le zoom" et "grandit en plein cadre" dans la même frame n'a pas de sens).
        let cam_progress =
            crate::regions::camera_fullscreen_progress_at(cam_regions, source_t, &clock);
        let cam_progress_prev =
            crate::regions::camera_fullscreen_progress_at(cam_regions, source_t_prev, &clock);
        let shape_fade =
            crate::regions::camera_fullscreen_shape_at(cam_regions, source_t, &clock);
        // rétrécissement réactif : la webcam garde 70 % de sa taille pendant un zoom actif, quel
        // que soit son niveau (elle suivait 1/zoom, et rétrécissait donc d'autant plus que le zoom
        // était profond : ×0,6 au zoom maximal). L'enveloppe est celle de la région : elle descend
        // avec le ease-in du zoom, tient 0,7 sur le span, remonte avec le ease-out. Une région à
        // échelle 1 ne zoome rien : elle laisse la caméra à sa taille. Ignoré pendant Full Camera
        // (voir ci-dessus).
        let reactive_scale = |strength: f32, zoom: f32, progress: f32, layout_weight: f32| -> f32 {
            if layout_weight > 0.0 && progress <= 0.0 && zoom > 1.0 && strength.is_finite() {
                (1.0 - 0.3 * strength.clamp(0.0, 1.0) * layout_weight).clamp(0.7, 1.0)
            } else {
                1.0
            }
        };
        // `lp.webcam_size_scale` vient de `scene.layout.webcamSize` (voir `live_params_from_scene`)
        // — le MÊME nombre que le fraction webcamSizePreset déjà pris en compte côté app pour
        // calculer `wr` (`computeCompositeLayout`, TS). Quand l'app fournit un `webcam_rect`
        // explicite, la taille y est donc déjà cuite : réappliquer `lp.webcam_size_scale` ici
        // double-échelonnerait la boîte (ex. un preset 34% → webcam rendue à ~34%×34% ≈ 12% au
        // lieu de 34%, la webcam apparaissant bien plus petite que ce que montre l'aperçu web).
        // Seul `reactive_scale` (rétrécissement pendant un zoom, une valeur ANIMÉE par frame que
        // le rect statique de l'app ne capture pas) doit encore s'appliquer dans ce cas.
        let base_size_scale = if app_webcam_rect.is_some() { 1.0 } else { lp.webcam_size_scale };
        let webcam_size_scale = base_size_scale * reactive_scale(zoom_strength, p.zoom, cam_progress, webcam_reactive);
        let webcam_size_scale_prev =
            base_size_scale * reactive_scale(zoom_strength_prev, pp.zoom, cam_progress_prev, webcam_reactive_prev);

        // padding : échelle globale du layout autour du centre du cadre (parité web frameRenderer :
        // paddingScale = 1 - padding*0.4 → padding 0 = plein cadre). S'applique à TOUS les presets :
        // côté web, side-by-side et top/bottom soudent écran+caméra en un bloc unique et c'est ce
        // bloc que le padding rétrécit (cf. `compositeLayout.ts`, branche `block`). Vertical-stack
        // en était exempté tant qu'il était full-bleed ; il ne l'est plus.
        let padding_scale = 1.0 - lp.padding * 0.4;
        let scale_frame = |dst: [f32; 4], s: f32| -> [f32; 4] {
            [0.5 + (dst[0] - 0.5) * s, 0.5 + (dst[1] - 0.5) * s, dst[2] * s, dst[3] * s]
        };
        // webcam : ancrée à son coin bas-droite (grandit vers le haut-gauche, pas depuis le centre).
        let scale_corner_br = |dst: [f32; 4], s: f32| -> [f32; 4] {
            let (brx, bry) = (dst[0] + dst[2], dst[1] + dst[3]);
            let (nw, nh) = (dst[2] * s, dst[3] * s);
            [brx - nw, bry - nh, nw, nh]
        };
        // parité web (compositeLayout) : rectangle/rounded gardent le ratio natif de la webcam ;
        // square/circle forcent un carré (side = min). Le placement de base est carré → on ajuste
        // ici, en gardant le coin bas-droite fixe (cohérent avec le size-scale).
        let is_square_shape = matches!(lp.webcam_shape, 1 | 2); // circle | square
        let cam_ar = if is_square_shape { 1.0 } else { (wcw / wch).max(0.01) };
        let fit_cam_aspect = |dst: [f32; 4]| -> [f32; 4] {
            let s = (dst[2] * rw).min(dst[3] * rh); // côté carré de base (px)
            let (pw, ph) = if cam_ar >= 1.0 { (s, s / cam_ar) } else { (s * cam_ar, s) };
            let (nw, nh) = (pw / rw, ph / rh);
            let (brx, bry) = (dst[0] + dst[2], dst[1] + dst[3]);
            [brx - nw, bry - nh, nw, nh]
        };
        // Variante ancrée à l'ANCRE de la caméra (au lieu du coin bas-droite) de `dst`, pour le cas
        // où `dst` vient de `app_webcam_rect` : ce rect est déjà la position que l'utilisateur a
        // choisie (résolue côté app via `computeCompositeLayout`) — l'ancrer au coin bas-droite
        // comme le fait `fit_cam_aspect` (pensé pour le placement par DÉFAUT) réancrerait la
        // webcam posée n'importe où d'autre à ce coin (bug rapporté : webcam au coin bas-gauche,
        // rendu natif décalé).
        //
        // L'app pose la caméra à marge constante de son ancre (un coin ou un milieu de bord) :
        // `x = marge + fx·(W − 2·marge − w)`, donc le point de la boîte à la fraction `fx` vaut
        // `marge + fx·(W − 2·marge)` quelle que soit sa largeur. Rétrécir autour de ce point-là,
        // c'est exactement la mise en page de l'app à la taille réduite : une caméra de coin garde
        // sa marge aux deux bords, une caméra de milieu de bord reste centrée sur lui. Rétrécir
        // vers son propre centre l'arrachait de son coin pendant chaque zoom. Sans ancre (vieux
        // payload), le centre.
        let anchor = scene.map(|s| s.layout.webcam_anchor_fractions()).unwrap_or([0.5, 0.5]);
        let scale_anchored = |dst: [f32; 4], s: f32| -> [f32; 4] {
            let (ax, ay) = (dst[0] + dst[2] * anchor[0], dst[1] + dst[3] * anchor[1]);
            let (nw, nh) = (dst[2] * s, dst[3] * s);
            [ax - nw * anchor[0], ay - nh * anchor[1], nw, nh]
        };
        // Le crop de l'utilisateur (dialogue "Edit clip") a son PROPRE ratio (ex. une bande
        // verticale 9:16 recadrée dans une source 16:9) — le zoom appliqué ensuite (§
        // `screen_source_rect`) le préserve (mêmes facteurs sur les deux axes), donc c'est bien
        // le ratio du CROP qui doit dimensionner le quad de destination, pas celui (fixe, issu
        // du preset de layout) de `p.screen.dst`. Sans ça, le rect recadré (dont le ratio propre
        // diffère de la boîte du preset) se retrouve étiré pour remplir cette boîte — parité web
        // cassée : `computeCompositeLayout`/`centerRectInBounds` (TS) contiennent déjà le crop
        // dans sa boîte en respectant son ratio, le natif ne le faisait pas (rapport utilisateur).
        let crop_aspect = match active_crop {
            Some(c) if c.width > 0.0001 && c.height > 0.0001 => {
                (c.width * scw) / (c.height * sch).max(0.0001)
            }
            _ => scw / sch.max(0.0001),
        };
        // Contain (parité `centerRectInBounds`) : rétrécit `dst` (centré) pour que son ratio
        // devienne `aspect`, sans jamais dépasser sa boîte d'origine. La boîte se mesure en px du
        // render target, qui porte la géométrie de sortie : son ratio est celui qu'on verra.
        let fit_dst_to_aspect = |dst: [f32; 4], aspect: f32| -> [f32; 4] {
            let box_w_px = dst[2] * rw;
            let box_h_px = dst[3] * rh;
            let box_ar = box_w_px / box_h_px.max(0.0001);
            let (nw_px, nh_px) = if aspect > box_ar {
                (box_w_px, box_w_px / aspect.max(0.0001))
            } else {
                (box_h_px * aspect, box_h_px)
            };
            let (nw, nh) = (nw_px / rw, nh_px / rh);
            let (cx, cy) = (dst[0] + dst[2] * 0.5, dst[1] + dst[3] * 0.5);
            [cx - nw * 0.5, cy - nh * 0.5, nw, nh]
        };
        // Quand l'app a résolu la boîte écran, elle a DÉJÀ appliqué le padding (le rect est
        // calculé contre `maxContentSize`) et l'a DÉJÀ mise au ratio du crop
        // (`computeCompositeLayout` reçoit la taille de la source recadrée) : rejouer
        // `scale_frame` + `fit_dst_to_aspect` par-dessus appliquerait le padding deux fois et
        // re-contiendrait une boîte déjà au bon ratio. Même raisonnement que pour la webcam.
        let fit_screen = |dst: [f32; 4]| {
            if app_screen_rect.is_some() {
                dst
            } else {
                fit_dst_to_aspect(scale_frame(dst, padding_scale), crop_aspect)
            }
        };
        // Issue #179 : le zoom se jouait entièrement dans la coupe source, donc la boîte
        // écran restait au rect paddé et le zoom butait sur cette frontière au lieu
        // d'atteindre les bords du cadre. On rend le zoom à la BOÎTE (cf. `remap_box`) :
        // la coupe dessinée redevient le crop nu, la boîte porte le grossissement et
        // déborde le padding — c'est la géométrie de `applyZoomTransform` (TS).
        let s_box = fit_screen(p.screen.dst);
        let s_box_prev = fit_screen(pp.screen.dst);
        // Le cadre ne touche PAS à la boîte écran : il pousse vers l'extérieur, dans la place que
        // le layout de l'app lui a faite (le padding se mesure depuis son bord extérieur,
        // `computeCompositeLayout`). Ombre, masques, annotations et curseurs, ancrés sur `s_dst`,
        // n'ont donc rien à rattraper.
        // Le cadre et son thème. `resolved` ramène les anciennes valeurs `window-light` /
        // `window-dark` au chrome de fenêtre, et `theme_override` leur rend le thème qu'elles
        // nommaient : un projet qui les porte encore rend exactement ce qu'il rendait, sans que
        // le document ait à être migré.
        let scene_frame = scene.map(|s| s.effects.frame).unwrap_or_default();
        let frame_kind = scene_frame.resolved();
        let frame_dark = scene_frame
            .theme_override()
            .or_else(|| scene.map(|s| s.effects.frame_theme))
            .is_some_and(|t| t == crate::scene::SceneFrameTheme::Dark);
        // Le corps du cadre autour de l'écran : la barre et le filet de la fenêtre, la lunette
        // d'un appareil, en multiples de l'unité du cadre. Ce qui sort du plan (socle, pied) n'y
        // est pas. Des fractions de la boîte : sous un zoom, `remap_box` les emporte avec elle.
        let s_box_px = [s_box[2] * rw, s_box[3] * rh];
        let s_box_u = frame_unit_px(s_box_px, [rw, rh]);
        let frame_margins = match frame_kind {
            crate::scene::SceneFrame::None => None,
            k if k.is_device() => Some(device_frame_margins(k, s_box_px, s_box_u)),
            _ => Some(window_frame_margins(s_box_px, s_box_u)),
        };
        let (s_base, s_base_prev) = (s_box, s_box_prev);
        // Layouts "bloc" (side-by-side / top-bottom) : la boîte écran est un SLOT au ratio
        // arbitraire, et le web y fait tenir l'image en `cover` (`computeCompositeLayout`
        // renvoie `screenCover: true`, honoré par `frameRenderer`). Le natif l'ignorait, donc
        // il étirait la source pour remplir le slot — visible dès que le clip est recadré,
        // puisque le crop éloigne encore le ratio de la source de celui du slot.
        //
        // Le cover s'applique APRÈS le crop et le zoom, sur leur rect résultant : le crop
        // décide quoi montrer, le zoom où regarder, le cover comment habiller la boîte. Son
        // ratio de boîte se lit sur `s_base` : `remap_box` met les deux axes à la même
        // échelle, donc la boîte finale a le même ratio et le cover ne dépend pas d'elle
        // (ce qui casserait la circularité coupe → boîte → coupe).
        // A zoom already running inside a block keeps that viewport until it settles.
        // Releasing its clip halfway into PiP would inflate the frame and then shrink it
        // during the same zoom-out. This is derived from time, so seeks and exports agree.
        let keep_screen_clip = zoom_strength > 0.0 && sampled_layout.as_ref()
            .and_then(|s| s.keep_screen_clip_from_sec)
            .is_some_and(|from| crate::regions::zoom_continues_since(zoom_regions, from, source_t, &clock));
        let keep_screen_clip_prev = zoom_strength_prev > 0.0 && previous_layout.as_ref()
            .and_then(|s| s.keep_screen_clip_from_sec)
            .is_some_and(|from| crate::regions::zoom_continues_since(zoom_regions, from, source_t_prev, &clock));
        let screen_cover = keep_screen_clip || sampled_layout.as_ref().map(|s| s.layout.screen_cover)
            .unwrap_or_else(|| scene.map(|s| s.layout.screen_cover).unwrap_or(false));
        let cover_box_ar = screen_cover.then_some((s_base[2] * rw) / (s_base[3] * rh).max(0.0001));
        // Remplissage du format (`screen_follow`) : la fenêtre du cover suit le curseur lissé,
        // en UV. Sans piste, elle reste centrée.
        let follow = cover_box_ar.is_some() && scene.is_some_and(|s| s.layout.screen_follow);
        let follow_at = |t: f32| -> Option<[f32; 2]> {
            let (x, y) = cursor.filter(|_| follow)?.follow_at(t)?;
            Some([x * u_max, y * v_max])
        };
        let previous_cover_box_ar = (keep_screen_clip_prev || previous_layout.as_ref()
            .map(|sample| sample.layout.screen_cover).unwrap_or(screen_cover))
            .then_some((s_base_prev[2] * rw) / (s_base_prev[3] * rh).max(0.0001));
        let cover_for = |uv: [f32; 4], at: Option<[f32; 2]>, box_ar: Option<f32>| -> [f32; 4] {
            match (box_ar, at) {
                (Some(ar), Some(at)) => follow_cover_uv_rect(uv, [stw as f32, sth as f32], ar, at),
                (Some(ar), None) => cover_uv_rect(uv, [stw as f32, sth as f32], ar),
                (None, _) => uv,
            }
        };
        let cover = |uv, at| cover_for(uv, at, cover_box_ar);
        // La coupe RÉFÉRENCE (zoom entier) est celle qui remplissait la boîte paddée avant
        // ce correctif ; la coupe DESSINÉE ne porte plus que le crop. `remap_box` reporte la
        // seconde à travers le mapping de la première, ce qui conserve le cadrage exact.
        // Le focus courant reste volontairement utilisé pour la frame précédente, comme avant.
        //
        // Sous un plan incliné (angle fixe ou caméra réelle), le remplissage penche la CARTE : la
        // boîte est le slot, la coupe la fenêtre zoomée qu'il montre, et rien ne la rogne. Le slot
        // n'y est pas un conteneur qu'on voit, comme dans un bloc : rogner à son rect droit le plan
        // de l'enregistrement entier y coupait des coins à plat. Sous la caméra réelle, c'est sa
        // visée qui cadre le zoom (`regions::resolve_focus` laisse la boîte zoomer sur son centre).
        let fill_tilt =
            follow && (zoom_camera > 0.0 || !crate::regions::is_identity_rotation(zoom_rotation));
        let focus = if fill_tilt && zoom_camera > 0.0 { zoom_aim } else { p.focus };
        let cut_ref =
            cover(screen_source_rect(u_max, v_max, active_crop, p.zoom, focus), follow_at(source_t));
        let cut_ref_prev = cover_for(
            screen_source_rect(u_max, v_max, active_crop, pp.zoom, focus),
            follow_at(source_t_prev), previous_cover_box_ar,
        );
        // Sous le remplissage, la coupe dessinée est le crop ENTIER : la fenêtre bouge, et une
        // coupe dessinée qui ne la contiendrait plus laisserait un trou dans le slot. Le masque du
        // slot (`screen_mask`) rogne le reste.
        let crop_cut = screen_source_rect(u_max, v_max, active_crop, 1.0, p.focus);
        let flat_cut = if follow { crop_cut } else { cover(crop_cut, None) };
        // Le remplissage incliné dessine la fenêtre zoomée elle-même : sa boîte est le slot.
        let cut = if fill_tilt { cut_ref } else { flat_cut };
        // Ce que l'écran montre au repos : la fenêtre couverte, suivie ou non. Le curseur, les coins
        // et l'ombre se mesurent sur elle, pas sur la coupe entière que le remplissage dessine.
        let window = cover(crop_cut, follow_at(source_t));
        let shown = |i: usize| (crop_cut[i + 2] - crop_cut[i]) / (window[i + 2] - window[i]).max(1e-6);
        let screen_unit_px =
            screen_unit_px([s_base[2] * rw * shown(0), s_base[3] * rh * shown(1)], padding_scale);
        // Impact du clic, un réglage du curseur qui vaut sous toutes les caméras : sous un angle
        // fixe, mêmes piste, coupe, porte et budget que la parallaxe ; sous la caméra réelle, les
        // mêmes clics font reculer l'œil ; sur un écran droit, l'écran lui-même (`pressed`).
        let (impact, press) = match (scene, parallax_track) {
            (Some(s), Some(track)) if s.cursor.click_impact => {
                click_impact_at(s, cfg, &lp, track, source_t, cut, [u_max, v_max])
            }
            _ => ([0.0; 3], 0.0),
        };
        // Sur un écran droit, le clic fait reculer l'écran comme l'œil recule sous la caméra réelle
        // (`camera::PRESS`) : la boîte rapetisse autour de son centre, puis revient. Le faire
        // basculer depuis l'écran droit amènerait des arêtes sur les axes (la règle des 2°). Là où
        // un angle fixe est installé, la bascule prend le relais (`tilt_gate`) ; sous la caméra
        // réelle, l'œil (son poids). Même recul aux deux frames : comme la bascule, l'impact
        // n'entre pas dans le flou de mouvement.
        let flat_press = press * (1.0 - crate::regions::tilt_gate(zoom_tilt)) * (1.0 - zoom_camera);
        let pressed = |b: [f32; 4]| -> [f32; 4] {
            let k = 1.0 / (1.0 - crate::camera::PRESS * flat_press);
            [b[0] + b[2] * (1.0 - k) * 0.5, b[1] + b[3] * (1.0 - k) * 0.5, b[2] * k, b[3] * k]
        };
        // Sous la caméra réelle, la visée et l'orbite vivent dans le recadrage, comme le focus :
        // même report dans la coupe (un cover la rogne). La mise au point suit le pointeur lissé
        // (l'orbite), pas le point visé : celui-ci reste au centre au zoom 1 et bute sur sa portée
        // au zoom, là où le spectateur regarde le pointeur.
        // Sous le remplissage incliné, la coupe est déjà la fenêtre zoomée : la caméra filme la
        // carte au zoom 1, entière et contenue dans son slot depuis toute l'orbite
        // (`camera::View::new`), et l'œil se place sur le pointeur dans l'enregistrement entier,
        // où vit le poids de l'orbite (rapportée à la fenêtre, elle sauterait à l'entrée du zoom).
        let pose = |weight: f32, aim: [f32; 2], orbit: [f32; 2], zoom: f32| {
            if fill_tilt {
                crate::camera::CameraPose {
                    weight,
                    aim: [0.5; 2],
                    orbit: focus_in_cut(u_max, v_max, active_crop, orbit, crop_cut),
                    zoom: 1.0,
                    press,
                }
            } else {
                crate::camera::CameraPose {
                    weight,
                    aim: focus_in_cut(u_max, v_max, active_crop, aim, cut),
                    orbit: focus_in_cut(u_max, v_max, active_crop, orbit, cut),
                    zoom,
                    press,
                }
            }
        };
        let camera = (zoom_camera > 0.0).then(|| pose(zoom_camera, zoom_aim, zoom_orbit, p.zoom));
        // La caméra réelle de la frame d'avant, dès qu'elle y était active — y compris quand elle
        // ne l'est plus à celle-ci (fin de sa moitié d'une transition vers un angle fixe) ; `None`
        // quand elle ne l'était pas, et le mode 8 reprend alors la rotation d'avant.
        let camera_prev = (zoom_camera_prev > 0.0)
            .then(|| pose(zoom_camera_prev, zoom_aim_prev, zoom_orbit_prev, pp.zoom));
        let focus_plane = match camera {
            // Le pointeur sur la carte, là où l'orbite du remplissage n'est pas dans la coupe.
            Some(_) if fill_tilt => focus_in_cut(u_max, v_max, active_crop, zoom_orbit, cut),
            Some(pose) => pose.orbit,
            None => focus_in_cut(u_max, v_max, active_crop, p.focus, cut),
        };
        let s_dst = pressed(remap_box(s_base, cut_ref, cut));
        // Parallaxe : calculée ici, une fois la coupe connue — elle mesure la vitesse du curseur
        // en coupes VISIBLES par seconde. La coupe visible est `cut_ref`, zoom compris : `cut`
        // ne porte plus que le crop depuis #179, et sous un x2 le même geste traverse deux fois
        // plus d'écran. La coupe passe au repère normalisé du curseur.
        let cut_norm = [
            cut_ref[0] / u_max.max(1e-6),
            cut_ref[1] / v_max.max(1e-6),
            cut_ref[2] / u_max.max(1e-6),
            cut_ref[3] / v_max.max(1e-6),
        ];
        let zoom_rotation_dyn = crate::regions::dynamic_tilt(
            source_t,
            parallax_track,
            cut_norm,
            zoom_tilt,
            impact,
        );
        let s_dst_prev = pressed(remap_box(s_base_prev, cut_ref_prev, cut));
        // le padding n'affecte QUE l'écran (la quantité de fond révélée). La webcam reste ancrée
        // en bas-droite à sa marge fixe, quelle que soit la valeur de padding (pas de scale_frame)
        // — SAUF quand l'app a résolu un placement explicite (`app_webcam_rect`, drag-to-reposition
        // compris). Ce rect est déjà exprimé en fraction de la sortie (calculé côté web par
        // `computeCompositeLayout` avec les vraies dimensions de sortie), position ET aspect déjà
        // corrects. `fit_cam_aspect`/`scale_corner_br` (chemin preset par défaut) y sont donc
        // inadaptés : ils le réancreraient au coin bas-droite, en ignorant la position choisie par
        // l'utilisateur (rapport : webcam glissée au coin bas-gauche, rendue ailleurs), et
        // recalculeraient un aspect déjà juste. On garde seulement `scale_anchored` (zoom réactif,
        // préserve l'ancre et l'aspect), et le rect est dessiné tel quel : le render target porte
        // la géométrie de sortie, rien ne le déforme après coup.
        let mut w_dst = if app_webcam_rect.is_some() {
            scale_anchored(p.webcam.dst, webcam_size_scale)
        } else {
            fit_cam_aspect(scale_corner_br(p.webcam.dst, webcam_size_scale))
        };
        let mut w_dst_prev = if app_webcam_rect.is_some() {
            scale_anchored(pp.webcam.dst, webcam_size_scale_prev)
        } else {
            fit_cam_aspect(scale_corner_br(pp.webcam.dst, webcam_size_scale_prev))
        };

        // Full Camera : la caméra PREND le cadre — parité `computeCameraFullscreenRect` (TS).
        // La cible est exactement [0,0,1,1] : pas de marge, pas de padding, pas d'arrondi, et
        // plus rien de la composition (fond, écran, ombre) derrière. Le rect change de ratio en
        // chemin, mais `cover_crop_uv` (plus bas) dérive la coupe source du ratio RÉEL de la
        // boîte à chaque frame : la caméra n'est donc jamais étirée pendant l'animation.
        let fullscreen_dst = |dst: [f32; 4], progress: f32| -> [f32; 4] {
            if progress <= 0.0 {
                return dst;
            }
            let lerp = |a: f32, b: f32| a + (b - a) * progress;
            [lerp(dst[0], 0.0), lerp(dst[1], 0.0), lerp(dst[2], 1.0), lerp(dst[3], 1.0)]
        };
        // Petit côté de la boîte caméra AVANT que Full Camera ne la fasse grandir. C'est la
        // référence du rayon de coin : le zoom réactif est déjà dedans (il rétrécit la boîte,
        // donc l'arrondi suit tout seul — parité `borderRadius * reactiveFactor` côté TS), alors
        // que Full Camera ne fait pas grossir l'arrondi, il le DISSOUT (cf. `shape_fade`).
        let w_nominal_min = (w_dst[2] * rw).min(w_dst[3] * rh);
        w_dst = fullscreen_dst(w_dst, cam_progress);
        w_dst_prev = fullscreen_dst(w_dst_prev, cam_progress_prev);

        // Aucun contre-étirement ici : le render target porte la géométrie de sortie, rien n'est
        // étiré après coup, donc aucun rect n'est rétréci pour compenser.
        // Le dessin du coin (SDF, shaders.hlsl) compare le rayon à `quad_px`, exprimé en px du
        // RENDER TARGET : c'est donc dans cet espace-là qu'il faut le lui donner.
        //
        // Toutes les longueurs de la scène sont des FRACTIONS ; on les multiplie ici par ce
        // qu'elles mesurent, dans l'espace du render target. C'est ce qui rend preview et export
        // identiques : « un pixel » n'y désigne pas la même chose (la preview rastérise dans un
        // cadre contain-fitté plus petit, cf. `preview_render_size`), alors qu'une fraction, si.
        // `frame_min_px` est la référence des quantités relatives au CADRE ; un rayon de coin,
        // lui, se mesure contre sa propre boîte — il doit rester en place quand on redimensionne
        // la boîte, pas suivre le cadre.
        let frame_min_px = rw.min(rh);
        let s_px = [s_dst[2] * rw, s_dst[3] * rh];
        let app_screen_radius_frac = sampled_layout.as_ref().map(|s| s.layout.screen_radius_frac)
            .unwrap_or_else(|| scene.and_then(|s| s.layout.screen_radius_frac));
        let scene_roundness_frac = scene.map(|s| s.effects.roundness_frac);
        // ---- Le rayon des coins, en UN seul endroit ----
        //
        // SANS CADRE, rien ne change, à l'octet : le slider Roundness en px de sortie, ou le rayon
        // qu'un layout en bloc a résolu pour sa boîte écran (parité exacte avec la caméra). Le
        // rayon suit la boîte : quand le zoom l'agrandit (issue #179), les coins grandissent avec
        // elle puis sortent du cadre — comme le masque de la référence, qui porte le même
        // `br: maskBorderRadius * camS` et quitte l'étage au même moment.
        //
        // SOUS UN CADRE, le slider parcourt 0 → le plafond de CE cadre (`frame_roundness_cap`),
        // en unités du cadre : le même coin sur un clip 16:9, 9:16, 1:1, 4:3 ou 21:9, et aucune
        // position de la course ne rend un cadre laid (un arrondi qui mord la barre de titre de
        // la fenêtre, ou un coin d'écran de téléphone sur un portable). Il vaut pour le métrage,
        // donc pour l'ouverture ; le corps en est CONCENTRIQUE (`concentric_radius`), si bien que
        // chaque bordure garde son épaisseur tout autour de chaque coin. Sous le chrome de
        // fenêtre, les coins HAUTS du métrage restent carrés, à ras de la barre : l'arrondi du
        // haut se fait une seule fois, par le cadre (`screen_square_top`, `screen_top_lift_px`).
        let radius_for = |s_px: [f32; 2], app_radius: Option<f32>| match (cfg.rounded, app_radius, scene_roundness_frac) {
            (false, _, _) => 0.0,
            (true, _, _) if frame_kind != crate::scene::SceneFrame::None => {
                let t = scene.map(roundness_slider_position).unwrap_or(0.0);
                t * frame_roundness_cap(frame_kind) * frame_unit_px(s_px, [rw, rh])
            }
            // Preset en bloc : le rayon appartient à la boîte écran (parité exacte avec la caméra).
            (true, Some(f), _) => f * s_px[0].min(s_px[1]),
            // Scène sans rayon imposé : slider Roundness, en px d'une référence 1080 rapportée à
            // l'écran (`screen_unit_px`) — ni à la source, ni au cadre.
            (true, None, Some(f)) => f * screen_unit_px,
            // Fixture/bench (pas de scène) : chemin inspector historique, inchangé.
            (true, None, None) => p.screen.radius * lp.radius_scale,
        };
        let outer_radius_of = |s_px: [f32; 2]| {
            let target = radius_for(s_px, app_screen_radius_frac);
            sampled_layout.as_ref().and_then(|sample| sample.from_layout.map(|from| {
                let initial = radius_for(s_px, from.screen_radius_frac);
                initial + (target - initial) * sample.progress
            })).unwrap_or(target)
        };
        let s_radius = screen_corner_radius_px(outer_radius_of(s_px), s_px);
        // Layouts en bloc : le slot masque l'écran (`ScreenMask`), avec les coins de l'écran AU
        // REPOS — la boîte, elle, grandit avec le zoom. `screen_cover` est le drapeau du slot :
        // l'app le lève pour ces deux layouts, sur un clip qui a une caméra, et pour le
        // remplissage du format, qui exclut les cadres (`formatFillAvailability`). Un cadre sous
        // un slot est donc toujours dans un bloc : il y devient le conteneur, au repos autour.
        // Le remplissage incliné n'a pas de masque : sa boîte est le slot, et la carte penche entière.
        let screen_mask = (screen_cover && !fill_tilt).then(|| {
            let slot_px = [s_base[2] * rw, s_base[3] * rh];
            let cover_mix = if keep_screen_clip { 1.0 }
                else { sampled_layout.as_ref().map(|s| s.screen_cover_mix).unwrap_or(1.0) };
            let slot_radius = screen_corner_radius_px(outer_radius_of(slot_px), slot_px);
            ScreenMask {
                // A free PiP has no clipping; its equivalent mask is the zoomed box.
                // Morph between that box and the fixed block slot before dropping the mask.
                // Keep settled geometry bit-exact: a + (b - a) can round away from b.
                rect: if cover_mix >= 1.0 { s_base } else if cover_mix <= 0.0 { s_dst }
                    else { lerp4(s_dst, s_base, cover_mix) },
                radius_px: if cover_mix >= 1.0 { slot_radius } else if cover_mix <= 0.0 { s_radius }
                    else { lerp(s_radius, slot_radius, cover_mix) },
                square_top: frame_kind == crate::scene::SceneFrame::Window,
            }
        });
        // Le cadre se construit autour de la boîte écran, zoom compris ; sous le masque d'un bloc,
        // autour du slot au repos et de ses coins, qui ne zooment pas.
        let (f_px, f_radius) = match screen_mask {
            Some(m) => ([m.rect[2] * rw, m.rect[3] * rh], m.radius_px),
            None => (s_px, s_radius),
        };
        let window_frame = frame_margins.map(|margins| {
            let (l, t, b) = (margins[0] * f_px[0], margins[1] * f_px[1], margins[3] * f_px[1]);
            // La fenêtre n'a qu'un rayon (mode 14) : celui de ses coins BAS, où le métrage s'arrondit
            // sous le filet. En haut, le contour intérieur du chrome a le rayon du métrage, remonté
            // sous la barre (`sd_screen_under_bar`) : le même arc, rentré du filet.
            let top = match frame_kind {
                crate::scene::SceneFrame::Window => concentric_radius(f_radius, l, b),
                _ => concentric_radius(f_radius, l, t),
            };
            // Portable et moniteur : la coque garde ses rayons, seule l'ouverture suit le slider.
            let radius = match device_shell_radius(frame_kind) {
                Some(shell) => shell.map(|r| r * frame_unit_px(f_px, [rw, rh])),
                None => [top, concentric_radius(f_radius, l, b)],
            };
            WindowFrame { kind: frame_kind, dark: frame_dark, margins, radius }
        });
        let w_px = [w_dst[2] * rw, w_dst[3] * rh];
        // Rayon caméra. Le slider Roundness ne s'y applique jamais (il ne vaut que pour l'ÉCRAN).
        // Quand l'app le résout (`computeCompositeLayout`, source unique), on le prend : c'est la
        // seule façon que les deux moitiés d'un layout en bloc soient encadrées à l'identique,
        // l'écran consommant déjà `screen_radius_frac` du même calcul. La table ci-dessous en
        // était une SECONDE, indépendante — fraction différente (0.12 vs 0.06 côté web) et sans
        // bornes — donc écran et caméra ne pouvaient pas s'accorder.
        let app_webcam_radius_frac = sampled_layout.as_ref().map(|s| s.layout.webcam_radius_frac)
            .unwrap_or_else(|| scene.and_then(|s| s.layout.webcam_radius_frac));
        // Full Camera dissout la forme en prenant le cadre : le rayon fond vers 0, donc le cercle
        // devient un rect à coins de plus en plus francs puis un plein cadre net — aucun masque
        // ne survit au plein écran. Il fond sur sa propre courbe, en retard sur le rect
        // (`camera_fullscreen_shape_at`). `computeCameraFullscreenRect` (TS) le lerpe encore
        // avec le progrès, mais ce rayon-là n'habille qu'une `<video>` cachée.
        let w_radius = shape_fade
            * w_nominal_min
            * match app_webcam_radius_frac {
                Some(f) => f,
                // Fallback (payload sans fraction, fixture/bench) : l'ancienne table, keyée sur la
                // forme. Rectangle ET square n'ont qu'un léger arrondi (0.12) et ne diffèrent que
                // par le ratio ; rounded est nettement plus arrondi (0.3) ; circle = demi-côté.
                None => match lp.webcam_shape {
                    1 => 0.5,
                    3 => 0.3,
                    _ => 0.12,
                },
            };

    // An opaque full-frame camera used to cover the screen by accident. Cutout makes
    // that footage visible again, so stop drawing it once either camera-only path settles.
    let show_screen = !lp.has_webcam || (cam_progress < 1.0 && match sampled_layout.as_ref() {
        Some(sample) => sample.preset != "camera-only" || sample.progress < 1.0,
        None => scene_preset.as_deref() != Some("camera-only"),
    });
    FrameGeometry {
        show_screen,
        webcam_shadow: sampled_layout.as_ref().map(|s| s.webcam_shadow)
            .unwrap_or_else(|| if matches!(scene_preset.as_deref(), Some("dual-frame") | Some("vertical-stack") | Some("camera-only")) { 0.0 } else { 1.0 })
            * input.scene.and_then(|scene| scene.effects.webcam_shadow).unwrap_or(0.6).clamp(0.0, 1.0) / 0.6,
        scene_preset,
        mb_taps,
        mb_amount,
        source_t,
        programme_t: input.programme_time.unwrap_or(frame / FPS),
        zoom_rotation,
        zoom_rotation_dyn,
        camera,
        zoom_rotation_prev,
        camera_prev,
        padding_scale,
        cut,
        content_cut: flat_cut,
        fill_tilt,
        focus_plane,
        // Sans scène (bench fixture), aucune zoom region, donc aucun tilt : rien à défocaliser.
        depth_of_field: scene.is_some_and(|s| s.effects.depth_of_field),
        s_dst,
        s_dst_prev,
        // La boîte écran telle qu'elle serait sans zoom : `remap_box` n'est PAS appliqué. C'est
        // le rect du CONTENU, celui où l'overlay web pose ses poignées : `layout.screenRect` tel
        // quel, puisqu'un cadre ne rétrécit plus le métrage.
        s_ann: s_base,
        s_radius,
        frame_min_px,
        screen_unit_px,
        w_dst,
        w_dst_prev,
        w_px,
        w_radius,
        shape_fade,
        window_frame,
        screen_mask,
        screen_turn,
        screen_uv_max: [u_max, v_max],
    }
}
