//! Géométrie des cadres d'appareils et du chrome de fenêtre.

use super::cursor_model::MODEL_LIGHT;
use super::{WINDOW_FRAME_BAR_FRAC, WINDOW_FRAME_LINE_FRAC};

/// Rayons FIXES de la coque du portable et du moniteur, coins HAUTS puis coins BAS, en unités du
/// cadre ; `None` pour les cadres dont le corps suit le slider (fenêtre, téléphone), concentrique
/// au métrage (`concentric_radius`).
///
/// Sur ces deux appareils, seul l'intérieur de la lunette s'arrondit avec le slider : la coque
/// d'un produit ne change pas de forme parce que son écran arrondit ses coins. Rayons des
/// produits de référence vus de face : portable, 2,5 % de la largeur du capot en haut et 0,4 %
/// en bas, là où il rejoint la charnière ; moniteur, 0,6 %. Rapportés au petit côté d'un écran
/// 16:9 (le capot y fait ~1,85 u de large, le moniteur ~1,81 u).
pub(crate) fn device_shell_radius(kind: crate::scene::SceneFrame) -> Option<[f32; 2]> {
    use crate::scene::SceneFrame as F;
    match kind {
        F::Laptop => Some([0.046, 0.0074]),
        F::Monitor => Some([0.0109, 0.0109]),
        _ => None,
    }
}

// ============ Appareils modelés (mode 17) : proportions ============
//
// Toutes les longueurs sont en UNITÉS DU CADRE (`frame_unit_px`), et sont le miroir exact des
// constantes `DEV_*` des trois shaders : le repère du modèle a cette unité. Les maquettes de
// référence (`design-pr0/Frame*.dc.html`) donnent le style ; les proportions, elles, viennent des
// appareils réels, rapportées au petit côté d'un écran 16:9 (portable, moniteur) — qui vaut
// alors 1 — ou à la largeur d'un téléphone debout (1,78 fois moins : ses lunettes sont fines).
// Aucune ne dépend du ratio du clip : un portable autour d'un clip portrait a les lunettes, le
// liseré, l'épaisseur et le socle du portable autour d'un clip paysage.

/// Marges du CORPS de chaque appareil : gauche, haut, droite, bas, en unités du cadre.
/// Chacune est une lunette de verre NOIR, plus le liseré d'aluminium qui la borde (`DEV_RIM`).
///
/// Fines et uniformes, d'après les produits de référence vus de face : le portable a 3,6 % de
/// verre noir sur les côtés et en haut, un rien de plus en bas, là où l'écran rejoint la
/// charnière (2 % et 2,3 % de la largeur d'un écran 16:9) ; le moniteur moitié moins ; le
/// téléphone un anneau de 1,4 %. Une lunette grasse, et plus encore un menton, est ce qui date un
/// appareil et le fait lire comme un jouet.
pub(crate) fn device_body_margins(kind: crate::scene::SceneFrame) -> [f32; 4] {
    use crate::scene::SceneFrame as F;
    let [s, b] = match kind {
        // Lunette de l'écran du portable seule : le socle sort du plan.
        F::Laptop => [DEV_BEZEL_LAPTOP, DEV_BEZEL_LAPTOP_BOTTOM],
        F::Phone => [DEV_BEZEL_PHONE; 2],
        F::Monitor => [DEV_BEZEL_MONITOR; 2],
        _ => return [0.0; 4],
    };
    [s + DEV_RIM, s + DEV_RIM, s + DEV_RIM, b + DEV_RIM]
}

/// Verre noir de la lunette du portable, en unités du cadre : côtés et haut, puis bas.
pub(crate) const DEV_BEZEL_LAPTOP: f32 = 0.0356;
pub(crate) const DEV_BEZEL_LAPTOP_BOTTOM: f32 = 0.0409;
/// Verre noir de la lunette du moniteur, le même sur les quatre côtés.
pub(crate) const DEV_BEZEL_MONITOR: f32 = 0.0178;
/// Verre noir de l'anneau du téléphone, le même sur les quatre côtés.
pub(crate) const DEV_BEZEL_PHONE: f32 = 0.014;
/// Le liseré d'aluminium qui borde la face avant, en unités du cadre : quelques pixels, qui
/// suivent le contour du corps. Mêmes valeurs dans les shaders (`DEV_RIM`).
pub(crate) const DEV_RIM: f32 = 0.0053;

