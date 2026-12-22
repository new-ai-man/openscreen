/// Constant buffer d'un calque : **704 octets** (176 + beauté webcam), un par draw.
///
/// C'est le contrat partagé par les trois côtés — `cbuffer Layer` dans `shaders.hlsl`,
/// `struct Layer` dans `shaders.metal` et `vk_shaders/layer.wgsl`, et ce struct. Ils doivent
/// s'accorder champ pour champ ET octet pour octet : un décalage ne produit pas d'erreur, il
/// produit un shader qui lit `color` là où on a écrit `fx`.
///
/// `align(16)` vient de la version macOS ; sous `repr(C)` seul, les offsets sont déjà
/// 0/16/32/40/44/48/64/80/96/112/128/144/160 des deux côtés — l'alignement Rust ne change que
/// l'adresse du struct, pas son contenu, et Windows le `copy_nonoverlapping` dans un
/// constant buffer mappé où l'alignement source est sans effet. Les deux formes étaient
/// donc compatibles ; les unifier évite qu'elles cessent de l'être.
///
/// (Le commentaire d'origine annonçait « 64 octets ». Il n'a jamais été juste : dix champs,
/// trente-deux `f32`. Les trois derniers, le flou de mouvement de l'écran incliné, en font 176.)
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug)]
pub struct LayerCB {
    pub dst: [f32; 4],
    pub src: [f32; 4],
    pub quad_px: [f32; 2],
    pub radius_px: f32,
    pub mode: f32,
    pub color: [f32; 4],
    pub fx: [f32; 4],
    pub src_prev: [f32; 4],
    pub dst_prev: [f32; 4],
    pub mb: [f32; 4], // mb[0] = nombre de taps de motion blur
    /// Mode 8 : le plan à la frame PRÉCÉDENTE, coins TL, TR (`trail_a`) puis BR, BL (`trail_b`)
    /// en px locaux comme `fx`/`src_prev`, et `trail_mb` = `[taps, force, 0, 0]` de son flou de
    /// mouvement, ceux du mode 0 (`mb.xy`). `trail_mb` nul ailleurs : aucun tap, rien n'est lu.
    /// Mode 18 incliné : les mêmes coins d'avant, en fractions de la sortie (`screen_trail_cb`).
    pub trail_a: [f32; 4],
    pub trail_b: [f32; 4],
    pub trail_mb: [f32; 4],
    /// Vision face / eye / mouth boxes in raw camera uv (origin top-left), for the
    /// beauty pass (`shaders.metal` on macOS, `layer.wgsl` on Linux). Appended after
    /// the existing fields so the first 176 bytes keep their offsets; all zeros when
    /// tracking found no face (or when a backend uses the fallback ellipse).
    pub face: [f32; 4],
    pub eye_l: [f32; 4],
    pub eye_r: [f32; 4],
    pub mouth: [f32; 4],
    /// B-spline slimming control grid (Oil-style): `slim_meta = [cols, rows, presence, maxDisp]` (GPU fallback without a tracked face passes 1.0),
    /// `slim_pairs` packs 224 control displacements (14×16 grid) in face-normalized units, 2 per float4.
    pub slim_meta: [f32; 4],
    pub slim_pairs: [[f32; 4]; 112],
    /// Camera color management flag, `[apply, 0, 0, 0]` on webcam draws (mode 0). The Metal
    /// shader applies the BT.709 → sRGB working lookup to those samples before beauty and
    /// background; screen layers leave it zero so their colors are untouched.
    pub camera_color: [f32; 4],
}

impl Default for LayerCB {
    fn default() -> Self {
        Self {
            dst: [0.0; 4],
            src: [0.0; 4],
            quad_px: [0.0; 2],
            radius_px: 0.0,
            mode: 0.0,
            color: [0.0; 4],
            fx: [0.0; 4],
            src_prev: [0.0; 4],
            dst_prev: [0.0; 4],
            mb: [0.0; 4],
            trail_a: [0.0; 4],
            trail_b: [0.0; 4],
            trail_mb: [0.0; 4],
            face: [0.0; 4],
            eye_l: [0.0; 4],
            eye_r: [0.0; 4],
            mouth: [0.0; 4],
            slim_meta: [0.0; 4],
            slim_pairs: [[0.0; 4]; 112],
            camera_color: [0.0; 4],
        }
    }
}

