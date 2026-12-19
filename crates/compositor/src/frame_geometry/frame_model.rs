//! Modèle géométrique d'une frame : entrées de `plan_frame`, `FrameGeometry` et son implémentation.

use super::*;

/// Ce que `plan_frame` a besoin de savoir. Rien ici n'est un objet backend : ce sont des
/// dimensions, la scène, et les réglages live. C'est ce qui rend la fonction partageable.
pub struct FrameGeometryInput<'a> {
    /// Taille de la cible de rendu en px (`Compositor::rw()`/`rh()` côté Windows,
    /// `render_w`/`render_h` côté macOS).
    pub render_px: [f32; 2],
    /// Dimensions de la TEXTURE écran. Sur D3D11VA elles sont alignées macrobloc
    /// (1080 → 1088) ; sur CoreVideo elles sont nominales. L'écart est voulu et c'est
    /// exactement pourquoi `u_max`/`v_max` existent — ne jamais supposer texture == visible.
    pub screen_tex_px: [f32; 2],
    pub screen_visible_px: [f32; 2],
    pub webcam_visible_px: [f32; 2],
    /// Fraction utile de la texture écran : `visible / texture`.
    pub u_max: f32,
    pub v_max: f32,
    pub frame: f32,
    pub cfg: &'a Cfg,
    pub live: LiveParams,
    pub scene: Option<&'a Scene>,
    pub cursor: Option<&'a crate::cursor::CursorTrack>,
    pub timeline_t_override: Option<f32>,
    /// Temps PROGRAMME (secondes de sortie), continu à travers les coupes et les clips :
    /// `frames / out_fps` à l'export, `regions::ProgrammeClock` en preview. `None` = fixture
    /// (`frame / FPS`). Voir `FrameGeometry::programme_t`.
    pub programme_time: Option<f32>,
}

/// Les 15 valeurs que la moitié « dessin » consomme. Sur les 75 locaux que le calcul
/// produit, 60 meurent avant le premier draw — ce sont ceux-là, et seulement ceux-là,
/// qui traversent.
pub struct FrameGeometry {
    pub scene_preset: Option<String>,
    /// A transparent camera must reveal the wallpaper, not hidden screen footage.
    pub show_screen: bool,
    /// Continuous PiP shadow weight through a layout change.
    pub webcam_shadow: f32,
    pub mb_taps: f32,
    pub mb_amount: f32,
    pub source_t: f32,
    /// Horloge des effets qui vivent sur la SORTIE et non sur la source (fond animé) :
    /// `source_t` saute à chaque coupe et à chaque clip, pas elle. Recopiée telle quelle de
    /// l'entrée, jamais déduite de `frame` — en preview ce compteur n'est qu'un tick, qui
    /// diffère entre lecture et seek pour la même image.
    pub programme_t: f32,
    /// Rotation 3D de BASE (préset × force) : elle seule fixe l'échelle de containment et le
    /// choix mode 0 / mode 8.
    pub zoom_rotation: [f32; 3],
    /// Part dynamique du tilt (parallaxe, `regions::dynamic_tilt`), ajoutée à la base à la
    /// projection. Nulle quand la base est neutre.
    pub zoom_rotation_dyn: [f32; 3],
    /// Caméra réelle de `orbit` (`camera.rs`), `None` sans elle. Jamais en même temps
    /// qu'une `zoom_rotation` non nulle.
    pub camera: Option<crate::camera::CameraPose>,
    /// La rotation de base une frame d'écran plus tôt : avec `s_dst_prev` et `camera_prev`, le
    /// zoom d'AVANT, que le mode 8 floute (`tilt_trail`).
    pub zoom_rotation_prev: [f32; 3],
    /// La caméra réelle une frame plus tôt (poids, visée, orbite, zoom), `None` si elle n'y était
    /// pas active — même quand elle l'est à cette frame-ci, ou l'inverse.
    pub camera_prev: Option<crate::camera::CameraPose>,
    pub padding_scale: f32,
    /// Coupe source de l'écran en UV texture (crop utilisateur + zoom).
    pub cut: [f32; 4],
    /// La coupe que montrerait le même écran à plat : le repère du métrage (annotations, effets,
    /// gimbal de l'éditeur). Égale à `cut`, sauf sous le remplissage incliné, où `cut` n'est plus
    /// que la fenêtre zoomée qu'en montre la carte (`content_to_plane`).
    pub content_cut: [f32; 4],
    /// Remplissage du format sous un plan incliné : la carte penche dans son slot, fixe, et seul
    /// le métrage bouge dedans. Son flou de mouvement reste donc par pixel (`screen_trail`).
    pub fill_tilt: bool,
    /// Point de focus du zoom (résolu : suivi curseur et rampe compris) en 0..1 DANS la coupe
    /// dessinée `cut`, c'est-à-dire dans le plan que le mode 8 incline. Borné au plan : un focus
    /// que le cover a rogné retombe sur le bord. C'est lui qui fixe `z_focus` (`depth_mb`).
    pub focus_plane: [f32; 2],
    /// Réglage « Depth of field » du projet. Ne décide rien seul : voir `depth_of_field_on`.
    pub depth_of_field: bool,
    pub s_dst: [f32; 4],
    pub s_dst_prev: [f32; 4],
    /// Boîte écran **sans le zoom** : le conteneur auquel les annotations et les
    /// sous-titres sont ancrés — sauf le flou de confidentialité, qui suit le contenu
    /// (`privacy_mask`).
    ///
    /// C'est `s_dst` avant le `remap_box` du zoom, donc le rect que l'app a résolu
    /// (`layout.screenRect`, que le cadre ne touche pas) et que l'overlay web reçoit comme
    /// conteneur. Le contrat de
    /// `SceneAnnotation` est explicite : « deliberately NOT affected by the zoom crop — the
    /// overlay is a sibling of the element carrying the zoom transform, so annotations hold
    /// still while the content zooms underneath them ». Tant que le zoom vivait dans la
    /// coupe source, `s_dst` tenait ce rôle ; depuis l'issue #179 il vit dans la BOÎTE, donc
    /// `s_dst` grandit et se déplace avec lui — et les annotations le suivaient, sous-titres
    /// compris, qui se mettaient à zoomer avec l'écran.
    pub s_ann: [f32; 4],
    pub s_radius: f32,
    pub frame_min_px: f32,
    /// L'unité de l'ÉCRAN (`screen_unit_px`) : ce que mesurent le curseur, l'ombre de l'écran et
    /// ses coins sans cadre.
    pub screen_unit_px: f32,
    pub w_dst: [f32; 4],
    pub w_dst_prev: [f32; 4],
    pub w_px: [f32; 2],
    pub w_radius: f32,
    pub shape_fade: f32,
    /// Cadre autour de l'écran : chrome de fenêtre plat (mode 14) ou appareil modelé (mode 17).
    /// `None` : aucun, et le rendu est celui d'avant le cadre, à l'octet. `Some` : `s_dst` est
    /// déjà la boîte rétrécie, et `s_radius` le rayon des coins de l'écran — des seuls coins BAS
    /// sous une barre de titre (fenêtre, navigateur), des quatre pour les autres appareils.
    pub window_frame: Option<WindowFrame>,
    /// Layouts en bloc : le slot de l'écran, un conteneur qui le MASQUE (cf. `ScreenMask`).
    /// `None` ailleurs, et le rendu est celui d'avant, à l'octet.
    pub screen_mask: Option<ScreenMask>,
    /// The clip being composed is turned by 180°. Everything above is planned in display
    /// space; only the screen layer's texture sampling turns, through `screen_src`.
    pub screen_turn: bool,
    /// `[u_max, v_max]` of the screen texture: the valid area `screen_src` mirrors within.
    pub screen_uv_max: [f32; 2],
}