/// Angle du socle du portable DEPUIS LE PLAN DE L'ÉCRAN, en radians, pour un écran de
/// demi-taille `half` (unités du cadre) sous une lunette `chin` et un corps d'épaisseur `thick`.
///
/// **On résout par l'ORIENTATION, pas par la taille.** Le socle a sa profondeur réelle
/// (`DEV_DECK_LEN`) ; ce qui le rend discret à plat, c'est son angle. On choisit la charnière pour
/// que le PLAN du socle passe à `DEV_DECK_EYE_CLEARANCE` sous l'œil de la caméra droite : le socle
/// est vu presque par la tranche, et se projette en un fil sous l'écran qui laisse juste deviner le
/// clavier. Le modèle est RIGIDE : le même angle montre le clavier naturellement dès que la caméra
/// tourne (angles fixes, orbite).
///
/// La dérivation : l'œil du MODÈLE est en (0, 0, P) dans le repère du plan, P = max(petit côté ×
/// 1,6, `DEV_EYE_MIN`) (cf. `DeviceView::project`) ; la charnière en (0, h, −thick/2),
/// h = half.y + chin. Le plan du socle, qui contient l'axe x et la charnière, passe par
/// (0, clearance, P) quand l'ouverture écran–socle vaut `atan((P + thick/2) / (h − clearance))` ;
/// l'angle depuis le plan de l'écran en est le supplément.
///
/// **Bornée à [60°, 135°] d'ouverture.** Un œil à hauteur du CENTRE de l'écran ne voit un socle par
/// la tranche que si celui-ci remonte vers lui, donc sous 90° à toute distance finie. Un plancher
/// à 90° montrerait le clavier sur ~13 % de la hauteur de l'écran au lieu d'un fil ; la borne
/// basse retenue laisse passer la tranche pour tous les ratios.
pub(crate) fn device_deck_angle(half: [f32; 2], chin: f32, thick: f32) -> f32 {
    let p = (2.0 * half[0].min(half[1]) * crate::regions::PERSPECTIVE_FACTOR).max(DEV_EYE_MIN);
    let h = half[1] + chin;
    let opening = ((p + thick * 0.5) / (h - DEV_DECK_EYE_CLEARANCE).max(1e-3))
        .atan()
        .clamp(DEV_HINGE_MIN_RAD, DEV_HINGE_MAX_RAD);
    std::f32::consts::PI - opening
}

/// Épaisseur du corps, en unités du cadre.
///
/// La même quel que soit le ratio du clip : un téléphone qui encadre une vidéo paysage est un
/// téléphone COUCHÉ, pas un téléphone plus gros. Des corps MINCES : le rapport épaisseur/petit
/// côté est ce qui sépare un produit d'un coussin. Un portable et un moniteur sont des dalles ; un
/// téléphone est épais pour sa largeur (un dixième, debout dans une sortie 16:9), et c'est ce qui
/// le fait reconnaître.
pub(crate) fn device_thickness(kind: crate::scene::SceneFrame) -> f32 {
    use crate::scene::SceneFrame as F;
    match kind {
        F::Laptop => 0.0284,
        F::Phone => 0.05,
        F::Monitor => 0.0284,
        _ => 0.0,
    }
}

// Le micro-chanfrein des arêtes vit dans les shaders seuls (`DEV_CHAMFER`) : il ne change que la
// matière et le filet de lumière, jamais l'encombrement, donc la boîte calculée ici le majore
// sans avoir à le connaître.

