import * as THREE from 'three/webgpu'
import type { RAPIER, RapierModule } from '../physics/rapier'
import type { Vec3 } from './BuildGrid'
import type { ModelElement } from './pieceModel'
import type { BoxShape, PieceShape, PlanPoint, PrismShape } from './PieceShapes'

/** Rang de pose de chaque élément (voir `pieceMaterials.ts`). */
export const ORDER_ATTRIBUTE = 'order'

type Quad = readonly [Vec3, Vec3, Vec3, Vec3]

/** Sommets accumulés avant de former une `BufferGeometry` (faces planes, sans index). */
class GeometryWriter {
  private readonly positions: number[] = []
  private readonly uvs: number[] = []
  private readonly colors: number[] = []
  private readonly orders: number[] = []
  private readonly color = new THREE.Color()
  private order = 0
  private readonly a = new THREE.Vector3()
  private readonly b = new THREE.Vector3()
  private readonly c = new THREE.Vector3()

  /** Teinte et rang de pose des éléments suivants. */
  setElement(color: string, order: number) {
    this.color.set(color)
    this.order = order
  }

  /** Triangle orienté pour que sa face visible s'éloigne de `inside`. */
  triangle(points: readonly [Vec3, Vec3, Vec3], inside: Vec3, uvs: readonly [PlanPoint, PlanPoint, PlanPoint] = NO_UVS) {
    this.a.copy(points[0])
    this.b.copy(points[1]).sub(this.a)
    this.c.copy(points[2]).sub(this.a)
    const normal = this.b.cross(this.c)
    const outward = normal.dot(this.a.sub(inside)) >= 0
    for (const i of outward ? [0, 1, 2] as const : [0, 2, 1] as const) {
      const { x, y, z } = points[i]
      this.positions.push(x, y, z)
      this.uvs.push(...uvs[i])
      this.colors.push(this.color.r, this.color.g, this.color.b)
      this.orders.push(this.order)
    }
  }

  quad([a, b, c, d]: Quad, inside: Vec3, uvs?: readonly [PlanPoint, PlanPoint, PlanPoint, PlanPoint]) {
    this.triangle([a, b, c], inside, uvs && [uvs[0], uvs[1], uvs[2]])
    this.triangle([a, c, d], inside, uvs && [uvs[0], uvs[2], uvs[3]])
  }

  /** Volume entre deux faces convexes parallèles. */
  prism(front: readonly Vec3[], back: readonly Vec3[], uvs?: readonly PlanPoint[]) {
    const all = [...front, ...back]
    const mean = (axis: 'x' | 'y' | 'z') => all.reduce((sum, p) => sum + p[axis], 0) / all.length
    const inside = { x: mean('x'), y: mean('y'), z: mean('z') }
    for (let i = 1; i < front.length - 1; i++) {
      const faceUvs = uvs && [uvs[0]!, uvs[i]!, uvs[i + 1]!] as const
      this.triangle([front[0]!, front[i]!, front[i + 1]!], inside, faceUvs)
      this.triangle([back[0]!, back[i]!, back[i + 1]!], inside, faceUvs)
    }
    for (let i = 0; i < front.length; i++) {
      const j = (i + 1) % front.length
      this.quad([front[i]!, front[j]!, back[j]!, back[i]!], inside, uvs && [uvs[i]!, uvs[j]!, uvs[j]!, uvs[i]!])
    }
  }

  build() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geometry.setAttribute(ORDER_ATTRIBUTE, new THREE.Float32BufferAttribute(this.orders, 1))
    geometry.computeVertexNormals()
    return geometry
  }
}

const NO_UVS = [[0, 0], [0, 0], [0, 0]] as const

/** Géométrie simple d'une pièce (plan bleu, aperçu), identique à ses collisions. */
export function createShapeGeometry(shapes: readonly PieceShape[]) {
  const writer = new GeometryWriter()
  for (const shape of shapes) {
    const [front, back] = shape.kind === 'box' ? boxFaces(shape) : [shape.face, oppositeFace(shape)]
    writer.prism(front, back)
  }
  return writer.build()
}

/** Géométrie détaillée d'une pièce construite, fusionnée en un seul mesh coloré par sommet. */
export function createModelGeometry(elements: readonly ModelElement[]) {
  const writer = new GeometryWriter()
  for (const { front, back, uvs, color, order } of elements) {
    writer.setElement(color, order)
    writer.prism(front, back, uvs)
  }
  return writer.build()
}

/** Forme de collision correspondant à un volume. */
export function createShapeCollider(rapier: RapierModule, shape: PieceShape): RAPIER.ColliderDesc {
  if (shape.kind === 'box') {
    const { center, size } = shape
    const { x, y, z, w } = boxRotation(shape)
    return rapier.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
      .setTranslation(center.x, center.y, center.z)
      .setRotation({ x, y, z, w })
  }
  const points = [...shape.face, ...oppositeFace(shape)].flatMap(({ x, y, z }) => [x, y, z])
  const hull = rapier.ColliderDesc.convexHull(new Float32Array(points))
  if (!hull) throw new Error('Impossible de créer le collider d\'une pièce')
  return hull
}

function boxRotation(shape: BoxShape) {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(shape.pitch, shape.yaw, 0, 'YXZ'))
}

/** Faces du dessus et du dessous d'une boîte, orientée. */
function boxFaces(shape: BoxShape): [Vec3[], Vec3[]] {
  const { center, size } = shape
  const rotation = boxRotation(shape)
  const face = (sy: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) =>
    new THREE.Vector3((sx! * size.x) / 2, (sy * size.y) / 2, (sz! * size.z) / 2).applyQuaternion(rotation).add(center))
  return [face(1), face(-1)]
}

function oppositeFace({ face, extrude }: PrismShape): Vec3[] {
  return face.map(({ x, y, z }) => ({ x: x + extrude.x, y: y + extrude.y, z: z + extrude.z }))
}
