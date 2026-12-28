import * as THREE from 'three/webgpu'
import type { MaterialType } from '../build/materials'
import { createRandom, type Random } from '../utils/random'

type Draw = (ctx: CanvasRenderingContext2D, size: number) => void

/** Crée une texture à partir d'un dessin sur canvas 2D. */
function canvasTexture(size: number, draw: Draw, height = size) {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D non disponible')
  draw(ctx, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** Herbe : une répétition = une case de la grille, délimitée par une ligne discrète. */
export function createGroundTexture() {
  const rng = createRandom(7)
  return canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#6fb84a'
    ctx.fillRect(0, 0, s, s)
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = rng.next() < 0.5 ? 'rgba(150,215,90,0.10)' : 'rgba(40,110,50,0.10)'
      ctx.beginPath()
      ctx.arc(rng.next() * s, rng.next() * s, rng.range(18, 60), 0, Math.PI * 2)
      ctx.fill()
    }
    for (let i = 0; i < 900; i++) {
      ctx.strokeStyle = rng.next() < 0.5 ? 'rgba(190,240,120,0.28)' : 'rgba(35,95,45,0.25)'
      ctx.lineWidth = 2
      const x = rng.next() * s
      const y = rng.next() * s
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + rng.range(-4, 4), y - rng.range(5, 12))
      ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.16)'
    ctx.lineWidth = 4
    ctx.strokeRect(0, 0, s, s)
  })
}

/** Taille de la texture d'UN élément (planche, brique, tôle), étirée sur toute sa longueur. */
const ELEMENT_LENGTH = 512
const ELEMENT_WIDTH = 128

const DRAWINGS: Record<MaterialType, (ctx: CanvasRenderingContext2D, rng: Random) => void> = {
  wood: drawPlank,
  stone: drawBrick,
  metal: drawSheet,
}

/**
 * Textures des éléments de construction, intactes et fissurées. En niveaux de gris : la
 * couleur vient des sommets, pour que deux planches voisines n'aient pas la même teinte.
 */
export function createMaterialTextures() {
  const create = (type: MaterialType) => ({
    intact: elementTexture((ctx) => DRAWINGS[type](ctx, createRandom(42))),
    damaged: elementTexture((ctx) => {
      DRAWINGS[type](ctx, createRandom(42))
      drawCracks(ctx, createRandom(99))
    }),
  })
  return { wood: create('wood'), stone: create('stone'), metal: create('metal') }
}

function elementTexture(draw: (ctx: CanvasRenderingContext2D) => void) {
  return canvasTexture(ELEMENT_LENGTH, draw, ELEMENT_WIDTH)
}

/** Fil du bois dans la longueur, quelques nœuds, arêtes adoucies. */
function drawPlank(ctx: CanvasRenderingContext2D, rng: Random) {
  fillElement(ctx, '#f1f1f1')
  for (let i = 0; i < 26; i++) {
    const y = rng.next() * ELEMENT_WIDTH
    const x = rng.range(-80, ELEMENT_LENGTH * 0.8)
    const length = rng.range(90, 380)
    ctx.strokeStyle = rng.next() < 0.7 ? `rgba(70,40,20,${rng.range(0.08, 0.2)})` : 'rgba(255,255,255,0.4)'
    ctx.lineWidth = rng.range(1, 3.5)
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.bezierCurveTo(x + length * 0.3, y + rng.range(-7, 7), x + length * 0.7, y + rng.range(-7, 7), x + length, y)
    ctx.stroke()
  }
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = 'rgba(70,40,20,0.28)'
    ctx.beginPath()
    ctx.ellipse(rng.range(80, 430), rng.range(35, 95), 11, 6, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  drawBevel(ctx, 0.5, 0.32)
}

/** Grain irrégulier et arêtes usées. */
function drawBrick(ctx: CanvasRenderingContext2D, rng: Random) {
  fillElement(ctx, '#ececec')
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = rng.next() < 0.5 ? 'rgba(60,30,25,0.10)' : 'rgba(255,255,255,0.16)'
    ctx.beginPath()
    ctx.ellipse(rng.next() * ELEMENT_LENGTH, rng.next() * ELEMENT_WIDTH, rng.range(5, 30), rng.range(2, 8), 0, 0, Math.PI * 2)
    ctx.fill()
  }
  drawBevel(ctx, 0.45, 0.35)
}