/// Profondeur du socle : celle d'un socle RÉEL (portable 14 pouces, 221 mm pour 312 mm de large,
/// autour d'un écran 16:9), en unités du cadre. Elle n'est pas réduite pour tenir : c'est l'angle
/// (`device_deck_angle`) qui la rend discrète vue de face, et le métrage ne rétrécit pas pour lui
/// faire place. Le socle a la LARGEUR de la coque, qui suit l'ouverture ; tout le reste est fixe.
pub(crate) const DEV_DECK_LEN: f32 = 1.30;
/// De combien le plan du socle passe sous l'œil de la caméra droite, en unités du cadre. Vu de
/// face, le socle d'un portable n'est qu'une barre d'argent sous l'écran — sa tranche avant — et
/// aucun clavier : le dessus reste à un pixel ou deux, tout juste un filet de lumière.
pub(crate) const DEV_DECK_EYE_CLEARANCE: f32 = 0.0178;
/// Bornes de l'ouverture écran–socle (cf. `device_deck_angle`) : 60° et 135°.
pub(crate) const DEV_HINGE_MIN_RAD: f32 = 1.047_198;
pub(crate) const DEV_HINGE_MAX_RAD: f32 = 2.356_194;
/// Épaisseur à la charnière puis au bord avant. Presque une dalle : c'est la tranche avant, vue de
/// face et grossie de ~15 % par la perspective, qui fait la barre d'argent sous l'écran.
pub(crate) const DEV_DECK_THICK: f32 = 0.0446;
pub(crate) const DEV_DECK_THICK_FRONT: f32 = 0.0391;
/// Jeu entre le bas de l'écran et le socle : le trait sombre qui sépare les deux pièces.
pub(crate) const DEV_DECK_GAP: f32 = 0.0093;
/// Pied du moniteur : une colonne LARGE et plate (`DEV_NECK_W` en est la demi-largeur) qui descend
/// de derrière l'écran, à flancs droits, puis une semelle mince et plate aux coins avant arrondis.
/// En unités du cadre : le même pied sous un écran paysage ou pivoté.
pub(crate) const DEV_NECK_W: f32 = 0.255;
pub(crate) const DEV_NECK_LEN: f32 = 0.177;
pub(crate) const DEV_FOOT_W: f32 = 0.456;
pub(crate) const DEV_FOOT_H: f32 = 0.0456;
pub(crate) const DEV_STAND_Z: f32 = 0.0219;
pub(crate) const DEV_FOOT_Z: f32 = 0.195;
/// De combien la lunette MORD sur le métrage, en PIXELS de sortie (le calque le convertit en unités
/// du modèle, `dst_prev.z`).
///
/// Le métrage est opaque jusqu'à son bord et s'estompe AU-DELÀ sur 1,5 px ; la lunette est opaque
/// jusqu'au bord de l'ouverture et s'estompe EN DEÇÀ, sur le métrage. Si les deux bords
/// coïncidaient, les deux fondus se superposeraient sur un anneau à demi transparent, et le fond
/// d'écran y passerait — le liseré clair constaté autour du téléphone. En rentrant l'ouverture
/// d'un pixel et quart dans le métrage, la lunette couvre la frange de celui-ci et fait son propre
/// fondu sur de l'image opaque : aucun pixel de la couture ne voit le fond. Un pixel et quart de
/// métrage est caché, pas plus. En pixels et non en unités : exprimé en unités, le recouvrement
/// fondait à 1,2 px sur un petit écran, sous la somme des deux fondus.
pub(crate) const DEV_OVERLAP_PX: f32 = 1.25;
/// Distance MINIMALE, en unités du cadre, de l'œil qui voit le RELIEF du modèle (`DeviceView::
/// project`, `device_frame` dans les shaders).
///
/// Réglée sur le portable de référence vu de face : la tranche avant du socle, à 1,30 u devant
/// l'écran, y paraît ~15 % plus large que le couvercle — 9,6 / (9,6 − 1,3) ≈ 1,16.
///
/// L'objectif des présets met l'œil à 1,6 petit côté du plan. C'est ce qui fait lire
/// l'inclinaison du métrage, et le plan le garde. Mais un socle de profondeur réelle vient alors à
/// quelques dixièmes de l'œil : sa tranche avant se projette sur toute la largeur de l'image, et
/// sous `iso` le clavier devient plus grand que l'écran. Le relief est donc vu d'un œil reculé ;
/// chaque rayon passe par le même point du plan que celui de l'objectif, si bien que la face écran
/// reste au pixel près sur le métrage.
pub(crate) const DEV_EYE_MIN: f32 = 9.6;
/// Le PLAN PROCHE du modèle, en fraction de la distance de l'œil du modèle (`DEV_EYE_MIN`) :
/// ce qui se tient plus loin que `DEV_NEAR · DEV_EYE_MIN · g` devant l'écran s'efface, `g` étant
/// le travelling de la caméra RÉELLE (sa distance au plan sur celle du repos, cf.
/// `device_near_plane`). Au repos, 1,54 u : au-delà du bord avant du socle (1,30 u), rien ne
/// change. Quand la caméra en orbite avance pour zoomer, le plan proche avance avec elle et le
/// socle s'efface par son bord avant, doucement, sur `DEV_NEAR_BAND` de la distance — jamais
/// une coupe franche qui montrerait sa section.
pub(crate) const DEV_NEAR: f32 = 0.16;
pub(crate) const DEV_NEAR_BAND: f32 = 0.1;