/// Le conteneur d'un layout en bloc (côte à côte, haut/bas) : un masque fixe, overflow hidden.
///
/// L'écran y garde la géométrie de tous les layouts — le zoom dans la boîte (#179), la 3D sur le
/// métrage — et seul son DESSIN est rogné au slot. Sans lui, la boîte zoomée débordait sur la
/// caméra et dans l'espace qui les sépare, et le bloc ne tenait plus. Le masque, lui, ne zoome
/// ni ne penche jamais : le layout garde son rect et ses coins, et son ombre est la sienne.
///
/// Sous un cadre, le cadre EST ce conteneur : fenêtre ou appareil, il reste au repos autour du
/// slot, à plat, et le slot est son ouverture. Le métrage zoome et penche dedans. C'est l'inverse
/// des autres layouts, où l'appareil zoome et penche avec l'écran (`FrameGeometry::frame_box`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ScreenMask {
    /// Le slot, en fractions de la sortie : `layout.screenRect`, que le zoom ne touche pas.
    pub rect: [f32; 4],
    /// Le rayon de ses coins, en px du render target : celui de l'écran au repos.
    pub radius_px: f32,
    /// Coins HAUTS carrés : le slot est sous la barre de la fenêtre qui le contient. À plat, le
    /// mode 0 le sait déjà (`screen_square_top`) ; incliné, le mode 8 le lit dans le signe de son
    /// rayon (`tilted_screen_cb`).
    pub square_top: bool,
}

impl ScreenMask {
    /// `dst` rogné au slot, en fractions de la sortie. `None` s'il n'en reste rien ; `dst` tel
    /// quel, à l'octet, s'il y tient déjà (une intersection recalculée en différerait d'un ulp).
    pub(super) fn clip(&self, dst: [f32; 4]) -> Option<[f32; 4]> {
        let [x, y, w, h] = self.rect;
        if dst[0] >= x && dst[1] >= y && dst[0] + dst[2] <= x + w && dst[1] + dst[3] <= y + h {
            return Some(dst);
        }
        let r = intersect_rect(dst, self.rect);
        (r[2] > 0.0 && r[3] > 0.0).then_some(r)
    }
}

/// Redessine un calque WARPÉ (modes 8 et 16 : coins TL/TR dans `fx`, BR/BL dans `src_prev`, en px
/// locaux à `dst` ; au mode 8, ceux de la frame d'avant dans `trail_a`/`trail_b`) dans une autre
/// boîte `dst`. Le warp ne dépend pas de la boîte de dessin, qui ne fait que borner les pixels
/// rastérisés : il suffit de reporter les coins dans son repère.
pub(super) fn reframe_warped(cb: &mut LayerCB, dst: [f32; 4], render_px: [f32; 2]) {
    let shift = [(dst[0] - cb.dst[0]) * render_px[0], (dst[1] - cb.dst[1]) * render_px[1]];
    let reframe = |c: &mut [f32; 4]| {
        *c = [c[0] - shift[0], c[1] - shift[1], c[2] - shift[0], c[3] - shift[1]];
    };
    reframe(&mut cb.fx);
    reframe(&mut cb.src_prev);
    // La traînée, seulement s'il y en a une : sans elle, ses champs restent nuls.
    if cb.trail_mb[0] > 0.0 {
        reframe(&mut cb.trail_a);
        reframe(&mut cb.trail_b);
    }
    cb.dst = dst;
    cb.quad_px = [dst[2] * render_px[0], dst[3] * render_px[1]];
}

/// Rect de destination d'une annotation dans un rect d'ancrage, en fractions de la sortie.
///
/// Pour le texte, les flèches, les images et les sous-titres, `anchor` est TOUJOURS `s_ann`,
/// le rect écran sans le zoom — jamais `s_dst`. (Le flou passe par
/// `FrameGeometry::privacy_mask`, qui fait l'inverse exprès.) Les deux
/// coïncident sans zoom, ce qui rend l'erreur invisible sur la moitié des scènes ; sous
/// zoom, `s_dst` grandit et emmène annotations et sous-titres avec lui, alors que le
/// contrat de `SceneAnnotation` les veut « deliberately NOT affected by the zoom crop ».
///
/// Version libre plutôt que méthode : Windows déstructure `FrameGeometry` dès l'entrée de
/// `compose_frame`, donc il n'a plus de `&self` à offrir quand il dessine les annotations.
/// Les trois backends partagent malgré tout CETTE arithmétique-ci — le bug est reparu sur
/// Linux après avoir été corrigé sur Windows et macOS (issue #179) parce que chacun en
/// gardait sa copie.
///
/// Attention : le choix du rect passé en `anchor` reste, lui, au call site des backends
/// Metal et D3D (leur `draw_annotations` prend le rect en paramètre). Seul Linux part
/// directement de `FrameGeometry`. Passer `s_dst` ici reste donc possible sur deux
/// backends sur trois — d'où le nom du paramètre côté appelants, et les tests.
pub fn annotation_dst_in(anchor: [f32; 4], x: f32, y: f32, w: f32, h: f32) -> [f32; 4] {
    [anchor[0] + x * anchor[2], anchor[1] + y * anchor[3], w * anchor[2], h * anchor[3]]
}

impl FrameGeometry {
    /// The texture rect to sample for a display-space screen rect. Upright: unchanged.
    /// Turned: mirrored inside the valid area, which reverses both bounds — the shaders
    /// interpolate linearly from `src.xy` to `src.zw`, so that IS the half turn. `cut` and
    /// everything planned from it stay in display space.
    pub fn screen_src(&self, uv: [f32; 4]) -> [f32; 4] {
        if !self.screen_turn {
            return uv;
        }
        let [um, vm] = self.screen_uv_max;
        [um - uv[0], vm - uv[1], um - uv[2], vm - uv[3]]
    }

    /// Le quad de l'écran incliné pour une boîte de `s_px` px, `None` quand l'écran est droit.
    /// LE point de passage de l'écran, de son ombre, du curseur et du masque de flou : tous
    /// doivent porter la même séparation base / dynamique, sinon ils se décollent.
    ///
    /// Sous la caméra réelle, c'est l'écran vu par elle (`camera::View::quad`), même boîte.
    pub fn screen_tilt(&self, s_px: [f32; 2]) -> Option<crate::regions::TiltedQuad> {
        if let Some(pose) = self.camera {
            return Some(crate::camera::View::new(s_px, pose).quad(s_px));
        }
        self.tilted().then(|| {
            let mut quad = crate::regions::rotated_quad_corners_px(
                s_px[0],
                s_px[1],
                self.zoom_rotation,
                self.zoom_rotation_dyn,
            );
            // Un angle fixe se dessine au warp BILINÉAIRE de ses coins : le rendu des angles fixes
            // de la v1.13.0, à l'octet. Sous un cadre d'APPAREIL seulement, l'écran passe au warp
            // PROJECTIF : le mode 17 lance ses rayons dans la perspective exacte, et le warp
            // bilinéaire s'en écarte de ~8 % de la largeur au milieu des bords (mesuré par
            // `the_device_screen_face_lands_on_the_footage_plane`), soit une lunette à cent pixels
            // du bord de l'image. Les quatre coins sont les mêmes des deux côtés, donc
            // l'homographie qu'ils définissent EST cette projection exacte. Pas sous le masque d'un
            // bloc : l'appareil y reste au repos, le métrage penche seul dans son ouverture, au
            // warp de l'écran sans cadre.
            if self.window_frame.as_ref().is_some_and(|f| f.kind.is_device())
                && self.screen_mask.is_none()
            {
                quad.projective = true;
            }
            quad
        })
    }

