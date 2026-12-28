/**
 * Constantes de gameplay. Unités : mètres, secondes, radians.
 *
 * Toutes les valeurs "à régler" vivent ici : le reste du moteur ne contient
 * aucun nombre magique. Elles pourront aussi être partagées avec un serveur.
 */
export const CONFIG = {
  /** Fréquence de la simulation (physique + logique), indépendante des FPS. */
  tickRate: 60,
  /** Delta max d'une frame : évite la "spirale de la mort" après une pause. */
  maxFrameDelta: 0.25,

  world: {
    gravity: -30,
    /** Demi-taille du terrain constructible. */
    halfSize: 120,
    /** Altitude sous laquelle le joueur est replacé au point d'apparition. */
    killY: -30,
    /** Rayon autour du spawn sans décor. */
    spawnClearRadius: 14,
    propCount: 90,
  },

  player: {
    radius: 0.42,
    /** Hauteur totale de la capsule (pieds -> tête). */
    height: 1.8,
    crouchHeight: 1.2,
    walkSpeed: 5.6,
    sprintSpeed: 7.6,
    crouchSpeed: 2.9,
    /** Ralentissement quand on vise. */
    aimSpeedFactor: 0.7,
    jumpVelocity: 10.2,
    /** Vitesse initiale d'une glissade (accroupi pendant un sprint) et son amortissement. */
    slideSpeed: 10.5,
    slideDrag: 5.5,
    /** Vitesse sous laquelle la glissade se termine. */
    slideEndSpeed: 4.2,
    slideCooldown: 0.7,
    /** Réactivité au sol (1/s) : très nerveuse, sans être instantanée. */
    groundAcceleration: 22,
    /** Réactivité du contrôle en l'air (1/s). */
    airAcceleration: 8,
    /** Appui vertical au sol. Presque nul : l'aimantation au sol suffit, et plus fort il fait déraper en pente. */
    groundStickVelocity: -0.05,
    maxFallSpeed: 48,
    /** Vitesse d'impact à partir de laquelle une chute blesse (environ 3 étages). */
    safeFallSpeed: 27,
    fallDamagePerSpeed: 7,
    /** Délai pendant lequel on peut encore sauter après avoir quitté le sol. */
    coyoteTime: 0.1,
    /** Angle max d'une pente gravissable (les rampes font 39°). */
    maxSlopeDeg: 50,
    /** Angle à partir duquel on glisse quand on est immobile. */
    minSlopeSlideDeg: 55,
    /** Marge de collision du character controller Rapier. */
    controllerOffset: 0.02,
    autostepMaxHeight: 0.45,
    autostepMinWidth: 0.2,
    snapToGroundDistance: 0.4,
    /** Multiplicateur max pour compenser la perte de vitesse en montée. */
    maxSlopeBoost: 2,
    /** Hauteur de la zone de tête (tir à la tête), depuis le sommet de la capsule. */
    headZone: 0.42,
    maxHealth: 100,
    maxShield: 100,
  },

  camera: {
    fov: 75,
    /** Vitesse de transition du zoom de visée (1/s). */
    zoomSpeed: 16,
    near: 0.1,
    far: 500,
    /** Distance derrière le pivot. */
    distance: 2.9,
    /** Distance derrière le pivot en visant. */
    aimDistance: 1.7,
    /** Décalage vers la droite (vue par-dessus l'épaule). */
    shoulderOffset: 0.8,
    /** Hauteur du pivot au-dessus des pieds (niveau des épaules / de la tête). */
    pivotHeight: 1.75,
    /** Hauteur du pivot accroupi, et vitesse de transition. */
    crouchPivotHeight: 1.25,
    crouchSpeed: 12,
    /** Retour du recul des armes (1/s). */
    recoilRecovery: 9,
    /** Distance minimale quand un mur pousse la caméra vers le joueur. */
    minDistance: 0.3,
    /** Écart conservé entre la caméra et un mur. */
    collisionMargin: 0.2,
    /** Vitesse de retour à la distance normale après une collision. */
    recoverSpeed: 6,
    sensitivity: 0.0022,
    minPitch: -1.35,
    maxPitch: 1.35,
    initialPitch: -0.06,
  },

  build: {
    /** Taille d'une case de la grille (largeur d'un mur / sol). */
    tile: 5,
    /** Hauteur d'un étage (hauteur d'un mur). */
    height: 4,
    /** Épaisseur des pièces. */
    thickness: 0.2,
    /** Hauteur de la pyramide d'un toit (pente ~39° : on peut marcher dessus). */
    roofHeight: 2,
    /** Garde-corps au bord des trous d'un sol et des escaliers étroits. */
    railHeight: 1,
    railThickness: 0.16,
    /** Délai entre deux poses quand on maintient le clic (turbo build). */
    turboDelay: 0.08,
    /** Même délai après un repli (la pièce voulue n'avait pas d'appui) : plus long qu'un clic. */
    fallbackDelay: 0.25,
    /**
     * Portée de pose des sols, rampes et toits : à plus de cette distance du bord avant de
     * sa case, le joueur construit dans sa propre case.
     */
    aimReach: 4,
    /**
     * Écart (rad) entre le regard et l'axe de la grille à partir duquel on vise la case en
     * diagonale, depuis le milieu d'une case (~27°).
     */
    diagonalAngle: 0.47,
    /** Variation de ce seuil (rad) d'un bord latéral à l'autre : plus facile près du côté visé. */
    diagonalLean: 0.42,
    /** Angle du regard (rad) au-delà duquel sols et rampes passent à l'étage du dessus. */
    upPitch: 0.6,
    /** Même seuil pour un toit : regarder un peu vers le haut suffit à se couvrir. */
    roofUpPitch: 0.17,
    /** Angle du regard vers le bas (rad) pour construire à l'étage du dessous, dans le vide. */
    downPitch: 0.8,
    /** Portée pour entrer en édition sur une pièce, depuis la tête du joueur. */
    editReach: 7,
    /** Portée pour ouvrir ou fermer une porte, et durée du mouvement (s). */
    doorReach: 3.5,
    doorDuration: 0.16,
    /** Portée max pour supprimer une pièce en construction libre, depuis le joueur. */
    editRange: 12,
    /** Coût d'une pièce, et quantité max transportée par matériau. */
    cost: 10,
    maxResource: 500,
    /** Durée de l'animation d'apparition d'une pièce. */
    popDuration: 0.16,
    /** Effondrement : délai entre deux vagues, et durée maximale de la chute complète (s). */
    collapseStep: 0.09,
    collapseMaxDuration: 1.2,
  },

  combat: {
    /** Portée max d'un rayon de tir. */
    maxRange: 260,
    /** Dégâts max d'un seul coup de fusil à pompe. */
    maxShotDamage: 200,
    /** Dispersion ajoutée en l'air / en courant, réduite accroupi (multiplicateurs). */
    airSpread: 2.2,
    moveSpread: 1.35,
    crouchSpread: 0.75,
    aimSpread: 0.45,
    /** Matériaux récoltés par coup de pioche. */
    harvestAmount: 14,
  },

  match: {
    roundsToWin: 5,
    countdown: 3,
    roundEndDelay: 3.2,
    /** Réapparition des cibles d'entraînement. */
    dummyRespawn: 2,
  },

  hud: {
    /** Intervalle de rafraîchissement du HUD Vue (s). */
    refreshInterval: 0.1,
  },
} as const