/// La hauteur du plan proche devant l'écran, en unités du cadre, pour une caméra RÉELLE à
/// `camera_dist` (unités du cadre) du point qu'elle vise sur le plan, et un écran de demi-taille
/// `half`. Miroir de `dev_near_plane` dans les trois shaders.
///
/// `g` rapporte cette distance à celle de l'objectif des présets pour la même boîte (1,6 petit
/// côté) : 1 à plat, ≥ 1 sous un angle fixe (le plan y est réduit par son containment), et sous la
/// caméra en orbite `zoom^−0,5` — elle zoome à moitié en avançant —, où qu'elle vise. La caméra
/// réelle elle-même ne peut pas porter le plan proche : au repos, son œil est déjà DANS la
/// profondeur du socle sur un clip large (1,22 u devant un 21:9, le socle en fait 1,30). C'est
/// donc l'œil du modèle qui avance du même travelling qu'elle.
pub(crate) fn device_near_plane(camera_dist: f32, half: [f32; 2]) -> f32 {
    let rest = crate::regions::PERSPECTIVE_FACTOR * 2.0 * half[0].min(half[1]);
    DEV_NEAR * DEV_EYE_MIN * camera_dist / rest.max(1e-4)
}

/// L'identifiant que le shader lit dans `color.r` (mode 17).
pub(crate) fn device_kind_id(kind: crate::scene::SceneFrame) -> f32 {
    use crate::scene::SceneFrame as F;
    match kind {
        F::Laptop => 1.0,
        F::Phone => 2.0,
        F::Monitor => 3.0,
        _ => 0.0,
    }
}

/// Le verre noir de la face avant, tel que le mode 17 le rend de face : l'albédo `DEV_GLASS_*`
/// des shaders sous leur lampe (`MODEL_AMBIENT + MODEL_DIFFUSE · n·l`, n = +z au repos). Le verre
/// posé sous le métrage d'un bloc (`FrameGeometry::window_frame_cb`) prolonge ainsi la lunette
/// sans couture. Miroir des trois shaders : teintes et coefficients.
pub(crate) fn device_glass_rgba(dark: bool) -> [f32; 4] {
    const GLASS_LIGHT: [f32; 3] = [0.031, 0.034, 0.040];
    const GLASS_GRAPHITE: [f32; 3] = [0.043, 0.047, 0.055];
    const MODEL_AMBIENT: f32 = 0.36;
    const MODEL_DIFFUSE: f32 = 0.75;
    let lit = MODEL_AMBIENT + MODEL_DIFFUSE * MODEL_LIGHT[2];
    let [r, g, b] = if dark { GLASS_GRAPHITE } else { GLASS_LIGHT };
    [r * lit, g * lit, b * lit, 1.0]
}

