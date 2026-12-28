/**
 * Intégrité structurelle des constructions : logique PURE (ni Three.js ni Rapier).
 *
 * Deux pièces sont connectées si elles partagent une jointure (voir `Joints.ts`). Règles :
 *  - une pièce posée à l'étage 0 repose sur le terrain : elle est ancrée ;
 *  - une pièce ne peut être posée que si elle est ancrée OU touche une pièce existante
 *    (toutes les pièces existantes étant elles-mêmes reliées au sol) ;
 *  - quand une pièce disparaît ou change de forme, tout ce qui n'est plus relié au sol
 *    s'effondre, par vagues : d'abord ce qui la touchait, puis de voisin en voisin.
 */
import type { PieceSpec } from './BuildGrid'
import { NO_EDIT, type EditCode } from './Edit'
import { jointsOf } from './Joints'

/** Une pièce posée à l'étage 0 repose sur le terrain (plat, en y = 0). */
export function isAnchored(spec: PieceSpec) {
  return spec.level === 0
}

/** Pièce qui ne tient plus, et la vague à laquelle elle tombe (0 = tout de suite). */
export interface Collapse {
  readonly key: string
  readonly wave: number
}

interface Node {
  readonly spec: PieceSpec
  readonly joints: readonly string[]
}

/**
 * Graphe des constructions : pièces reliées par leurs jointures communes.
 * Invariant : toute pièce du graphe est reliée (directement ou non) au terrain.
 */
export class StructureGraph {
  private readonly nodes = new Map<string, Node>()
  private readonly occupants = new Map<string, Set<string>>()

  get size() {
    return this.nodes.size
  }

  has(key: string) {
    return this.nodes.has(key)
  }

  /** Vrai si la pièce tiendrait : ancrée au sol, ou touchant une pièce existante. */
  isSupported(spec: PieceSpec) {
    return isAnchored(spec) || jointsOf(spec).some((joint) => this.occupants.has(joint))
  }

  /** Ajoute une pièce. L'appelant doit avoir vérifié `isSupported` (invariant du graphe). */
  add(spec: PieceSpec, edit: EditCode = NO_EDIT) {
    if (!this.nodes.has(spec.key)) this.attach({ spec, joints: jointsOf(spec, edit) })
  }

  /**
   * Retire une pièce, ainsi que celles qui ne sont plus reliées au terrain. Renvoie ces
   * dernières, dans l'ordre de leur chute.
   */
  remove(key: string): Collapse[] {
    const node = this.nodes.get(key)
    if (!node) return []
    const neighbors = this.neighborsOf(node)
    this.detach(node)
    return this.dropUnsupported([], neighbors)
  }

  /**
   * Une pièce a changé de forme : ses jointures aussi. Renvoie ce qui s'effondre, y compris
   * elle-même si elle ne touche plus rien.
   */
  reshape(key: string, edit: EditCode): Collapse[] {
    const node = this.nodes.get(key)
    if (!node) return []
    const neighbors = this.neighborsOf(node)
    this.detach(node)
    this.attach({ spec: node.spec, joints: jointsOf(node.spec, edit) })
    return this.dropUnsupported([key], neighbors)
  }

  clear() {
    this.nodes.clear()
    this.occupants.clear()
  }

  /** Seules ces pièces peuvent avoir perdu leur appui, et avec elles tout ce qu'elles portent. */
  private dropUnsupported(changed: readonly string[], neighbors: Iterable<string>): Collapse[] {
    const starts = [...changed, ...neighbors]
    const settled = new Set<string>()
    const falling = new Set<string>()
    for (const start of starts) {
      if (settled.has(start)) continue
      const component = this.componentOf(start)
      for (const key of component.keys) {
        settled.add(key)
        if (!component.anchored) falling.add(key)
      }
    }
    if (falling.size === 0) return []

    const waves = new Map<string, number>()
    for (const key of starts) {
      if (falling.has(key) && !waves.has(key)) waves.set(key, changed.includes(key) ? 0 : 1)
    }
    // Une `Map` se parcourt dans l'ordre d'ajout, y compris ce qu'on y ajoute en route.
    for (const [key, wave] of waves) {
      for (const next of this.neighborsOf(this.nodes.get(key)!)) {
        if (!waves.has(next)) waves.set(next, wave + 1)
      }
    }
    for (const key of waves.keys()) this.detach(this.nodes.get(key)!)
    return Array.from(waves, ([key, wave]) => ({ key, wave }))
  }

  private neighborsOf(node: Node) {
    const result = new Set<string>()
    for (const joint of node.joints) {
      for (const other of this.occupants.get(joint) ?? []) {
        if (other !== node.spec.key) result.add(other)
      }
    }
    return result
  }

  /** Toutes les pièces reliées à `start`, et si l'une d'elles touche le terrain. */
  private componentOf(start: string) {
    const keys = new Set<string>([start])
    let anchored = false
    for (const key of keys) {
      const node = this.nodes.get(key)!
      anchored ||= isAnchored(node.spec)
      for (const next of this.neighborsOf(node)) keys.add(next)
    }
    return { keys, anchored }
  }

  private attach(node: Node) {
    this.nodes.set(node.spec.key, node)
    for (const joint of node.joints) {
      const occupants = this.occupants.get(joint)
      if (occupants) occupants.add(node.spec.key)
      else this.occupants.set(joint, new Set([node.spec.key]))
    }
  }

  private detach({ spec, joints }: Node) {
    this.nodes.delete(spec.key)
    for (const joint of joints) {
      const occupants = this.occupants.get(joint)
      occupants?.delete(spec.key)
      if (occupants?.size === 0) this.occupants.delete(joint)
    }
  }
}
