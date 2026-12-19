//! Métrage (quad de l'image source) et masque de confidentialité (mode 10).

/// Le métrage dans l'image : ses coins TL, TR, BR, BL en fractions de la sortie, et la
/// correspondance d'un point `(u, v)` du métrage à l'image, bilinéaire entre eux ou, sous la
/// caméra réelle, l'homographie qu'ils définissent (`TiltedQuad::point_px`).
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct FootageQuad {
    pub corners: [[f32; 2]; 4],
    pub projective: bool,
}

/// Le quad convexe `pts` (TL, TR, BR, BL) dont chaque côté recule de `d` px vers l'extérieur :
/// ses côtés restent parallèles aux siens, donc sa perspective aussi, et il contient tout point
/// à moins de `d` de lui.
pub(super) fn grow_quad(pts: [[f32; 2]; 4], d: f32) -> [[f32; 2]; 4] {
    // L'extérieur d'un côté est d'un bord ou de l'autre selon le sens de parcours.
    let area: f32 = (0..4)
        .map(|i| {
            let (a, b) = (pts[i], pts[(i + 1) % 4]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum();
    let side = area.signum();
    let normal = |i: usize| {
        let (a, b) = (pts[i], pts[(i + 1) % 4]);
        let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
        let len = ex.hypot(ey).max(1e-6);
        [side * ey / len, -side * ex / len]
    };
    std::array::from_fn(|i| {
        // Le coin glisse sur la bissectrice jusqu'à la rencontre des deux côtés reculés.
        let (na, nb) = (normal((i + 3) % 4), normal(i));
        let k = d / (1.0 + na[0] * nb[0] + na[1] * nb[1]).max(0.2);
        [pts[i][0] + (na[0] + nb[0]) * k, pts[i][1] + (na[1] + nb[1]) * k]
    })
}

/// Marge ajoutée autour d'un masque de confidentialité, en px de la boîte écran AU REPOS : un
/// pixel n'est couvert que si son CENTRE tombe dans le rect, alors que le bord du contenu, lui,
/// est échantillonné en bilinéaire, sur un demi-texel source. Sans marge, la rangée de bord
/// laisse passer une frange du secret. Sous un zoom la frange grossit avec le contenu, d'où le
/// facteur `zoom_k` appliqué par `privacy_mask`.
pub const PRIVACY_MASK_PAD_PX: f32 = 1.0;

/// Placement d'un masque de confidentialité, prêt pour le mode 10.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PrivacyMask {
    /// Rect de dessin, en fractions de sortie : la boîte englobante quand l'écran est incliné.
    pub dst: [f32; 4],
    /// Taille de `dst` en px de sortie.
    pub quad_px: [f32; 2],
    /// Écran incliné : coins TL, TR, BR, BL du masque, en px locaux à `dst` (la convention de
    /// `i.local` dans le shader). `None` : le masque est le rect `dst` lui-même.
    pub warp: Option<[[f32; 2]; 4]>,
    /// `warp` suit l'homographie de ses coins (caméra réelle) plutôt que leur warp bilinéaire.
    pub projective: bool,
    /// Multiplicateur du rayon de flou et du pas de mosaïque, jamais sous 1.
    pub strength: f32,
    /// `false` quand le rect a été élargi à la trace du flou de mouvement : un ovale inscrit
    /// dans ce rect-là ne couvrirait plus l'ovale courant, le backend dessine alors le rect.
    pub oval_ok: bool,
}

impl PrivacyMask {
    pub(super) fn upright(dst: [f32; 4], render_px: [f32; 2], strength: f32) -> Self {
        Self {
            dst,
            quad_px: [dst[2] * render_px[0], dst[3] * render_px[1]],
            warp: None,
            projective: false,
            strength,
            oval_ok: true,
        }
    }

    /// Les champs du mode 10 qui portent le masque incliné : `(dst_prev, src_prev, mb)`, avec
    /// `dst_prev` = TL, TR, `src_prev` = BR, BL, `mb.z` = 1 et `mb.w` = 1 pour le warp projectif.
    /// Le mode 10 lit déjà `fx` pour ses propres réglages, d'où ces trois champs-là, qu'il ne
    /// lisait pas.
    pub fn warp_fields(&self) -> ([f32; 4], [f32; 4], [f32; 4]) {
        match self.warp {
            None => ([0.0; 4], [0.0; 4], [0.0; 4]),
            Some([tl, tr, br, bl]) => (
                [tl[0], tl[1], tr[0], tr[1]],
                [br[0], br[1], bl[0], bl[1]],
                [0.0, 0.0, 1.0, if self.projective { 1.0 } else { 0.0 }],
            ),
        }
    }
}

pub(super) fn union_rect(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    let (x0, y0) = (a[0].min(b[0]), a[1].min(b[1]));
    let (x1, y1) = ((a[0] + a[2]).max(b[0] + b[2]), (a[1] + a[3]).max(b[1] + b[3]));
    [x0, y0, x1 - x0, y1 - y0]
}

/// Vide (largeur ou hauteur nulle) quand les deux rects ne se touchent pas.
pub(super) fn intersect_rect(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    let (x0, y0) = (a[0].max(b[0]), a[1].max(b[1]));
    let (x1, y1) = ((a[0] + a[2]).min(b[0] + b[2]), (a[1] + a[3]).min(b[1] + b[3]));
    [x0, y0, (x1 - x0).max(0.0), (y1 - y0).max(0.0)]
}

pub(super) fn pad_rect(r: [f32; 4], render_px: [f32; 2], pad_px: f32) -> [f32; 4] {
    let (px, py) = (pad_px / render_px[0], pad_px / render_px[1]);
    [r[0] - px, r[1] - py, r[2] + 2.0 * px, r[3] + 2.0 * py]
}