/// Les huit coins d'une boîte alignée.
fn box_corners(lo: [f32; 3], hi: [f32; 3]) -> [[f32; 3]; 8] {
    std::array::from_fn(|i| {
        [
            if i & 1 == 0 { lo[0] } else { hi[0] },
            if i & 2 == 0 { lo[1] } else { hi[1] },
            if i & 4 == 0 { lo[2] } else { hi[2] },
        ]
    })
}

/// La caméra qui voit le plan de l'écran, du point de vue d'un calque lancé de rayons : de quoi
/// projeter n'importe quel point du modèle exactement comme le mode 17 le rend.
///
/// Pendant de `ModelView` (mode 15), en plus simple : l'origine du modèle est le CENTRE du plan,
/// pas un hotspot flottant, donc rien à ancrer. Les quatre coins du plan se projettent ici au bit
/// près là où `rotated_quad_corners_px` les a mis (même rotation, même perspective, même
/// échelle), et sous un appareil le mode 8 passe au warp projectif (`TiltedQuad::projective`) :
/// l'intérieur du plan tombe lui aussi au même pixel que l'ouverture.
#[derive(Clone, Copy, Debug)]
pub(crate) struct DeviceView {
    /// Rotation dessinée du plan, degrés (`TiltedQuad::rot`).
    pub rot: [f32; 3],
    pub perspective: f32,
    /// Translation du plan dans le repère caméra (`TiltedQuad::offset`).
    pub offset: [f32; 2],
    /// L'unité du modèle (l'unité du cadre, `frame_unit_px`) en px du plan.
    pub unit: f32,
    /// Centre du plan en px de sortie.
    pub center: [f32; 2],
    /// Demi-taille de l'écran en unités du modèle : `[s_w, s_h] / 2u`.
    pub half: [f32; 2],
}

impl DeviceView {
    /// Marges du corps en unités du modèle. Celles de `WindowFrame` sont des fractions de la
    /// boîte écran : de sa largeur à gauche et à droite, de sa hauteur en haut et en bas.
    pub(crate) fn body_margins(&self, m: [f32; 4]) -> [f32; 4] {
        let [w, h] = self.half.map(|v| 2.0 * v);
        [m[0] * w, m[1] * h, m[2] * w, m[3] * h]
    }

    /// Centre et demi-taille du corps, en unités du modèle.
    pub(crate) fn body_rect(&self, m: [f32; 4]) -> ([f32; 2], [f32; 2]) {
        let [l, t, r, b] = self.body_margins(m);
        (
            [(r - l) * 0.5, (b - t) * 0.5],
            [self.half[0] + (l + r) * 0.5, self.half[1] + (t + b) * 0.5],
        )
    }

    /// L'œil de l'objectif du PLAN, dans le repère du plan (unités) : `(−offset, P)` du repère
    /// caméra, ramené par la rotation inverse. Le mode 17 le reconstruit de la même façon.
    fn plane_eye(&self) -> [f32; 3] {
        let e = crate::regions::rotate_point_inv(
            [-self.offset[0], -self.offset[1], self.perspective],
            self.rot,
        );
        e.map(|v| v / self.unit)
    }

    /// L'ŒIL DU MODÈLE, dans le repère du plan (unités) : celui du plan, jamais plus bas que la
    /// ligne du centre de l'écran (`y ≤ 0`, y vers le bas), reculé sur sa droite à au moins
    /// `DEV_EYE_MIN`. Miroir de `device_frame` dans les trois shaders.
    ///
    /// Pas plus bas : le socle d'un portable est réglé pour être vu par la TRANCHE depuis la
    /// caméra droite (`device_deck_angle`), son plan passe juste sous cet œil. Un œil plus bas le
    /// voyait par-dessous, et sa face inférieure remontait sur le bas de l'écran — au zoom sur le
    /// bas de l'image, la caméra en orbite vise sous le centre, l'œil du relief plongeait de 35°
    /// sous l'écran et le socle couvrait tout le métrage. Borné ainsi, aucun point du socle ne se
    /// projette sur l'écran, sous aucun angle ni aucun zoom. Au repos et sous les angles fixes,
    /// qui regardent tous d'en haut, rien ne change.
    pub(crate) fn model_eye(&self) -> [f32; 3] {
        let mut e = self.plane_eye();
        e[1] = e[1].min(0.0);
        let len = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt().max(1e-3);
        e.map(|v| v * (DEV_EYE_MIN / len).max(1.0))
    }