/** Tôle plane : traces d'usure, bords repliés et rivets dans les coins. */
function drawSheet(ctx: CanvasRenderingContext2D, rng: Random) {
  fillElement(ctx, '#ebebeb')
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = rng.next() < 0.5 ? `rgba(40,55,70,${rng.range(0.04, 0.1)})` : `rgba(255,255,255,${rng.range(0.1, 0.3)})`
    ctx.fillRect(rng.next() * ELEMENT_LENGTH, rng.next() * ELEMENT_WIDTH, rng.range(20, 150), rng.range(1, 4))
  }
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = `rgba(120,80,50,${rng.range(0.05, 0.13)})`
    ctx.beginPath()
    ctx.ellipse(rng.next() * ELEMENT_LENGTH, rng.next() * ELEMENT_WIDTH, rng.range(14, 50), rng.range(4, 14), 0, 0, Math.PI * 2)
    ctx.fill()
  }
  drawBevel(ctx, 0.55, 0.4)
  for (const x of [26, ELEMENT_LENGTH / 2, ELEMENT_LENGTH - 26]) {
    for (const y of [16, ELEMENT_WIDTH - 16]) {
      ctx.fillStyle = 'rgba(35,45,55,0.6)'
      ctx.beginPath()
      ctx.ellipse(x, y, 9, 5, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = 'rgba(255,255,255,0.75)'
      ctx.beginPath()
      ctx.ellipse(x - 2, y - 1.5, 4.5, 2.5, 0, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

function fillElement(ctx: CanvasRenderingContext2D, color: string) {
  ctx.fillStyle = color
  ctx.fillRect(0, 0, ELEMENT_LENGTH, ELEMENT_WIDTH)
}

/** Arête claire en haut, sombre en bas : l'élément paraît biseauté. */
function drawBevel(ctx: CanvasRenderingContext2D, light: number, dark: number) {
  const across = 7
  const along = 4
  ctx.fillStyle = `rgba(255,255,255,${light})`
  ctx.fillRect(0, 0, ELEMENT_LENGTH, across)
  ctx.fillStyle = `rgba(45,22,10,${dark})`
  ctx.fillRect(0, ELEMENT_WIDTH - across, ELEMENT_LENGTH, across)
  ctx.fillRect(0, 0, along, ELEMENT_WIDTH)
  ctx.fillRect(ELEMENT_LENGTH - along, 0, along, ELEMENT_WIDTH)
}

function drawCracks(ctx: CanvasRenderingContext2D, rng: Random) {
  fillElement(ctx, 'rgba(25,12,6,0.25)')
  ctx.lineCap = 'round'
  for (let i = 0; i < 7; i++) {
    let x = rng.next() * ELEMENT_LENGTH
    let y = rng.next() * ELEMENT_WIDTH
    ctx.strokeStyle = 'rgba(15,6,2,0.75)'
    ctx.lineWidth = rng.range(2, 5)
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let k = 0; k < 5; k++) {
      x += rng.range(-45, 45)
      y += rng.range(-22, 22)
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
}

/** Aspect d'une case de la grille d'édition. */
export type EditTileLook = 'kept' | 'removed' | 'invalid' | 'idle'

const EDIT_TILE_SIZE = 256
const EDIT_TILE_LOOKS: Readonly<Record<EditTileLook, { readonly fill: string, readonly border: string, readonly cross: boolean }>> = {
  kept: { fill: 'rgba(27,150,226,0.72)', border: 'rgba(255,255,255,0.95)', cross: false },
  removed: { fill: 'rgba(132,138,146,0.42)', border: 'rgba(235,238,242,0.8)', cross: true },
  invalid: { fill: 'rgba(232,38,56,0.68)', border: 'rgba(255,225,225,0.95)', cross: true },
  idle: { fill: 'rgba(132,138,146,0.22)', border: 'rgba(235,238,242,0.55)', cross: false },
}

/** Case de la grille d'édition : fond translucide, bord blanc, repères d'angle, et croix si elle est retirée. */
export function createEditTileTexture(look: EditTileLook) {
  const { fill, border, cross } = EDIT_TILE_LOOKS[look]
  return canvasTexture(EDIT_TILE_SIZE, (ctx, s) => {
    ctx.fillStyle = fill
    ctx.fillRect(0, 0, s, s)
    ctx.strokeStyle = border
    ctx.lineWidth = 14
    ctx.strokeRect(0, 0, s, s)
    ctx.lineWidth = 5
    const inset = 26
    const mark = 26
    for (const [x, y, dx, dy] of [[inset, inset, 1, 1], [s - inset, inset, -1, 1], [inset, s - inset, 1, -1], [s - inset, s - inset, -1, -1]] as const) {
      ctx.beginPath()
      ctx.moveTo(x + dx * mark, y)
      ctx.lineTo(x, y)
      ctx.lineTo(x, y + dy * mark)
      ctx.stroke()
    }
    if (!cross) return
    ctx.lineWidth = 12
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(s * 0.34, s * 0.34)
    ctx.lineTo(s * 0.66, s * 0.66)
    ctx.moveTo(s * 0.66, s * 0.34)
    ctx.lineTo(s * 0.34, s * 0.66)
    ctx.stroke()
  })
}

/** Dégradé vertical du ciel, plaqué sur un dôme. */
export function createSkyTexture(top: string, middle: string, horizon: string) {
  return canvasTexture(256, (ctx, s) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, s)
    gradient.addColorStop(0, top)
    gradient.addColorStop(0.3, middle)
    gradient.addColorStop(0.5, horizon)
    gradient.addColorStop(1, horizon)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, s, s)
  })
}

/** Voile de la tempête : bandes verticales, plus denses en bas. */
export function createStormTexture() {
  const rng = createRandom(5)
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#5a2fd6'
    ctx.fillRect(0, 0, s, s)
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = rng.next() < 0.5 ? 'rgba(190,120,255,0.20)' : 'rgba(40,20,130,0.22)'
      ctx.fillRect(rng.next() * s, 0, rng.range(3, 16), s)
    }
  })
}