    /// Le plan incliné une frame d'écran plus tôt, avec le réglage du flou : d'où part la
    /// traînée de l'écran cadré (`screen_trail_cb`), ou celle du seul métrage sous un masque de
    /// bloc (`tilt_pixel_trail`). `None` quand l'écran est droit ou le flou coupé.
    ///
    /// La frame d'avant est celle du mode 0 : la boîte au zoom d'avant (`s_dst_prev`), et ici la
    /// rotation de base d'avant (un angle fixe entre avec le zoom) ou la caméra réelle d'avant
    /// (`camera_prev`). Parallaxe et impact restent ceux de la frame, comme le focus du mode 0 : le
    /// flou suit le zoom et la caméra, borné à une frame.
    pub fn tilt_trail(&self, render_px: [f32; 2]) -> Option<TiltTrail> {
        if !self.tilted() || self.mb_taps < 2.0 || self.mb_amount <= 0.001 {
            return None;
        }
        let d = self.s_dst_prev;
        let px = [d[2] * render_px[0], d[3] * render_px[1]];
        let quad = match self.camera_prev {
            Some(pose) => crate::camera::View::new(px, pose).quad(px),
            None => crate::regions::rotated_quad_corners_px(
                px[0],
                px[1],
                self.zoom_rotation_prev,
                self.zoom_rotation_dyn,
            ),
        };
        // Les coins d'avant, reportés au centre de la boîte COURANTE (le repère des siens).
        let now = self.screen_center_px(render_px);
        let shift = [
            (d[0] + d[2] * 0.5) * render_px[0] - now[0],
            (d[1] + d[3] * 0.5) * render_px[1] - now[1],
        ];
        Some(TiltTrail {
            corners: quad.corners.map(|(x, y)| (x + shift[0], y + shift[1])),
            mb: [self.mb_taps, self.mb_amount],
        })
    }

    /// L'écran passe-t-il par le plan projeté (modes 8, 12, 13, 14) plutôt que par le rect droit ?
    pub fn tilted(&self) -> bool {
        self.camera.is_some() || !crate::regions::is_identity_rotation(self.zoom_rotation)
    }

    /// La profondeur de champ tourne-t-elle sur CETTE frame ? Réglage allumé, écran réellement
    /// incliné (à plat le mode 8 n'est pas dessiné), et backend qui en a les moyens (cf.
    /// `DOF_ON_CPU_BACKEND`). Une seule réponse pour les trois backends : elle décide à la fois
    /// du remplissage de la pyramide et du `k` du mode 8, qui ne doivent jamais diverger.
    pub fn depth_of_field_on(&self, cpu_backend: bool) -> bool {
        self.depth_of_field && self.tilted() && (DOF_ON_CPU_BACKEND || !cpu_backend)
    }

    /// `annotation_dst_in` appliqué à `s_ann`, pour les backends qui tiennent la géométrie
    /// entière — c'est-à-dire ceux qui n'ont aucune raison de choisir un rect.
    pub fn annotation_dst(&self, x: f32, y: f32, w: f32, h: f32) -> [f32; 4] {
        annotation_dst_in(self.s_ann, x, y, w, h)
    }

    /// Hauteur en px du rect d'ancrage des annotations, pour `rh` px de sortie.
    ///
    /// `font_size_rel` est une fraction de cette hauteur (cf. `annotationScale.ts`) :
    /// la prendre sur `s_dst` ferait grossir le texte avec le zoom, exactement comme
    /// `annotation_dst` le déplacerait.
    pub fn annotation_anchor_h_px(&self, rh: f32) -> f32 {
        self.s_ann[3] * rh
    }

    /// 1 quand l'écran garde ses coins HAUTS carrés : sous le chrome de FENÊTRE, et là seulement.
    /// Le mode 0 le lit dans `mb.w`, le mode 8 dans `dst_prev.z` — deux emplacements que ces
    /// modes laissaient à zéro, d'où un rendu inchangé sans fenêtre.
    ///
    /// Sous une barre de titre, l'arrondi du haut se fait UNE fois, par le cadre : l'écran est à
    /// ras de la barre, sans encoche. L'arrondir lui aussi ouvrait une encoche couleur de barre
    /// dans chaque coin haut (constaté en produit). Le téléphone, lui, n'a pas de barre : son
    /// écran est arrondi aux quatre coins, concentrique au corps (« Le rayon des coins »).
    pub fn screen_square_top(&self) -> f32 {
        match self.window_frame.as_ref().map(|f| f.kind) {
            Some(crate::scene::SceneFrame::Window) => 1.0,
            _ => 0.0,
        }
    }

    /// L'écran cadré se déplace-t-il EN BLOC sous le flou de mouvement sur cette frame ?
    ///
    /// La coupe est la même aux deux frames : tout le mouvement de l'écran vient de sa boîte,
    /// `s_dst_prev` → `s_dst`, et incliné, du plan qui la montre (`tilt_trail`). L'ombre, le cadre
    /// et l'appareil sont taillés dans cette boîte et posés sur ce plan. C'est donc un objet
    /// rigide, et on le floute comme tel (mode 18, `screen_trail_cb`) : flouter le seul métrage
    /// laissait un contenu qui file dans un cadre aux bords nets, et sous une caméra 3D, c'était
    /// le cas de tout zoom.
    ///
    /// Incliné, le plan a bougé quand ses coins ont bougé : sans mouvement, ceux de `tilt_trail`
    /// sont les siens au bit près, et le rendu reste celui d'avant, à l'octet.
    ///
    /// Pas sous un masque de bloc ni sous le remplissage incliné : la case ou la carte ne bouge
    /// pas, seul le métrage bouge dedans, et le flou par pixel (modes 0 et 8) reste le bon.
    pub fn screen_trail(&self, render_px: [f32; 2]) -> bool {
        if self.mb_taps < 2.0 || self.mb_amount <= 0.001 || self.screen_mask.is_some() || self.fill_tilt
        {
            return false;
        }
        match self.screen_tilt_in(render_px) {
            None => self.s_dst != self.s_dst_prev,
            Some(quad) => self.tilt_trail(render_px).is_some_and(|t| t.corners != quad.corners),
        }
    }

    /// Taps du flou PAR PIXEL du mode 0 de l'écran : un seul quand `screen_trail` floute déjà
    /// l'objet entier, sinon le métrage serait flouté deux fois.
    pub fn screen_pixel_taps(&self, render_px: [f32; 2]) -> f32 {
        if self.screen_trail(render_px) { 1.0 } else { self.mb_taps }
    }

    /// La traînée PAR PIXEL du mode 8 : `tilt_trail`, sauf quand `screen_trail` floute déjà
    /// l'objet entier. Le masque de confidentialité, lui, lit toujours `tilt_trail` : les deux
    /// flous étalent le secret sur le même chemin.
    pub fn tilt_pixel_trail(&self, render_px: [f32; 2]) -> Option<TiltTrail> {
        self.tilt_trail(render_px).filter(|_| !self.screen_trail(render_px))
    }