impl LayerCB {
    /// Le calque est l'un des modèles 3D — le curseur modelé (mode 15), l'impact de son clic
    /// (16), l'appareil et son ombre (17) — ou le verre à plat de Glass Lens (19), qui en reprend
    /// les formes : seule la variante « modèles » du shader de calque les compile. Dans le même
    /// shader que les autres, leurs branches fixaient l'occupation de TOUS les calques (168 VGPR
    /// sur RADV) ; les trois backends décident donc du shader d'un calque par ce test, au moment de
    /// le dessiner (cf. le haut de `vk_shaders/layer.wgsl`).
    pub fn needs_models(&self) -> bool {
        (self.mode > 14.5 && self.mode < 17.5) || (self.mode > 18.5 && self.mode < 19.5)
    }

    /// Quad RGBA pré-multiplié mis en cache (mode 20) — curseur 3D ou cadre d'appareil 3D
    /// déjà rendus dans une texture dédiée. `clip` est le rect de rognage en fractions de
    /// sortie (`[0, 0, 1, 1]` sans rognage).
    pub fn cached_premul_blit(dst: [f32; 4], clip: [f32; 4], alpha: f32) -> LayerCB {
        LayerCB {
            dst,
            src: [0.0, 0.0, 1.0, 1.0],
            mode: 20.0,
            color: [1.0, 1.0, 1.0, alpha],
            dst_prev: clip,
            ..Default::default()
        }
    }
}

/// Groupe de spécialisation Metal pour un curseur 3D (`trail_a[0] = sculpt_id`):
/// 0 = sprite extrudé (`sd_sprite2`), 1 = thèmes sculptés (`s_rimmed`),
/// 2 = Prism Glow, 3 = Pixel Candy (voxels), 4 = Glass Lens.
pub fn cursor_sculpt_group(sculpt_id: f32) -> usize {
    let id = sculpt_id.round() as i32;
    if id <= 0 {
        return 0;
    }
    match (id - 1) / 2 {
        1 => 2,
        3 => 3,
        5 => 4,
        _ => 1,
    }
}

/// Clé exacte d'un rendu de cadre d'appareil 3D ou de son ombre (mode 17), sans `dst` ni
/// `color.a` (gérés au blit).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceModelCacheKey {
    bits: [u32; 30],
}