    /// La hauteur du plan proche devant l'écran (unités), cf. `device_near_plane` : la distance de
    /// la caméra réelle au point qu'elle vise, le long de son axe.
    pub(crate) fn near_plane(&self) -> f32 {
        let e = self.plane_eye();
        let axis = crate::regions::rotate_point_inv([0.0, 0.0, -1.0], self.rot);
        device_near_plane(e[2] / (-axis[2]).max(1e-3), self.half)
    }

    /// Point du modèle (unités) → px de sortie, exactement comme le mode 17 le rend.
    ///
    /// Le relief est vu de l'ŒIL DU MODÈLE (`model_eye`). Le point est d'abord ramené sur le plan
    /// le long de la droite qui le joint à cet œil, puis projeté par l'objectif du plan — celui qui
    /// dessine le métrage. Sur le plan, les deux coïncident : la face écran reste au pixel près sur
    /// l'image.
    pub(crate) fn project(&self, p: [f32; 3]) -> Option<[f32; 2]> {
        let eye = self.model_eye();
        let dz = eye[2] - p[2];
        if !(dz > 1e-4) {
            return None;
        }
        let k = eye[2] / dz;
        let q = [eye[0] + (p[0] - eye[0]) * k, eye[1] + (p[1] - eye[1]) * k];
        let w = crate::regions::rotate_point([q[0] * self.unit, q[1] * self.unit, 0.0], self.rot);
        let d = self.perspective - w[2];
        if !(d > 1e-3) {
            return None;
        }
        let f = self.perspective / d;
        Some([
            self.center[0] + (w[0] + self.offset[0]) * f,
            self.center[1] + (w[1] + self.offset[1]) * f,
        ])
    }

    /// Les boîtes alignées qui contiennent le modèle, en unités du modèle : le corps, plus le
    /// socle du portable (dans SON repère, charnière comprise) ou le pied du moniteur. Miroir
    /// exact de `sd_device` dans les trois shaders — ce qui n'est pas ici sort de la boîte de
    /// dessin et se fait couper.
    ///
    /// `deck_angle` est l'angle du socle du portable depuis le plan (`device_deck_angle`), tiré de
    /// la caméra droite ; ignoré par les deux autres appareils.
    pub(crate) fn model_points(
        &self,
        kind: crate::scene::SceneFrame,
        c: [f32; 2],
        h: [f32; 2],
        t: f32,
        deck_angle: f32,
    ) -> Vec<[f32; 3]> {
        use crate::scene::SceneFrame as F;
        let mut pts =
            box_corners([c[0] - h[0], c[1] - h[1], -t], [c[0] + h[0], c[1] + h[1], 0.0]).to_vec();
        match kind {
            F::Laptop => {
                // Le socle a exactement la largeur de la coque, et commence après le jeu de
                // charnière. Le coin le plus épais est celui de la charnière ; la boîte le prend.
                let hinge = [0.0, c[1] + h[1], -t * 0.5];
                let (ca, sa) = (deck_angle.cos(), deck_angle.sin());
                pts.extend(
                    box_corners(
                        [-h[0], DEV_DECK_GAP, -DEV_DECK_THICK],
                        [h[0], DEV_DECK_GAP + DEV_DECK_LEN, 0.0],
                    )
                    .map(|q| {
                        [
                            hinge[0] + q[0],
                            hinge[1] + q[1] * ca - q[2] * sa,
                            hinge[2] + q[1] * sa + q[2] * ca,
                        ]
                    }),
                );
            }
            F::Monitor => {
                let y0 = c[1] + h[1];
                let z0 = -t * 0.5;
                pts.extend(box_corners(
                    [-DEV_NECK_W, y0 - 0.01, z0 - DEV_STAND_Z],
                    [DEV_NECK_W, y0 + DEV_NECK_LEN, z0],
                ));
                pts.extend(box_corners(
                    [-DEV_FOOT_W, y0 + DEV_NECK_LEN - 0.01, z0 - DEV_FOOT_Z],
                    [DEV_FOOT_W, y0 + DEV_NECK_LEN + DEV_FOOT_H, z0],
                ));
            }
            _ => {}
        }
        pts
    }