    /// Le calque du mode 18 : le rendu isolé de l'écran cadré (t2), recomposé le long de sa
    /// trajectoire. `src` = la coupe (le métrage relu directement là où le rendu isolé s'arrête
    /// au bord de la sortie), `quad_px` et `radius_px` = l'écran et ses coins : ce repli ne lit le
    /// métrage que dans l'ouverture arrondie, jamais sous la lunette d'un appareil.
    ///
    /// À plat, la trajectoire est celle de la boîte : `fx` = la courante, `dst_prev` = la
    /// précédente. Incliné (`mb.z` = 1), celle du plan : ses coins TL, TR, BR, BL courants dans
    /// `fx`/`src_prev` et ceux de `tilt_trail` dans `trail_a`/`trail_b`, en fractions de la
    /// sortie comme la boîte ; `quad_px` et `radius_px` sont alors pris dans le plan, comme au
    /// mode 8. `mb.w` = le warp du plan (`TiltedQuad::warp_flag`, bilinéaire sous un angle fixe,
    /// projectif sous la caméra réelle ou un appareil) : le shader passe par lui dans les deux
    /// sens, comme le mode 8 qui a dessiné le métrage.
    ///
    /// Le métrage relu hors de la sortie l'est comme le mode 8 l'a dessiné : incliné, `trail_mb`
    /// porte SA profondeur de champ (son `mb` ; `dof` = `depth_of_field_on`, vrai quand la
    /// pyramide est liée) et `color.xy` sa lampe. Nuls à plat : le repli relit le métrage net.
    pub fn screen_trail_cb(&self, render_px: [f32; 2], dof: bool) -> LayerCB {
        let s_px = [self.s_dst[2] * render_px[0], self.s_dst[3] * render_px[1]];
        let flat = LayerCB {
            dst: [0.0, 0.0, 1.0, 1.0],
            // Reread from the screen texture: a turned clip samples it with reversed bounds.
            src: self.screen_src(self.cut),
            quad_px: s_px,
            radius_px: self.s_radius,
            mode: 18.0,
            fx: self.s_dst,
            dst_prev: self.s_dst_prev,
            mb: [self.mb_taps, self.mb_amount, 0.0, 0.0],
            ..Default::default()
        };
        let (Some(quad), Some(trail)) = (self.screen_tilt_in(render_px), self.tilt_trail(render_px))
        else {
            return flat;
        };
        let c = self.screen_center_px(render_px);
        let out = |(x, y): (f32, f32)| [(c[0] + x) / render_px[0], (c[1] + y) / render_px[1]];
        let [tl, tr, br, bl] = quad.corners.map(out);
        let [ptl, ptr, pbr, pbl] = trail.corners.map(out);
        // Le calque que le mode 8 dessine pour ce plan : sa profondeur de champ et sa lampe ne
        // dépendent ni du rayon, ni du chrome, ni d'un masque.
        let plane = tilted_screen_cb(&quad, s_px, c, self.cut, self.focus_plane, 0.0, 0.0, dof, render_px, None, None);
        LayerCB {
            quad_px: s_px.map(|v| v * quad.scale),
            radius_px: self.s_radius * quad.scale,
            color: [plane.color[0], plane.color[1], 0.0, 0.0],
            fx: [tl[0], tl[1], tr[0], tr[1]],
            src_prev: [br[0], br[1], bl[0], bl[1]],
            trail_a: [ptl[0], ptl[1], ptr[0], ptr[1]],
            trail_b: [pbr[0], pbr[1], pbl[0], pbl[1]],
            mb: [self.mb_taps, self.mb_amount, 1.0, quad.warp_flag()],
            trail_mb: plane.mb,
            ..flat
        }
    }

    /// Sous le chrome de fenêtre, de combien son contour INTÉRIEUR remonte au-dessus du bord haut
    /// de l'écran, en px de l'écran droit : la barre de titre moins le filet. 0 ailleurs.
    ///
    /// C'est ce qui garde l'arrondi « une seule fois, par le cadre » vrai à TOUT rayon. Tant que
    /// le rayon tient dans la barre, l'arc du cadre reste au-dessus de l'écran et ses coins hauts
    /// carrés sont entièrement dedans. Au-delà, l'arc descend sous la barre : un écran carré en
    /// sortirait. Le shader rogne alors ses coins hauts par ce même arc, pris au contour
    /// intérieur du filet (`sd_screen_under_bar`) — l'écran suit le cadre, il ne s'arrondit pas
    /// de son côté. Le mode 0 le lit dans `mb.z`, le mode 8 dans `color.z` (px du plan).
    ///
    /// Sous le masque d'un bloc, la fenêtre reste au repos autour du slot : la remontée est la
    /// sienne, et le métrage droit, rogné au slot, épouse son contour. Incliné, il penche DANS la
    /// fenêtre, arrondi de partout comme sans cadre : 0.
    pub fn screen_top_lift_px(&self, render_px: [f32; 2]) -> f32 {
        match self.window_frame.as_ref() {
            Some(_) if self.screen_mask.is_some() && self.tilted() => 0.0,
            Some(f) if f.kind == crate::scene::SceneFrame::Window => {
                let b = self.frame_box();
                let (s_w, s_h) = (b[2] * render_px[0], b[3] * render_px[1]);
                (f.margins[1] * s_h - f.margins[0] * s_w).max(0.0)
            }
            _ => 0.0,
        }
    }

    /// La boîte autour de laquelle le cadre se construit. Sous le masque d'un bloc, le cadre EST
    /// le conteneur (`ScreenMask`) : le slot au repos, ni zoomé ni incliné. Ailleurs, la boîte
    /// écran : le cadre zoome avec elle (#179).
    pub(super) fn frame_box(&self) -> [f32; 4] {
        self.screen_mask.map_or(self.s_dst, |m| m.rect)
    }

    /// Le plan du cadre : celui de l'écran, sauf sous le masque d'un bloc, où le cadre reste à
    /// plat pendant que le métrage penche dedans.
    pub(super) fn frame_tilt(&self, render_px: [f32; 2]) -> Option<crate::regions::TiltedQuad> {
        if self.screen_mask.is_some() {
            return None;
        }
        self.screen_tilt_in(render_px)
    }

    /// Le rayon des coins du métrage autour duquel le cadre s'arrondit : celui du slot au repos
    /// sous le masque d'un bloc, celui de la boîte écran ailleurs.
    pub(super) fn frame_screen_radius(&self) -> f32 {
        self.screen_mask.map_or(self.s_radius, |m| m.radius_px)
    }

    pub(super) fn frame_center_px(&self, render_px: [f32; 2]) -> [f32; 2] {
        let b = self.frame_box();
        [(b[0] + b[2] * 0.5) * render_px[0], (b[1] + b[3] * 0.5) * render_px[1]]
    }

    /// Le plan incliné de l'écran, `None` quand il est droit. Même appel que les backends : un
    /// calcul déterministe, donc le même quadrilatère au bit près.
    pub(super) fn screen_tilt_in(&self, render_px: [f32; 2]) -> Option<crate::regions::TiltedQuad> {
        self.screen_tilt([self.s_dst[2] * render_px[0], self.s_dst[3] * render_px[1]])
    }

    pub(super) fn screen_center_px(&self, render_px: [f32; 2]) -> [f32; 2] {
        [
            (self.s_dst[0] + self.s_dst[2] * 0.5) * render_px[0],
            (self.s_dst[1] + self.s_dst[3] * 0.5) * render_px[1],
        ]
    }

