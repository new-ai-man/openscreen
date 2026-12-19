/// La profondeur de champ tourne-t-elle sur le backend CPU (WARP, lavapipe) ? Le seul drapeau
/// partagé qui la coupe là-bas si son coût y devient prohibitif (seuil fixé par la spec :
/// 10 ms/frame). Mesuré (`tests/tilted_depth_of_field.rs`, 1080p iso, trois passes) : WARP
/// +3.8 / +6.3 / +12.2 ms/frame, soit +35 à +45 % ; le matériel +0.04 à +0.08 ms/frame. Médiane
/// sous le seuil : l'effet reste allumé partout, ce drapeau est le levier si ça change.
pub const DOF_ON_CPU_BACKEND: bool = true;
/// Niveaux de la pyramide de profondeur de champ (demi-résolution de la texture décodeur, donc
/// son niveau 0 est le niveau 1 d'une pyramide pleine résolution). Le shader plafonne sa lecture
/// à `DOF_MAX_LOD` (1.5) ; les niveaux au-delà laissent la marge de relever ce plafond sans
/// toucher aux trois backends. Jamais plus que la chaîne complète d'une très petite source.
pub fn dof_pyramid_levels(w: u32, h: u32) -> u32 {
    const DOF_PYRAMID_LEVELS: u32 = 5;
    DOF_PYRAMID_LEVELS.min(32 - w.max(h).max(1).leading_zeros())
}
/// Flou du fond : force 0..1 → (niveaux de la pyramide dual-Kawase, écart par passe), `None`
/// à 0. Le rayon d'un dual-Kawase croît comme `2^niveaux × écart` : on vise un rayon
/// proportionnel à la force et on prend le moins de niveaux qui l'atteint sans écarter les taps
/// au point de dédoubler l'image. 0,5 retombe exactement sur l'ancien interrupteur « Blur BG »
/// (3 niveaux, écart 2,2). Les trois backends lisent ceci, ils floutent donc pareil.
pub fn background_blur_steps(amount: f32) -> Option<(usize, f32)> {
    const RADIUS_AT_FULL: f32 = 2.0 * 8.0 * 2.2;
    if !(amount > 0.001) {
        return None;
    }
    let radius = amount.min(1.0) * RADIUS_AT_FULL;
    let levels: usize = if radius <= 4.0 {
        1
    } else if radius <= 12.0 {
        2
    } else {
        3
    };
    Some((levels, radius / (1 << levels) as f32))
}