    /// Boîte de dessin (px de sortie, `[x0, y0, x1, y1]`) qui contient tout le modèle. L'ombre
    /// n'y entre pas : `device_shadow_cb` l'élargit de la pénombre et la décale.
    pub(crate) fn footprint(
        &self,
        kind: crate::scene::SceneFrame,
        c: [f32; 2],
        h: [f32; 2],
        t: f32,
        deck_angle: f32,
    ) -> Option<[f32; 4]> {
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for p in self.model_points(kind, c, h, t, deck_angle) {
            let q = self.project(p)?;
            b = [b[0].min(q[0]), b[1].min(q[1]), b[2].max(q[0]), b[3].max(q[1])];
        }
        const PAD_PX: f32 = 2.0;
        Some([b[0] - PAD_PX, b[1] - PAD_PX, b[2] + PAD_PX, b[3] + PAD_PX])
    }
}

/// LE rayon des coins du métrage, en px, pour un rayon demandé `r` (le slider) et un écran
/// `s_px`. Une seule fonction, et tout ce qui trace ce coin la lit : le métrage (modes 0 et 8),
/// l'ouverture des appareils (mode 17, `dst_prev.y`), les coins bas de la fenêtre.
///
/// Bornée à la moitié du petit côté : au-delà, `sd_round_rect` dégénère, et le métrage (qui ne
/// bornait pas) et l'ouverture (qui bornait) traçaient deux coins différents — le coin carré du
/// contenu dépassait de l'arc de la lunette à Roundness élevé. Sans effet en deçà : le rendu
/// d'avant, à l'octet, pour tout rayon réaliste.
pub(crate) fn screen_corner_radius_px(r: f32, s_px: [f32; 2]) -> f32 {
    r.min(0.5 * s_px[0].min(s_px[1])).max(0.0)
}

/// Marges du chrome de fenêtre autour de l'écran `s_px` (px), en fractions de CELUI-CI, pour une
/// unité du cadre `u` (px) : le filet à gauche, à droite et en bas, la barre de titre en haut (cf.
/// `WindowFrame::margins`).
///
/// Le compositeur ne rétrécit jamais la boîte écran qu'il reçoit pour loger le cadre : le cadre
/// pousse vers l'extérieur. C'est le layout de l'app qui lui fait place : le padding se mesure
/// depuis le bord extérieur de tout ce que le cadre dessine (`computeCompositeLayout`), si bien
/// qu'au repos il ne sort jamais du canvas, et c'est l'ensemble qui est centré.
pub(crate) fn window_frame_margins(s_px: [f32; 2], u: f32) -> [f32; 4] {
    let (bar, line) = (WINDOW_FRAME_BAR_FRAC * u, WINDOW_FRAME_LINE_FRAC * u);
    let (sw, sh) = (s_px[0].max(1.0), s_px[1].max(1.0));
    [line / sw, bar / sh, line / sw, line / sh]
}

/// Marges du CORPS d'un appareil autour de l'écran `s_px` (px), en fractions de celui-ci, pour une
/// unité du cadre `u` (px) (cf. `WindowFrame::margins`). Même principe que `window_frame_margins` :
/// l'écran garde sa taille, l'appareil déborde. Le socle et le pied n'y entrent pas : ils sortent
/// du plan, et le calque du mode 17 les cadre lui-même (`DeviceView::footprint`), ombre comprise
/// (`device_shadow_cb`).
pub(crate) fn device_frame_margins(kind: crate::scene::SceneFrame, s_px: [f32; 2], u: f32) -> [f32; 4] {
    let (sw, sh) = (s_px[0].max(1.0), s_px[1].max(1.0));
    let [l, t, r, b] = device_body_margins(kind).map(|m| m * u);
    [l / sw, t / sh, r / sw, b / sh]
}