    /// Les coins TL, TR, BR, BL du cadre, en px relatifs au centre de l'écran, plus l'échelle du
    /// plan (1 à plat). Incliné, c'est le MÊME `TiltedQuad` que l'écran, prolongé au-delà de
    /// 0..1 : un warp bilinéaire est entièrement fixé par ses quatre coins, donc le prolonger
    /// donne exactement le plan que le mode 8 dessine, et le cadre penche avec l'écran sans
    /// aucune trigonométrie de plus. Sous la caméra réelle, le prolongement est celui de
    /// l'homographie, et le drapeau rendu (`TiltedQuad::warp_flag`) le dit au mode 14. Sous le
    /// masque d'un bloc, le cadre est droit autour du slot (`frame_box`), coins relatifs au centre
    /// de celui-ci.
    pub(super) fn window_frame_corners(
        &self,
        margins: [f32; 4],
        render_px: [f32; 2],
    ) -> ([(f32, f32); 4], f32, f32) {
        let [ml, mt, mr, mb] = margins;
        let quad = self.frame_tilt(render_px).unwrap_or_else(|| {
            let b = self.frame_box();
            let (hw, hh) = (b[2] * render_px[0] * 0.5, b[3] * render_px[1] * 0.5);
            crate::regions::TiltedQuad {
                corners: [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)],
                scale: 1.0,
                depth_k: (0.0, 0.0),
                rot: [0.0; 3],
                perspective: 0.0,
                offset: [0.0; 2],
                projective: false,
                lamp: false,
            }
        });
        let corners = [
            quad.point_px(-ml, -mt),
            quad.point_px(1.0 + mr, -mt),
            quad.point_px(1.0 + mr, 1.0 + mb),
            quad.point_px(-ml, 1.0 + mb),
        ];
        (corners, quad.scale, quad.warp_flag())
    }

    /// Ce qui porte l'ombre portée : le chrome de fenêtre quand il y en a un — sinon l'ombre
    /// tomberait sous l'écran seul et la barre de titre flotterait au-dessus d'elle —, l'écran
    /// sinon, avec exactement l'arithmétique que les backends faisaient avant le cadre. Un
    /// APPAREIL ne passe pas par ici : son ombre suit la silhouette du modèle (`device_shadow_cb`),
    /// qu'un quad plat ne sait pas porter.
    pub fn shadow_caster(&self, render_px: [f32; 2]) -> ShadowCaster {
        // Le cadre porte l'ombre, là où il est : au repos autour du slot sous le masque d'un bloc.
        if let Some(frame) = &self.window_frame {
            return match self.frame_tilt(render_px) {
                None => {
                    let [ml, mt, mr, mb] = frame.margins;
                    let d = self.frame_box();
                    let dst = [
                        d[0] - ml * d[2],
                        d[1] - mt * d[3],
                        d[2] * (1.0 + ml + mr),
                        d[3] * (1.0 + mt + mb),
                    ];
                    ShadowCaster::Upright {
                        dst,
                        size_px: [dst[2] * render_px[0], dst[3] * render_px[1]],
                        radius: frame.radius[0],
                    }
                }
                Some(_) => {
                    let (corners, scale, _) = self.window_frame_corners(frame.margins, render_px);
                    ShadowCaster::Tilted {
                        corners,
                        center_px: self.frame_center_px(render_px),
                        radius: frame.radius[0] * scale,
                        mask: None,
                    }
                }
            };
        }
        // Sous le masque d'un layout en bloc, l'ombre est celle de ce qu'on voit. Droite, la boîte
        // zoomée couvre tout le slot : c'est le slot, qui ne zoome pas. Inclinée, le plan rogné
        // par le slot (`mask` du quad).
        match (self.screen_mask, self.screen_tilt_in(render_px)) {
            (Some(mask), None) => ShadowCaster::Upright {
                dst: mask.rect,
                size_px: [mask.rect[2] * render_px[0], mask.rect[3] * render_px[1]],
                radius: mask.radius_px,
            },
            (None, None) => ShadowCaster::Upright {
                dst: self.s_dst,
                size_px: [self.s_dst[2] * render_px[0], self.s_dst[3] * render_px[1]],
                radius: self.s_radius,
            },
            (mask, Some(quad)) => ShadowCaster::Tilted {
                corners: quad.corners,
                center_px: self.screen_center_px(render_px),
                radius: self.s_radius * quad.scale,
                mask,
            },
        }
    }

    /// L'écran droit (mode 0) sous le masque d'un layout en bloc : `dst` rogné au slot, `src`
    /// d'autant (même mapping image→écran), et les coins du slot. Sans masque, les valeurs du
    /// backend repartent telles quelles, à l'octet. Le flou de mouvement n'a rien à suivre : il
    /// lit la frame précédente par `dst_prev`/`src_prev`, que le masque ne touche pas.
    pub fn mask_flat_screen(
        &self,
        dst: [f32; 4],
        src: [f32; 4],
        quad_px: [f32; 2],
        radius_px: f32,
        render_px: [f32; 2],
    ) -> ([f32; 4], [f32; 4], [f32; 2], f32) {
        let Some(mask) = self.screen_mask else { return (dst, src, quad_px, radius_px) };
        let clipped = intersect_rect(dst, mask.rect);
        let u = |x: f32| src[0] + (x - dst[0]) / dst[2] * (src[2] - src[0]);
        let v = |y: f32| src[1] + (y - dst[1]) / dst[3] * (src[3] - src[1]);
        let [x0, y0, w, h] = clipped;
        (
            clipped,
            [u(x0), v(y0), u(x0 + w), v(y0 + h)],
            [w * render_px[0], h * render_px[1]],
            mask.radius_px,
        )
    }

    /// Décalage de l'ombre portée de l'écran, en px de sortie : vers le bas sous un écran droit
    /// ou un angle fixe (inchangé) ; sous la caméra réelle, le long de la lumière qui éclaire aussi
    /// la flèche modélisée (`MODEL_LIGHT`), pour que les deux ombres tombent du même côté. La
    /// direction glisse avec le poids de la caméra : aucun saut à l'entrée du zoom. Sous le masque
    /// d'un layout en bloc, l'ombre est celle du slot, que la caméra ne fait pas tourner.
    pub fn screen_shadow_offset(&self) -> [f32; 2] {
        let off = SCREEN_SHADOW_OFFSET_FRAC * self.screen_unit_px;
        if self.screen_mask.is_some() {
            return [0.0, off];
        }
        let Some(pose) = self.camera else { return [0.0, off] };
        let (lx, ly) = (-MODEL_LIGHT[0], -MODEL_LIGHT[1]);
        let n = lx.hypot(ly);
        let w = pose.weight.clamp(0.0, 1.0);
        let dir = [lx / n * w, ly / n * w + (1.0 - w)];
        let len = dir[0].hypot(dir[1]).max(1e-6);
        [off * dir[0] / len, off * dir[1] / len]
    }

    /// Le calque du cadre qui passe SOUS l'écran, à dessiner après l'ombre et AVANT lui : le
    /// chrome de fenêtre (mode 14). `None` sans cadre.
    ///
    /// Une seule forme pour le cas droit et le cas incliné : le mode 14 fait toujours le warp
    /// inverse du mode 8, et sur un rect ce warp est l'identité exacte (le terme quadratique est
    /// nul). Le calque se construit donc ici, une fois, pour les trois backends.
    ///
    /// Sous le masque d'un bloc, un APPAREIL y pose le verre de son écran (mode 1, le slot et ses
    /// coins) : là où le métrage incliné ne couvre plus l'ouverture, on voit l'écran éteint, pas
    /// un trou vers le fond d'écran. Ailleurs, l'appareil n'a rien sous l'écran.
    pub fn window_frame_cb(&self, render_px: [f32; 2]) -> Option<LayerCB> {
        let frame = self.window_frame.as_ref()?;
        let [rw, rh] = render_px;
        if frame.kind.is_device() {
            let mask = self.screen_mask?;
            return Some(LayerCB {
                dst: mask.rect,
                quad_px: [mask.rect[2] * rw, mask.rect[3] * rh],
                radius_px: mask.radius_px,
                mode: 1.0,
                color: device_glass_rgba(frame.dark),
                ..Default::default()
            });
        }
        let (corners, scale, warp) = self.window_frame_corners(frame.margins, render_px);
        let center = self.frame_center_px(render_px);
        let (min_x, max_x) =
            corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(x, _)| (mn.min(x), mx.max(x)));
        let (min_y, max_y) =
            corners.iter().fold((f32::MAX, f32::MIN), |(mn, mx), &(_, y)| (mn.min(y), mx.max(y)));
        let bbox = [(max_x - min_x).max(1.0), (max_y - min_y).max(1.0)];
        let local = |(x, y): (f32, f32)| [x - min_x, y - min_y];
        let [tl, tr, br, bl] = corners.map(local);
        let [ml, mt, mr, mb] = frame.margins;
        let b = self.frame_box();
        let (s_w, s_h) = (b[2] * rw, b[3] * rh);
        // Dimensions dans le repère du plan, avant projection, comme `plane_px` au mode 8.
        let plane_px = [s_w * (1.0 + ml + mr) * scale, s_h * (1.0 + mt + mb) * scale];
        let (bar_px, line_px) = (mt * s_h * scale, ml * s_w * scale);
        let (fill, line) = if frame.dark {
            ([0.165, 0.165, 0.180, 1.0], [1.0, 1.0, 1.0, 0.14])
        } else {
            ([0.925, 0.925, 0.935, 1.0], [0.0, 0.0, 0.0, 0.16])
        };
        Some(LayerCB {
            dst: [(center[0] + min_x) / rw, (center[1] + min_y) / rh, bbox[0] / rw, bbox[1] / rh],
            // `src.x` : 1 = warp projectif (caméra réelle). Le mode 14 ne lit pas d'UV.
            src: [warp, 0.0, 0.0, 0.0],
            quad_px: bbox,
            radius_px: frame.radius[0] * scale,
            mode: 14.0,
            color: fill,
            fx: [tl[0], tl[1], tr[0], tr[1]],
            src_prev: [br[0], br[1], bl[0], bl[1]],
            dst_prev: [plane_px[0], plane_px[1], bar_px, line_px],
            mb: line,
            ..Default::default()
        })
    }

    /// La caméra qui voit le plan de l'écran, reconstruite pour les calques lancés de rayons
    /// (mode 17). Sous un angle fixe ou la caméra réelle c'est celle du plan ; à plat, l'identité
    /// avec la MÊME distance de fuite que les présets. Le relief du modèle, lui, est vu d'un œil
    /// reculé sur la même droite (`DEV_EYE_MIN`, `DeviceView::project`). Sous le masque d'un bloc,
    /// l'appareil au repos autour du slot (`frame_box`).
    pub(super) fn device_view(&self, render_px: [f32; 2]) -> Option<DeviceView> {
        let [rw, rh] = render_px;
        let b = self.frame_box();
        let (s_w, s_h) = (b[2] * rw, b[3] * rh);
        if !(s_w > 1.0) || !(s_h > 1.0) {
            return None;
        }
        let quad = self.frame_tilt(render_px);
        let perspective = quad
            .as_ref()
            .map(|q| q.perspective)
            .filter(|p| *p > 1.0)
            .unwrap_or_else(|| s_w.min(s_h) * crate::regions::PERSPECTIVE_FACTOR);
        let scale = quad.as_ref().map(|q| q.scale).unwrap_or(1.0);
        let u = self.frame_unit_px(render_px);
        let unit = u * scale;
        if !(unit > 1.0) {
            return None;
        }
        Some(DeviceView {
            rot: quad.as_ref().map(|q| q.rot).unwrap_or([0.0; 3]),
            perspective,
            offset: quad.as_ref().map(|q| q.offset).unwrap_or([0.0; 2]),
            unit,
            center: self.frame_center_px(render_px),
            half: [0.5 * s_w / u, 0.5 * s_h / u],
        })
    }

    /// L'unité du cadre (`frame_unit_px`) de la boîte autour de laquelle il se construit — la boîte
    /// écran, zoom compris, ou le slot au repos sous le masque d'un bloc —, en px de la boîte
    /// droite : ce que mesurent les marges, les rayons et le modèle d'un appareil.
    pub fn frame_unit_px(&self, render_px: [f32; 2]) -> f32 {
        let b = self.frame_box();
        frame_unit_px([b[2] * render_px[0], b[3] * render_px[1]], render_px)
    }

    /// Le calque de l'appareil modelé (mode 17), à dessiner APRÈS l'écran. `None` sans cadre ou
    /// sous le chrome plat (mode 14).
    ///
    /// Après et non avant : le socle d'un portable passe DEVANT le plan du métrage, et la lunette
    /// mord dessus. Le shader s'arrête là où le métrage l'occulte (le plan z = 0 restreint à
    /// l'ouverture), donc tout ce qui est derrière lui reste caché.
    ///
    /// **Emplacements du cbuffer du mode 17** — les trois shaders en sont le miroir, et c'est
    /// cette liste qui fait foi. Toutes les longueurs du modèle sont en UNITÉS DU MODÈLE, c'est-
    /// à-dire en unités du cadre (`frame_unit_px`, cf. `DeviceView`).
    ///
    /// | champ | contenu |
    /// |---|---|
    /// | `dst` / `quad_px` | boîte de dessin : l'empreinte projetée du modèle, bords entiers |
    /// | `src.xy` | coin haut-gauche de cette boîte, en px relatifs à la projection du CENTRE du plan |
    /// | `src.z` | distance de fuite `P` (px) |
    /// | `src.w` | l'unité du modèle en px (unité du cadre × échelle de containment) |
    /// | `radius_px` | rayon extérieur du corps, coins HAUTS (unités) |
    /// | `color.r` | l'appareil : 1 portable, 2 téléphone, 3 moniteur (`device_kind_id`) |
    /// | `color.g` | 1 = thème sombre (graphite), 0 = clair (argent) |
    /// | `color.b` | rayon extérieur du corps, coins BAS (unités) |
    /// | `color.a` | opacité du calque |
    /// | `fx.xyz` | rotation dessinée du plan (X, Y, Z), en RADIANS |
    /// | `fx.w` | épaisseur du corps (unités) : il occupe z de −`fx.w` à 0 |
    /// | `src_prev` | marges du corps autour de l'écran : gauche, haut, droite, bas (unités) |
    /// | `mb.xy` | demi-taille de l'écran (unités) : `[s_w, s_h] / 2u` |
    /// | `mb.zw` | translation du plan dans le repère caméra (px, nulle sous un angle fixe) |
    /// | `dst_prev.x` | angle du socle du portable depuis le plan, radians (`device_deck_angle`) |
    /// | `dst_prev.y` | rayon des coins de l'OUVERTURE (unités) : celui du métrage, `s_radius`, pour tous |
    /// | `dst_prev.z` | recouvrement de la lunette sur le métrage (unités) : `DEV_OVERLAP_PX` pixels |
    /// | `dst_prev.w` | 0 ici ; la pénombre en px pour le calque d'OMBRE (`device_shadow_cb`) |
    ///
    /// Le plan proche (`device_near_plane`) n'a pas d'emplacement : les shaders le tirent de
    /// `src.z / src.w` et de `mb.xy`.
    pub fn device_frame_cb(&self, render_px: [f32; 2]) -> Option<LayerCB> {
        let frame = self.window_frame.as_ref().filter(|f| f.kind.is_device())?;
        let [rw, rh] = render_px;
        let view = self.device_view(render_px)?;
        let (body_c, body_h) = view.body_rect(frame.margins);
        let thick = device_thickness(frame.kind);
        let [bl, bt, br_, bb] = view.body_margins(frame.margins);
        // Le socle est vu par la tranche depuis la caméra droite (`device_deck_angle`) ; le
        // shader lit l'angle dans `dst_prev.x`, jamais une constante.
        let deck_angle = device_deck_angle(view.half, bb, thick);
        let u = self.frame_unit_px(render_px);
        // UNE forme de coin pour le métrage et l'ouverture : le rayon du métrage, en unités (celui
        // du slot au repos sous le masque d'un bloc, qui rogne le métrage à cette ouverture).
        let aperture_radius = self.frame_screen_radius() / u;
        // Le recouvrement se compte en PIXELS : exprimé en unités, il fondait à 1,2 px sur un petit
        // écran, sous la somme des deux antialiasings (celui du métrage, celui de la lunette).
        let overlap = DEV_OVERLAP_PX / view.unit.max(1.0);
        // Le corps est concentrique au bord VISIBLE de la lunette : l'ouverture, le contour du
        // métrage rentré du recouvrement (rayon `r − recouvrement`, les mêmes centres), sous une
        // bordure d'autant plus large. Tant que le métrage s'arrondit plus que le recouvrement,
        // c'est `frame.radius` (`r + b`) ; en deçà, l'ouverture a un coin vif rentré d'un pixel et
        // quart, et le corps s'arrondit autour de CE coin — sans quoi la lunette y gagnait un
        // demi-pixel sur la diagonale.
        let inner = (aperture_radius - overlap).max(0.0);
        // Portable et moniteur : coque à rayons fixes, l'ouverture seule suit le slider.
        let [top, bottom] = device_shell_radius(frame.kind)
            .unwrap_or_else(|| [bt, bb].map(|b| concentric_radius(inner, bl + overlap, b + overlap)));
        let [x0, y0, x1, y1] = view.footprint(frame.kind, body_c, body_h, thick, deck_angle)?;
        // Bords entiers : `local` vaut alors k + 0,5 au centre des pixels, comme le rastériseur.
        let (x0, y0, x1, y1) = (x0.floor(), y0.floor(), x1.ceil(), y1.ceil());
        let (bw, bh) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
        let r = view.rot.map(f32::to_radians);
        Some(LayerCB {
            dst: [x0 / rw, y0 / rh, bw / rw, bh / rh],
            src: [x0 - view.center[0], y0 - view.center[1], view.perspective, view.unit],
            quad_px: [bw, bh],
            radius_px: top,
            mode: 17.0,
            color: [device_kind_id(frame.kind), frame.dark as u8 as f32, bottom, 1.0],
            fx: [r[0], r[1], r[2], thick],
            src_prev: [bl, bt, br_, bb],
            mb: [view.half[0], view.half[1], view.offset[0], view.offset[1]],
            dst_prev: [deck_angle, aperture_radius, overlap, 0.0],
            ..Default::default()
        })
    }

    /// L'ombre portée d'un APPAREIL : le calque du mode 17 en mode ombre (`dst_prev.w` = pénombre
    /// `spread`, px), à dessiner à la place de `shadow_caster`, avant l'écran. `None` sans
    /// appareil : la fenêtre garde son ombre de quad, exacte pour un rect arrondi plat.
    ///
    /// Un quad plat étiré dans le plan de l'écran ne peut pas porter l'ombre d'un objet qui en
    /// sort : sous le portable, il se lisait comme une dalle grise bien plus longue que le socle.
    /// Le shader marche donc le modèle lui-même, et l'ombre a exactement sa silhouette projetée,
    /// socle, col et pied compris, avec la pénombre, le décalage et l'opacité de celle de l'écran.
    ///
    /// Le décalage passe par `src.xy` et non par un emplacement à lui : le pixel `X` de l'ombre
    /// lance le rayon du pixel `X − offset`. La boîte, elle, est celle de l'appareil élargie de la
    /// pénombre et décalée de `offset` — rien ne peut en sortir.
    pub fn device_shadow_cb(
        &self,
        render_px: [f32; 2],
        spread: f32,
        offset: [f32; 2],
        opacity: f32,
    ) -> Option<LayerCB> {
        let mut cb = self.device_frame_cb(render_px)?;
        let [rw, rh] = render_px;
        let spread = spread.max(0.5);
        let (dx, dy) = (cb.dst[0] * rw, cb.dst[1] * rh);
        let x0 = (dx - spread + offset[0]).floor();
        let y0 = (dy - spread + offset[1]).floor();
        let x1 = (dx + cb.quad_px[0] + spread + offset[0]).ceil();
        let y1 = (dy + cb.quad_px[1] + spread + offset[1]).ceil();
        let (bw, bh) = (x1 - x0, y1 - y0);
        cb.dst = [x0 / rw, y0 / rh, bw / rw, bh / rh];
        cb.quad_px = [bw, bh];
        cb.src[0] += x0 - offset[0] - dx;
        cb.src[1] += y0 - offset[1] - dy;
        cb.color[3] = opacity;
        cb.dst_prev[3] = spread;
        Some(cb)
    }

    /// Où dessiner le masque d'une annotation « flou » pour qu'il couvre le CONTENU qu'il
    /// cachait au repos, et à quelle force. `None` si le rect est dégénéré.
    ///
    /// C'est l'exception au contrat de `annotation_dst_in`, et elle est voulue. Une flèche ou un
    /// texte peuvent rester immobiles pendant que l'image zoome dessous ; un masque de
    /// confidentialité, non : ancré sur `s_ann`, il masquait un rectangle FIXE de la sortie
    /// pendant que le mot de passe grossissait dans `s_dst` et sortait de dessous — en preview
    /// comme dans le fichier exporté.
    ///
    /// Le contenu à la fraction `f` de l'écran tombe exactement en `s_dst.xy + f * s_dst.wh` :
    /// la coupe source ne dépend pas du zoom (elle est prise à zoom 1), seul `s_dst` en porte
    /// l'agrandissement. Sous un préset 3D il tombe en `centre + quad.point_px(f)`, le warp que
    /// le mode 8 inverse ; un warp bilinéaire restreint à un sous-rectangle est le warp
    /// bilinéaire de ses quatre coins, donc warper ces coins-là est exact.
    ///
    /// Tout arrondi va du côté du SUR-masquage : 1 px de marge autour du rect, la trace du flou
    /// de mouvement incluse, et une force qui ne descend jamais sous celle du repos.
    pub fn privacy_mask(
        &self,
        annotation: &crate::scene::SceneAnnotation,
        render_px: [f32; 2],
    ) -> Option<PrivacyMask> {
        let [rw, rh] = render_px;
        let (x, y, w, h) = (annotation.x, annotation.y, annotation.w, annotation.h);
        if w <= 0.0 || h <= 0.0 || rw <= 0.0 || rh <= 0.0 {
            return None;
        }
        // Un sous-titre (`space: "frame"`) se mesure sur le cadre de sortie, que le zoom ne
        // touche pas. Aucune annotation flou n'envoie la clé aujourd'hui ; si un jour c'est le
        // cas, elle garde le comportement du cadre.
        if annotation.in_frame_space() {
            let dst = annotation_dst_in([0.0, 0.0, 1.0, 1.0], x, y, w, h);
            let dst = pad_rect(dst, render_px, PRIVACY_MASK_PAD_PX);
            return Some(PrivacyMask::upright(dst, render_px, 1.0));
        }
        let upright = annotation_dst_in(self.s_dst, x, y, w, h);
        // Grossissement du zoom : le contenu grandit de `s_dst / s_ann`, le grain du masque doit
        // grandir d'autant, sinon une mosaïque de 12 px ne moyenne plus que 6 px de source sur
        // un zoom x2 et le texte redevient lisible.
        let zoom_k =
            if self.s_ann[3] > 0.0 { (self.s_dst[3] / self.s_ann[3]).max(1.0) } else { 1.0 };

        if !self.tilted() {
            // Le mode 0 étale chaque pixel entre sa position courante et celle de la frame
            // précédente (`dst_prev = s_dst_prev`) : pendant une rampe de zoom, une copie traînée
            // du secret sort du rect courant. Chaque coordonnée étalée reste entre ses deux
            // extrémités, donc la boîte englobante des deux rects la contient.
            // Mêmes conditions que le shader : `(int) mb.x > 1` et `saturate(mb.y) > 0.001`.
            let trail = self.mb_taps >= 2.0 && self.mb_amount > 0.001 && self.s_dst_prev != self.s_dst;
            let rect = if trail {
                union_rect(upright, annotation_dst_in(self.s_dst_prev, x, y, w, h))
            } else {
                upright
            };
            let dst = pad_rect(rect, render_px, PRIVACY_MASK_PAD_PX * zoom_k);
            // Sous le masque d'un layout en bloc, rien n'est dessiné hors du slot : rien à y
            // cacher, et un masque y flouterait la caméra.
            let (dst, clipped) = match self.screen_mask {
                Some(m) => {
                    let c = m.clip(dst)?;
                    (c, c != dst)
                }
                None => (dst, false),
            };
            let mut mask = PrivacyMask::upright(dst, render_px, zoom_k);
            // Un ovale inscrit dans la boîte ÉLARGIE ne contient plus l'ovale courant dès que
            // les deux centres diffèrent : son bord laisserait passer une frange du secret. On
            // retombe alors sur le rectangle, comme le tracé libre. Même chose dans la boîte
            // ROGNÉE par le slot.
            mask.oval_ok = !trail && !clipped;
            return Some(mask);
        }

        // Écran incliné. Même quad et même centre que le dessin de l'écran et que `plan_cursor`.
        let s_px = [self.s_dst[2] * rw, self.s_dst[3] * rh];
        let quad = self.screen_tilt(s_px)?;
        let centre = [
            (self.s_dst[0] + self.s_dst[2] * 0.5) * rw,
            (self.s_dst[1] + self.s_dst[3] * 0.5) * rh,
        ];
        // Sous le remplissage incliné, le plan ne montre que la fenêtre zoomée (`cut`) d'un
        // métrage dont l'annotation donne les fractions (`content_cut`) : le grossissement et la
        // boîte sont ceux du même écran à plat. Ailleurs, l'échelle vaut 1 au bit près.
        let scale = self.content_scale();
        let zoom_k = zoom_k * scale[1];
        let content_px = [s_px[0] * scale[0], s_px[1] * scale[1]];
        // La marge se prend en fraction du contenu, comme sur le chemin droit : `zoom_k` px de
        // la boîte zoomée, soit un pixel de la boîte au repos. La projection l'emmène ensuite
        // avec le contenu qu'elle borde.
        let (mx, my) = (
            PRIVACY_MASK_PAD_PX * zoom_k / content_px[0].max(1.0),
            PRIVACY_MASK_PAD_PX * zoom_k / content_px[1].max(1.0),
        );
        let [x0, y0] = self.content_to_plane([x - mx, y - my]);
        let [x1, y1] = self.content_to_plane([x + w + mx, y + h + my]);
        // Rogné à la carte du remplissage : ce qu'elle ne montre pas n'a rien à cacher, et un
        // masque hors d'elle flouterait le fond.
        let (x0, y0, x1, y1) = if self.fill_tilt {
            (x0.max(0.0), y0.max(0.0), x1.min(1.0), y1.min(1.0))
        } else {
            (x0, y0, x1, y1)
        };
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        let at = |fx: f32, fy: f32| {
            let (px, py) = quad.point_px(fx, fy);
            [centre[0] + px, centre[1] + py]
        };
        let pts = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
        // La perspective grossit localement le côté proche : la force suit l'arête la plus
        // agrandie par rapport au rect droit zoomé, pour que nulle part le masque ne soit plus
        // fin, rapporté au contenu, qu'au repos.
        let (ew, eh) = ((x1 - x0) * s_px[0], (y1 - y0) * s_px[1]);
        let len = |a: [f32; 2], b: [f32; 2]| (b[0] - a[0]).hypot(b[1] - a[1]);
        let tilt_k = (len(pts[0], pts[1]) / ew)
            .max(len(pts[3], pts[2]) / ew)
            .max(len(pts[0], pts[3]) / eh)
            .max(len(pts[1], pts[2]) / eh);
        let strength = (zoom_k * tilt_k).max(1.0);
        // Le mode 8 étale aussi chaque pixel vers là où le plan était une frame plus tôt
        // (`tilt_trail`) : une copie traînée du secret sort du quad courant. Le masque garde la
        // perspective du quad courant, élargi de la plus grande avance d'un de ses coins : chaque
        // coin d'avant tombe dedans, donc tout le secret d'avant aussi (un quad convexe contient
        // l'enveloppe de ses coins), et la traînée, qui va de l'un à l'autre. Même warp que le
        // shader sur les coins d'avant (le drapeau projectif est celui du plan). Sans mouvement,
        // la traînée EST le quad (au bit près) : rien de plus à couvrir.
        let trail = self.tilt_trail(render_px).filter(|t| t.corners != quad.corners);
        let pts = match trail {
            Some(trail) => {
                let before = crate::regions::TiltedQuad { corners: trail.corners, ..quad };
                let then = |fx: f32, fy: f32| {
                    let (px, py) = before.point_px(fx, fy);
                    [centre[0] + px, centre[1] + py]
                };
                let prev = [then(x0, y0), then(x1, y0), then(x1, y1), then(x0, y1)];
                let reach = (0..4)
                    .map(|i| (prev[i][0] - pts[i][0]).hypot(prev[i][1] - pts[i][1]))
                    .fold(0.0f32, f32::max);
                grow_quad(pts, reach + 0.5)
            }
            None => pts,
        };
        let (mut min_x, mut min_y) = (f32::MAX, f32::MAX);
        let (mut max_x, mut max_y) = (f32::MIN, f32::MIN);
        for [px, py] in pts {
            min_x = min_x.min(px);
            min_y = min_y.min(py);
            max_x = max_x.max(px);
            max_y = max_y.max(py);
        }
        // Plancher d'un pixel : un masque très fin ferait diverger le warp inverse.
        let mut quad_px = [(max_x - min_x).max(1.0), (max_y - min_y).max(1.0)];
        let mut local = pts.map(|[px, py]| [px - min_x, py - min_y]);
        let mut dst = [min_x / rw, min_y / rh, quad_px[0] / rw, quad_px[1] / rh];
        // Sous le masque d'un layout en bloc, dessiné dans la part du slot qu'il couvre : les
        // coins passent dans le repère de cette boîte, le warp (et son ovale) ne bouge pas.
        if let Some(m) = self.screen_mask {
            let c = m.clip(dst)?;
            let shift = [(c[0] - dst[0]) * rw, (c[1] - dst[1]) * rh];
            local = local.map(|[px, py]| [px - shift[0], py - shift[1]]);
            quad_px = [c[2] * rw, c[3] * rh];
            dst = c;
        }
        Some(PrivacyMask {
            dst,
            quad_px,
            warp: Some(local),
            projective: quad.projective,
            strength,
            // Un ovale inscrit dans le quad élargi ne couvrirait plus sûrement l'ovale d'avant.
            oval_ok: trail.is_none(),
        })
    }

    /// Où tombe le métrage dans l'image (`FootageQuad`) : là où `privacy_mask` pose un masque,
    /// donc là où l'éditeur doit poser le gimbal d'un flou pour qu'il couvre ce qu'il cache.
    pub fn footage_quad(&self, render_px: [f32; 2]) -> FootageQuad {
        let [rw, rh] = render_px;
        let s_px = [self.s_dst[2] * rw, self.s_dst[3] * rh];
        if let Some(quad) = self.screen_tilt(s_px).filter(|_| self.tilted() && rw > 0.0 && rh > 0.0) {
            let centre = self.screen_center_px(render_px);
            // Les coins du métrage entier (`content_cut`), au-delà de la carte sous le
            // remplissage incliné : le warp prolongé est exact, bilinéaire comme projectif.
            let at = |fx: f32, fy: f32| {
                let [fx, fy] = self.content_to_plane([fx, fy]);
                let (px, py) = quad.point_px(fx, fy);
                [(centre[0] + px) / rw, (centre[1] + py) / rh]
            };
            return FootageQuad {
                corners: [at(0.0, 0.0), at(1.0, 0.0), at(1.0, 1.0), at(0.0, 1.0)],
                projective: quad.projective,
            };
        }
        let [x, y, w, h] = self.s_dst;
        FootageQuad { corners: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], projective: false }
    }

    /// Largeur sur hauteur du métrage dans son propre plan : celles du rect qu'incline le tilt.
    pub fn footage_aspect(&self, render_px: [f32; 2]) -> f32 {
        let scale = self.content_scale();
        self.s_dst[2] * render_px[0] * scale[0] / (self.s_dst[3] * render_px[1] * scale[1]).max(1e-6)
    }

    /// Un point du métrage, en fractions de `content_cut` (le repère des annotations, des effets
    /// et du gimbal), en fractions du plan dessiné (`cut`). L'identité, au bit près, hors du
    /// remplissage incliné.
    pub(super) fn content_to_plane(&self, f: [f32; 2]) -> [f32; 2] {
        if self.content_cut == self.cut {
            return f;
        }
        let (c, k) = (self.content_cut, self.cut);
        let map = |f: f32, a0: f32, a1: f32, b0: f32, b1: f32| (a0 + f * (a1 - a0) - b0) / (b1 - b0).max(1e-6);
        [map(f[0], c[0], c[2], k[0], k[2]), map(f[1], c[1], c[3], k[1], k[3])]
    }

    /// Combien de fois le métrage dépasse le plan dessiné, par axe : 1 hors du remplissage incliné.
    pub(super) fn content_scale(&self) -> [f32; 2] {
        if self.content_cut == self.cut {
            return [1.0; 2];
        }
        let (c, k) = (self.content_cut, self.cut);
        [(c[2] - c[0]) / (k[2] - k[0]).max(1e-6), (c[3] - c[1]) / (k[3] - k[1]).max(1e-6)]
    }
}
