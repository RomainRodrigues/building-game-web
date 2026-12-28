import * as THREE from 'three/webgpu'

/** Attentes (ms) avant chaque tentative WebGL 2 : le processus graphique du navigateur peut redémarrer. */
const WEBGL_RETRY_DELAYS = [0, 400, 1500] as const

/** Le navigateur ne fournit ni WebGPU ni WebGL 2. */
export class GraphicsUnavailableError extends Error {
  override readonly name = 'GraphicsUnavailableError'

  constructor(readonly reasons: readonly string[]) {
    super('Ce navigateur ne donne pas accès à la 3D (WebGPU et WebGL 2 refusés).')
  }
}

/**
 * Crée le moteur de rendu : WebGPU, sinon WebGL 2.
 *
 * Three.js ne tente WebGL 2 qu'une seule fois et plante si le contexte est refusé. On réessaie
 * donc nous-mêmes, sans anticrénelage si besoin, avant de conclure que la 3D est indisponible.
 */
export async function createRenderer(antialias: boolean): Promise<THREE.WebGPURenderer> {
  const reasons: string[] = []
  try {
    const renderer = new THREE.WebGPURenderer({ antialias })
    await renderer.init()
    return renderer
  }
  catch (error) {
    reasons.push(describe(error))
  }

  for (const delay of WEBGL_RETRY_DELAYS) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
    for (const samples of antialias ? [true, false] : [false]) {
      const canvas = document.createElement('canvas')
      const context = openWebGL2(canvas, samples, reasons)
      if (!context) continue
      try {
        const renderer = new THREE.WebGPURenderer({ canvas, context, antialias: samples, forceWebGL: true })
        await renderer.init()
        return renderer
      }
      catch (error) {
        reasons.push(describe(error))
      }
    }
  }
  throw new GraphicsUnavailableError([...new Set(reasons)])
}

function openWebGL2(canvas: HTMLCanvasElement, antialias: boolean, reasons: string[]) {
  canvas.addEventListener('webglcontextcreationerror', (event) => {
    reasons.push((event as WebGLContextEvent).statusMessage || 'WebGL 2 refusé sans explication')
  }, { once: true })
  // Mêmes attributs que ceux demandés par Three.js.
  return canvas.getContext('webgl2', { antialias, alpha: true, depth: true, stencil: false })
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