/// Prépare le cache hors écran d'un `LayerCB` mode 17 (`device_frame` / `device_shadow`).
pub fn device_model_cache_spec(cb: &LayerCB) -> Option<(DeviceModelCacheKey, LayerCB, u32, u32)> {
    if cb.mode <= 16.5 || cb.mode >= 17.5 {
        return None;
    }
    let bw = cb.quad_px[0].round().max(1.0) as u32;
    let bh = cb.quad_px[1].round().max(1.0) as u32;
    if bw > 8192 || bh > 8192 {
        return None;
    }
    let key = DeviceModelCacheKey {
        bits: [
            cb.src[0].to_bits(),
            cb.src[1].to_bits(),
            cb.src[2].to_bits(),
            cb.src[3].to_bits(),
            bw,
            bh,
            cb.radius_px.to_bits(),
            cb.mode.to_bits(),
            cb.color[0].to_bits(),
            cb.color[1].to_bits(),
            cb.color[2].to_bits(),
            cb.fx[0].to_bits(),
            cb.fx[1].to_bits(),
            cb.fx[2].to_bits(),
            cb.fx[3].to_bits(),
            cb.src_prev[0].to_bits(),
            cb.src_prev[1].to_bits(),
            cb.src_prev[2].to_bits(),
            cb.src_prev[3].to_bits(),
            cb.dst_prev[0].to_bits(),
            cb.dst_prev[1].to_bits(),
            cb.dst_prev[2].to_bits(),
            cb.dst_prev[3].to_bits(),
            cb.mb[0].to_bits(),
            cb.mb[1].to_bits(),
            cb.mb[2].to_bits(),
            cb.mb[3].to_bits(),
            0,
            0,
            0,
        ],
    };
    let mut render_cb = *cb;
    render_cb.dst = [0.0, 0.0, 1.0, 1.0];
    render_cb.color[3] = 1.0;
    Some((key, render_cb, bw, bh))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CursorModelPoseKey {
    sprite_path: String,
    bits: [u32; 22],
}

#[derive(Clone, Debug)]
pub struct CursorModelCacheSpec {
    pub pose_key: CursorModelPoseKey,
    pub exact_src_xy: [u32; 2],
    pub exact_quad_px: [u32; 2],
    pub tip: [f32; 3],
    pub origin_px: [f32; 2],
    pub hotspot_in_tex_px: [f32; 2],
    pub size_px: [f32; 2],
    pub cb_dst: [f32; 4],
    pub bw: u32,
    pub bh: u32,
    pub near_edge: bool,
    pub flat: bool,
    pub render_cb: LayerCB,
}

fn flat_cursor_hotspot_px(cb: &LayerCB, render_px: [f32; 2]) -> Option<[f32; 2]> {
    let denom = 1.0 - cb.src_prev[2] / cb.src[2].max(1e-3);
    if denom.abs() < 1e-4 {
        return None;
    }
    Some([
        cb.dst[0] * render_px[0] - cb.src[0] + (cb.src_prev[0] + cb.mb[2]) / denom,
        cb.dst[1] * render_px[1] - cb.src[1] + (cb.src_prev[1] + cb.mb[3]) / denom,
    ])
}

fn cursor_pose_bits(cb: &LayerCB) -> [u32; 22] {
    [
        cb.color[0].to_bits(),
        cb.color[1].to_bits(),
        cb.color[2].to_bits(),
        cb.fx[0].to_bits(),
        cb.fx[1].to_bits(),
        cb.fx[2].to_bits(),
        cb.fx[3].to_bits(),
        cb.src[2].to_bits(),
        cb.src[3].to_bits(),
        cb.src_prev[3].to_bits(),
        cb.mb[0].to_bits(),
        cb.mb[1].to_bits(),
        cb.mb[2].to_bits(),
        cb.mb[3].to_bits(),
        cb.radius_px.to_bits(),
        cb.trail_a[0].to_bits(),
        cb.trail_a[1].to_bits(),
        cb.trail_a[2].to_bits(),
        cb.trail_a[3].to_bits(),
        0,
        0,
        0,
    ]
}

fn cursor_near_plane_edge(cb: &LayerCB, render_px: [f32; 2]) -> bool {
    // Marge de 4 px pour couvrir le decallage maximal autorise par `match_blit_dst`
    // et `tap_blit_dst` : `quad_px` couvre deja le modele et toute la portee de son ombre.
    const EDGE_PAD_PX: f32 = 4.0;
    let _ = render_px;
    let bw = cb.quad_px[0];
    let bh = cb.quad_px[1];
    let flat = cb.fx[0] == 0.0 && cb.fx[1] == 0.0 && cb.fx[2] == 0.0;
    if flat {
        // Sur plan droit (rot == 0), la projection sur z = 0 est unitaire :
        // gp = local + src.xy - mb.zw, pour local dans [0..bw, 0..bh].
        let gmin_x = cb.src[0] - cb.mb[2];
        let gmax_x = gmin_x + bw;
        let gmin_y = cb.src[1] - cb.mb[3];
        let gmax_y = gmin_y + bh;
        gmin_x - EDGE_PAD_PX <= -cb.mb[0]
            || gmax_x + EDGE_PAD_PX >= cb.mb[0]
            || gmin_y - EDGE_PAD_PX <= -cb.mb[1]
            || gmax_y + EDGE_PAD_PX >= cb.mb[1]
    } else {
        (cb.src_prev[0].abs() + bw + EDGE_PAD_PX) >= cb.mb[0]
            || (cb.src_prev[1].abs() + bh + EDGE_PAD_PX) >= cb.mb[1]
    }
}

pub fn cursor_model_cache_spec(
    cb: &LayerCB,
    sprite_path: &str,
    render_px: [f32; 2],
) -> Option<CursorModelCacheSpec> {
    // Sous opacité fractionnelle (< 1), le shader combine modèle et ombre avec `(1 - a) * shadow * alpha`,
    // non linéaire : garder le rendu direct pendant les fondus (autoHide).
    if cb.mode <= 14.5 || cb.mode >= 15.5 || (cb.color[3] - 1.0).abs() > 1e-3 {
        return None;
    }
    let bw = cb.quad_px[0].round().max(1.0) as u32;
    let bh = cb.quad_px[1].round().max(1.0) as u32;
    if bw > 2048 || bh > 2048 {
        return None;
    }
    let flat = cb.fx[0] == 0.0 && cb.fx[1] == 0.0 && cb.fx[2] == 0.0;
    let origin_px = [cb.dst[0] * render_px[0], cb.dst[1] * render_px[1]];
    let hotspot_px = flat_cursor_hotspot_px(cb, render_px)?;
    let hotspot_in_tex_px = [hotspot_px[0] - origin_px[0], hotspot_px[1] - origin_px[1]];
    let near_edge = cursor_near_plane_edge(cb, render_px);
    let pose_key = CursorModelPoseKey {
        sprite_path: sprite_path.to_owned(),
        bits: cursor_pose_bits(cb),
    };
    let mut render_cb = *cb;
    render_cb.dst = [0.0, 0.0, 1.0, 1.0];
    render_cb.dst_prev = [0.0, 0.0, 1.0, 1.0];
    render_cb.color[3] = 1.0;
    Some(CursorModelCacheSpec {
        pose_key,
        exact_src_xy: [cb.src[0].to_bits(), cb.src[1].to_bits()],
        exact_quad_px: [cb.quad_px[0].to_bits(), cb.quad_px[1].to_bits()],
        tip: [cb.src_prev[0], cb.src_prev[1], cb.src_prev[2]],
        origin_px,
        hotspot_in_tex_px,
        size_px: [bw as f32, bh as f32],
        cb_dst: cb.dst,
        bw,
        bh,
        near_edge,
        flat,
        render_cb,
    })
}

impl CursorModelCacheSpec {
    pub fn match_blit_dst(
        &self,
        other: &CursorModelCacheSpec,
        render_px: [f32; 2],
    ) -> Option<[f32; 4]> {
        if self.pose_key != other.pose_key {
            return None;
        }
        if self.tip.map(f32::to_bits) == other.tip.map(f32::to_bits)
            && self.exact_src_xy == other.exact_src_xy
            && self.exact_quad_px == other.exact_quad_px
        {
            return Some(other.cb_dst);
        }
        if self.flat
            && !self.near_edge
            && !other.near_edge
            && (other.tip[0] - self.tip[0]).abs() <= 4.0
            && (other.tip[1] - self.tip[1]).abs() <= 4.0
            && (other.tip[2] - self.tip[2]).abs() < 0.01
        {
            let other_hotspot = [
                other.origin_px[0] + other.hotspot_in_tex_px[0],
                other.origin_px[1] + other.hotspot_in_tex_px[1],
            ];
            let ox = other_hotspot[0] - self.hotspot_in_tex_px[0];
            let oy = other_hotspot[1] - self.hotspot_in_tex_px[1];
            return Some([
                ox / render_px[0],
                oy / render_px[1],
                self.size_px[0] / render_px[0],
                self.size_px[1] / render_px[1],
            ]);
        }
        None
    }

    pub fn tap_blit_dst(&self, tap_cb: &LayerCB, render_px: [f32; 2]) -> Option<[f32; 4]> {
        if (tap_cb.color[3] - 1.0).abs() > 1e-3
            || cursor_pose_bits(tap_cb) != self.pose_key.bits
            || self.near_edge
            || cursor_near_plane_edge(tap_cb, render_px)
        {
            return None;
        }
        if self.flat
            && (tap_cb.src_prev[0] - self.tip[0]).abs() <= 4.0
            && (tap_cb.src_prev[1] - self.tip[1]).abs() <= 4.0
            && (tap_cb.src_prev[2] - self.tip[2]).abs() < 0.01
        {
            if self.tip.map(f32::to_bits)
                == [tap_cb.src_prev[0], tap_cb.src_prev[1], tap_cb.src_prev[2]].map(f32::to_bits)
                && self.exact_src_xy == [tap_cb.src[0].to_bits(), tap_cb.src[1].to_bits()]
                && self.exact_quad_px == [tap_cb.quad_px[0].to_bits(), tap_cb.quad_px[1].to_bits()]
            {
                return Some(tap_cb.dst);
            }
            let tap_hotspot = flat_cursor_hotspot_px(tap_cb, render_px)?;
            let ox = tap_hotspot[0] - self.hotspot_in_tex_px[0];
            let oy = tap_hotspot[1] - self.hotspot_in_tex_px[1];
            return Some([
                ox / render_px[0],
                oy / render_px[1],
                self.size_px[0] / render_px[0],
                self.size_px[1] / render_px[1],
            ]);
        }
        if !self.flat
            && (tap_cb.src_prev[0] - self.tip[0]).abs() <= 4.0
            && (tap_cb.src_prev[1] - self.tip[1]).abs() <= 4.0
            && (tap_cb.src_prev[2] - self.tip[2]).abs() < 0.01
            && (tap_cb.quad_px[0] - self.size_px[0]).abs() <= 4.0
            && (tap_cb.quad_px[1] - self.size_px[1]).abs() <= 4.0
        {
            return Some(tap_cb.dst);
        }
        None
    }
}

/// Les clés à évincer d'un cache de textures pour repasser sous `budget`, la moins récemment
/// utilisée d'abord. `entries` porte `(clé, octets, tick d'usage)`.
///
/// `protect_from` est le tick au DÉBUT DE LA FRAME EN COURS : toute entrée touchée depuis est
/// intouchable. Protéger la seule entrée qu'on vient de poser ne suffit pas — une frame échantillonne
/// plusieurs textures (fond d'écran, fond de caméra, sprites de curseur), et évincer l'une d'elles
/// parce qu'une autre vient d'arriver la ferait recharger à la frame suivante, puis rechasser la
/// suivante : le cache se mettrait à battre au lieu de servir. Un décodage mesuré à 129 ms en
/// release contre les ~3,5 ms d'une frame, c'est un échange qu'aucun budget mémoire ne justifie.
///
/// Si le jeu actif dépasse à lui seul le budget, la fonction s'arrête AU-DESSUS du budget plutôt
/// que d'y toucher. Dépasser est le moindre mal.
///
/// Partagé plutôt que recopié dans chaque backend, pour la raison qui vaut pour tout ce module :
/// trois copies d'une politique d'éviction finiraient par diverger sans que rien ne le dise.
pub fn lru_evictions(entries: &[(String, u64, u64)], budget: u64, protect_from: u64) -> Vec<String> {
    let mut total: u64 = entries.iter().map(|(_, bytes, _)| *bytes).sum();
    if total <= budget {
        return Vec::new();
    }
    let mut candidates: Vec<&(String, u64, u64)> =
        entries.iter().filter(|(_, _, tick)| *tick < protect_from).collect();
    candidates.sort_by_key(|(_, _, tick)| *tick);
    let mut out = Vec::new();
    for (key, bytes, _) in candidates {
        if total <= budget {
            break;
        }
        total -= bytes;
        out.push(key.clone());
    }
    out
}
