import type RAPIER from '@dimforge/rapier3d-compat'

/** Type du module Rapier (injecté dans les systèmes plutôt qu'importé partout). */
export type RapierModule = typeof RAPIER

export type { RAPIER }

/*
 * Groupes de collision Rapier : 16 bits d'appartenance puis 16 bits de filtre.
 * Le décor et les pièces gardent la valeur par défaut (tous les groupes).
 */
const ALL = 0xffff
const STATIC_BIT = 0x0001
const CHARACTER_BIT = 0x0002
const PASSABLE_BIT = 0x0004

/** À donner aux capsules des personnages. */
export const CHARACTER_GROUPS = ((CHARACTER_BIT << 16) | ALL) >>> 0
/** Filtre de rayon : décor et constructions seulement, jamais les personnages. */
export const STATIC_ONLY = ((ALL << 16) | STATIC_BIT) >>> 0
/** Battant de porte ouvert : il arrête les tirs, mais ni les personnages, ni la vue. */
export const PASSABLE_GROUPS = ((PASSABLE_BIT << 16) | (ALL & ~CHARACTER_BIT)) >>> 0
