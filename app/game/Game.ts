import * as THREE from 'three/webgpu'
import { createRenderer } from './core/createRenderer'
import RAPIER from '@dimforge/rapier3d-compat'
import { Arena, type ArenaEvent } from './Arena'
import { Bot } from './ai/Bot'
import { Sound } from './audio/Sound'
import { PIECE_TYPES, type PieceSpec, type PieceType } from './build/BuildGrid'
import { EditSystem } from './build/EditSystem'
import { nextMaterial, type MaterialType } from './build/materials'
import type { Character } from './characters/Character'
import { itemDef, type ItemId } from './combat/items'
import { CONFIG } from './config'
import type { Action } from './core/bindings'
import { Input, type InputFrame } from './core/Input'
import { Loop } from './core/Loop'
import { Effects } from './fx/Effects'
import type { HudEvent, HudMatch, HudState } from './hud'
import { Match, type Side } from './match/Match'
import { MODES, stormRadius, type Difficulty, type GameMode, type ModeDef } from './match/modes'
import { ThirdPersonCamera } from './player/ThirdPersonCamera'
import type { Settings } from './settings/settings'

export type { HudEvent, HudState } from './hud'

export interface GameOptions {
  readonly mode: GameMode
  readonly difficulty: Difficulty
  readonly settings: Settings
}

const MAX_PIXEL_RATIO = { low: 1, high: 2 } as const
const PLAYER_ID = 0
const OPPONENT_ID = 1

const PIECE_SELECTION: Partial<Record<Action, PieceType>> = {
  selectWall: 'wall',
  selectFloor: 'floor',
  selectRamp: 'ramp',
  selectRoof: 'roof',
}
const SLOT_SELECTION: readonly Action[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6']

const PLAYER_COLORS = { suit: '#2f7fe6', accent: '#ffc83d', hair: '#5a3522' }
const BOT_COLORS = { suit: '#d8424f', accent: '#2b2f3a', hair: '#e8e2d5' }
const DUMMY_COLORS = { suit: '#e8a33d', accent: '#ffffff', hair: '#c9802a' }
/** Décalages (en cases) des cibles de la construction libre. */
const DUMMY_CELLS = [[-2, 0], [0, 0], [2, 0]] as const

const DEBRIS_COLORS: Readonly<Record<MaterialType, string>> = { wood: '#c98a4b', stone: '#b57560', metal: '#9fb2c4' }
const HIT_COLORS = { shield: '#5fd0ff', health: '#ff5a5a' } as const
const DEATH_CAUSES: Readonly<Record<'fall' | 'storm', string>> = { fall: 'Chute', storm: 'Tempête' }

/** Distance parcourue entre deux bruits de pas (m). */
const FOOTSTEP_LENGTH = 2.3
/** Écart minimal des traits du réticule (px). */
const MIN_CROSSHAIR_GAP = 4

/**
 * Point d'entrée du moteur, totalement indépendant de Vue/Nuxt : le composant
 * crée le jeu, s'abonne au HUD (`onHud`, `onHudEvent`) et appelle `dispose()` en quittant.
 *
 * Il relie les entrées, la simulation (`Arena`), les manches (`Match`), l'adversaire
 * (`Bot`) et la présentation (caméra, sons, effets, HUD).
 *
 * - Un TICK (60/s) : entrées -> commande joueur -> simulation -> construction.
 * - Une FRAME : souris -> interpolation -> caméra -> rendu.
 */
export class Game {
  onHud?: (state: HudState) => void
  onHudEvent?: (event: HudEvent) => void

  private readonly scene = new THREE.Scene()
  private readonly physics: RAPIER.World
  private readonly loop: Loop
  private readonly input: Input
  private readonly arena: Arena
  private readonly player: Character
  private readonly opponent: Character | null = null
  private readonly dummies: { readonly character: Character, respawnIn: number }[] = []
  private readonly bot: Bot | null = null
  private readonly match: Match | null = null
  private readonly cam: ThirdPersonCamera
  private readonly edit: EditSystem
  private readonly effects: Effects
  private readonly sound: Sound
  private readonly resizeObserver: ResizeObserver
  private readonly mode: ModeDef
  private settings: Settings

  private readonly head = new THREE.Vector3()
  private readonly toHead = new THREE.Vector3()
  private readonly sight = new THREE.Vector3()
  private readonly muzzle = new THREE.Vector3()
  private readonly projected = new THREE.Vector3()

  /** Pièce en main, ou `null` en mode combat. */
  private piece: PieceType | null = null
  private lastPiece: PieceType = 'wall'
  private material: MaterialType = 'wood'
  private rampRotation = 0
  private turboCooldown = 0
  /** Le clic maintenu a servi à éditer : il ne pose rien tant qu'il n'est pas relâché. */
  private fireSpent = false
  private readonly footsteps = new Map<Character, number>()

  private hudElapsed = 0
  private framesSinceHud = 0
  private fps = 0

  /** Initialise les modules asynchrones (WASM Rapier, GPU) puis crée le jeu. */
  static async create(container: HTMLElement, options: GameOptions) {
    await RAPIER.init()
    const renderer = await createRenderer(options.settings.quality === 'high')
    return new Game(container, renderer, options)
  }

  private constructor(
    private readonly container: HTMLElement,
    private readonly renderer: THREE.WebGPURenderer,
    private readonly options: GameOptions,
  ) {
    this.settings = options.settings
    this.mode = MODES[options.mode]
    const { quality } = options.settings
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO[quality]))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.toneMapping = THREE.NeutralToneMapping
    container.appendChild(renderer.domElement)

    this.physics = new RAPIER.World({ x: 0, y: CONFIG.world.gravity, z: 0 })
    this.physics.timestep = 1 / CONFIG.tickRate

    const spawn = cellCenter(this.mode.playerCell)
    const opponentSpawn = cellCenter(this.mode.opponentCell)
    this.arena = new Arena(this.scene, RAPIER, this.physics, [spawn, opponentSpawn], quality)
    this.arena.onEvent = (event) => this.handleArenaEvent(event)
    const { infinite } = this.mode
    this.player = this.arena.addCharacter({ id: PLAYER_ID, name: 'Toi', colors: PLAYER_COLORS, infinite }, spawn)

    if (options.mode === 'freebuild') {
      DUMMY_CELLS.forEach(([dx, dz], i) => {
        const [cx, cz] = this.mode.opponentCell
        const character = this.arena.addCharacter(
          { id: OPPONENT_ID + i, name: 'Cible', colors: DUMMY_COLORS, infinite: true },
          cellCenter([cx + dx, cz + dz]),
        )
        character.command.yaw = Math.PI
        this.dummies.push({ character, respawnIn: 0 })
      })
    }
    else {
      this.opponent = this.arena.addCharacter({ id: OPPONENT_ID, name: 'Rival', colors: BOT_COLORS, infinite: false }, opponentSpawn)
      this.bot = new Bot(this.opponent, this.player, this.arena, options.difficulty)
      this.match = new Match()
    }

    this.cam = new ThirdPersonCamera(RAPIER, this.physics)
    this.cam.fov = this.settings.fov
    this.edit = new EditSystem(this.scene, this.arena.build)
    this.effects = new Effects(this.scene)
    this.sound = new Sound(this.settings.volume)

    this.input = new Input(renderer.domElement, this.settings.bindings)
    this.input.onLockChange = (locked) => {
      // Mettre le jeu en pause (Échap) annule l'édition en cours.
      if (!locked) this.edit.cancel()
      this.emitHud()
    }

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()

    this.startRound()
    this.loop = new Loop({
      tickRate: CONFIG.tickRate,
      maxFrameDelta: CONFIG.maxFrameDelta,
      update: (dt) => this.update(dt),
      render: (alpha, frameDt) => this.render(alpha, frameDt),
    })
  }

  get backend(): HudState['backend'] {
    const backend = this.renderer.backend as { isWebGPUBackend?: boolean }
    return backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'
  }

  start() {
    this.loop.start()
    this.emitHud()
  }

  /** Verrouille la souris (doit être appelé depuis un geste utilisateur). */
  lock() {
    this.sound.unlock()
    this.input.requestLock()
  }

  /** Recommence la partie, ou efface tout en construction libre. */
  restart() {
    this.match?.restart()
    this.startRound()
    this.emitHud()
  }

  applySettings(settings: Settings) {
    this.settings = settings
    this.cam.fov = settings.fov
    this.sound.setVolume(settings.volume)
    this.input.setBindings(settings.bindings)
  }

  dispose() {
    this.loop.stop()
    this.resizeObserver.disconnect()
    this.input.dispose()
    this.edit.dispose()
    this.effects.dispose()
    this.sound.dispose()
    this.arena.dispose()
    this.physics.free()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  // ------------------------------------------------------------- simulation

  private update(dt: number) {
    const frame = this.input.pollFrame()
    // En solo, relâcher la souris (Échap) met la partie en pause.
    if (!this.input.locked) return

    this.updateMatch(dt)
    this.readCommand(frame)
    if (!this.arena.frozen) this.bot?.update(dt)
    this.arena.update(dt)
    this.updateDummies(dt)
    this.updateFootsteps()

    if (!this.player.alive || this.arena.frozen) {
      this.edit.cancel()
      this.arena.build.hidePreview()
      if (this.arena.frozen) this.updateSelection(frame)
      return
    }
    if (this.edit.active) this.updateEditing(frame)
    else {
      this.updateSelection(frame)
      if (frame.pressed.has('door')) this.useDoor()
      if (!(frame.pressed.has('edit') && this.beginEdit())) this.updateBuilding(frame, dt)
    }
  }

  private updateMatch(dt: number) {
    const { match, arena } = this
    if (!match) return
    const event = match.update(dt)
    if (event === 'countdownTick') this.sound.ui('tick')
    else if (event === 'roundStart') this.sound.ui('go')
    else if (event === 'nextRound') this.startRound()
    else if (event === 'matchEnd') this.sound.ui(match.winner === 'player' ? 'win' : 'lose')
    arena.frozen = match.phase === 'countdown' || match.phase === 'matchEnd'
    const { storm } = this.mode
    if (storm) arena.setStorm(storm, stormRadius(storm, match.elapsed))
  }

  private startRound() {
    this.edit.cancel()
    this.arena.reset(this.mode.startResources)
    if (this.mode.startBoxed) for (const character of this.arena.characters) this.arena.boxIn(character)
    this.piece = null
    this.rampRotation = 0
    this.cam.look(0, CONFIG.camera.initialPitch)
    this.bot?.reset()
    if (this.opponent) {
      this.opponent.command.yaw = Math.PI
      this.opponent.command.pitch = 0
    }
  }

  private readCommand({ pressed }: InputFrame) {
    const { input, player, cam } = this
    const { command } = player
    const combat = this.piece === null && !this.edit.active
    const armed = player.arsenal.def.kind === 'gun'
    command.forward = input.axis('backward', 'forward')
    command.right = input.axis('left', 'right')
    command.jump = input.isHeld('jump')
    command.sprint = input.isHeld('sprint')
    command.crouch = input.isHeld('crouch')
    command.aim = combat && armed && input.isHeld('aim')
    command.fire = combat && input.isHeld('fire')
    command.firePressed = combat && pressed.has('fire')
    command.reload = combat && pressed.has('reload')
    command.yaw = cam.yaw
    command.pitch = cam.pitch
    player.building = !combat
    player.aimOrigin.copy(cam.camera.position)
    cam.forward(player.aimDirection)
  }

  /** Bascule entre armes et constructions : choisir l'un quitte l'autre. */
  private updateSelection({ pressed, wheel }: InputFrame) {
    const { arsenal } = this.player
    SLOT_SELECTION.forEach((action, slot) => {
      if (!pressed.has(action)) return
      arsenal.select(slot)
      this.setPiece(null)
    })
    for (const action of pressed) {
      const piece = PIECE_SELECTION[action]
      if (piece) this.setPiece(piece)
    }
    if (pressed.has('toggleBuild')) this.setPiece(this.piece ? null : this.lastPiece)

    if (wheel === 0) return
    if (!this.piece) arsenal.cycle(wheel)
    else {
      const count = PIECE_TYPES.length
      this.setPiece(PIECE_TYPES[(((PIECE_TYPES.indexOf(this.piece) + wheel) % count) + count) % count]!)
    }
  }

  private setPiece(piece: PieceType | null) {
    if (piece !== this.piece) {
      this.rampRotation = 0
      this.turboCooldown = 0
    }
    if (piece) {
      this.lastPiece = piece
      this.player.arsenal.interrupt()
    }
    this.piece = piece
    this.player.building = piece !== null
  }

  private updateBuilding({ pressed }: InputFrame, dt: number) {
    const { player, arena, cam } = this
    if (this.piece && pressed.has('aim')) this.material = nextMaterial(this.material)
    if (this.piece && pressed.has('reload')) this.rampRotation = (this.rampRotation + 1) % 4

    const affordable = player.resources.firstAffordable(this.material) !== null
    arena.build.updatePreview(
      this.piece,
      { feet: player.feet, yaw: cam.yaw, pitch: cam.pitch, clearance: this.buildClearance(), rotation: this.rampRotation },
      affordable,
    )

    // Clic = une pièce ; clic maintenu = une pièce toutes les `turboDelay` secondes.
    this.turboCooldown -= dt
    if (!this.input.isHeld('fire')) this.fireSpent = false
    const preview = arena.build.preview
    const repeats = this.input.isHeld('fire') && !this.fireSpent && this.turboCooldown <= 0 && !preview?.singleClick
    const wantsPlace = pressed.has('fire') || repeats
    if (this.piece && wantsPlace && preview?.valid && arena.buildFor(player, preview.spec, this.material)) {
      // Un repli porte la pièce voulue : un simple clic ne doit pas poser les deux. Sauf pour un
      // mur, où l'on regarde déjà vers le haut : les « 90 » enchaînent les deux étages.
      const { turboDelay, fallbackDelay } = CONFIG.build
      this.turboCooldown = preview.isFallback && this.piece !== 'wall' ? fallbackDelay : turboDelay
      arena.build.hidePreview()
    }

    if (this.mode.infinite && pressed.has('destroy')) {
      const piece = this.aimedPiece(CONFIG.build.editRange)
      if (piece) arena.build.destroy(piece.spec.key)
    }
  }

  /** Entre en édition sur la pièce visée, à portée, si elle nous appartient. */
  private beginEdit() {
    const { player, arena } = this
    const origin = this.sightOrigin()
    const piece = arena.build.editableAlongRay(origin, player.aimDirection, CONFIG.build.editReach, player.id)
    if (!piece) return false
    this.edit.begin(piece, origin, player.aimDirection)
    this.player.arsenal.interrupt()
    this.arena.build.hidePreview()
    this.sound.ui('edit')
    this.emitHud()
    return true
  }

  /** Porte sous le réticule, sinon celle qui est droit devant le personnage. */
  private aimedDoor() {
    const { build } = this.arena
    const { aimDirection } = this.player
    const { doorReach } = CONFIG.build
    return build.doorAlongRay(this.sightOrigin(), aimDirection, doorReach) ?? build.doorAlongRay(this.headPosition(), aimDirection, doorReach)
  }

  private useDoor() {
    const door = this.aimedDoor()
    if (door) this.arena.useDoor(this.player, door.spec.key)
  }

  /** Mode édition : sélection, validation, réinitialisation, annulation. */
  private updateEditing({ pressed }: InputFrame) {
    const { edit, arena } = this
    const piece = edit.pieceKey ? arena.build.getPiece(edit.pieceKey) : null
    const maxDistance = CONFIG.build.editReach + CONFIG.build.tile
    const switches = [...pressed].some((action) => PIECE_SELECTION[action] || SLOT_SELECTION.includes(action))

    if (this.input.isHeld('fire')) this.fireSpent = true

    if (!piece || piece.doomed || this.distanceToHead(piece.spec) > maxDistance) edit.cancel()
    else if (switches) {
      // Choisir une arme ou une pièce quitte l'édition (sans la valider).
      edit.cancel()
      this.updateSelection({ pressed, wheel: 0 })
    }
    else {
      const step = edit.update(
        this.sightOrigin(),
        this.player.aimDirection,
        // Une fois la pièce ouverte, toute sa grille est accessible, même son bord éloigné.
        maxDistance,
        pressed.has('fire'),
        this.input.isHeld('fire'),
      )
      if (step === 'changed') this.sound.ui('edit')
      if (pressed.has('reload') && edit.rotate()) this.sound.ui('edit')
      if (pressed.has('aim')) {
        edit.reset()
        this.sound.ui('edit')
      }
      // Le geste de ce tick est pris en compte AVANT la validation, même très rapide.
      const finished = step === 'released' || pressed.has('aim')
      if (pressed.has('edit') || (finished && this.settings.confirmEditOnRelease && edit.valid)) this.confirmEdit()
    }
    if (!edit.active) this.emitHud()
  }

  private confirmEdit() {
    const result = this.edit.confirm()
    if (!result) return
    this.arena.editPiece(result.key, result.edit)
    this.sound.ui('editConfirm')
  }

  private aimedPiece(reach: number) {
    return this.arena.build.pieceAlongRay(this.sightOrigin(), this.player.aimDirection, reach)
  }

  private distanceToHead({ x, y, z }: PieceSpec) {
    const head = this.headPosition()
    return Math.hypot(x - head.x, y - head.y, z - head.z)
  }

  /**
   * Point de la ligne de visée à hauteur de la tête du joueur : on ne vise jamais une
   * pièce située entre la caméra et lui.
   */
  private sightOrigin() {
    const { position } = this.cam.camera
    const { aimDirection } = this.player
    const ahead = Math.max(0, this.toHead.subVectors(this.headPosition(), position).dot(aimDirection))
    return this.sight.copy(position).addScaledVector(aimDirection, ahead)
  }

  /** Position de la tête (pivot de la caméra), dans un vecteur réutilisé. */
  private headPosition() {
    const { x, y, z } = this.player.feet
    return this.head.set(x, y + CONFIG.camera.pivotHeight, z)
  }

  /**
   * Distance libre devant le joueur, dans le sens du regard. Mesurée depuis sa tête et non
   * depuis la caméra : décalée à l'épaule, elle verrait à côté du mur qui est devant lui.
   */
  private buildClearance() {
    return this.arena.build.clearance(this.headPosition(), this.player.aimDirection, CONFIG.build.editReach)
  }

  private updateDummies(dt: number) {
    for (const dummy of this.dummies) {
      if (dummy.character.alive) continue
      dummy.respawnIn -= dt
      if (dummy.respawnIn <= 0) dummy.character.respawn(0)
    }
    // En construction libre, le joueur réapparaît sans perdre ses constructions.
    if (!this.match && !this.player.alive) this.player.respawn(this.mode.startResources)
  }

  private updateFootsteps() {
    for (const character of this.arena.characters) {
      const { motor, feet, alive } = character
      if (!alive || !motor.grounded || motor.crouched) continue
      const walked = (this.footsteps.get(character) ?? 0) + motor.horizontalSpeed / CONFIG.tickRate
      if (walked >= FOOTSTEP_LENGTH) this.sound.footstep(feet)
      this.footsteps.set(character, walked % FOOTSTEP_LENGTH)
    }
  }

  // ----------------------------------------------------------- présentation

  private handleArenaEvent(event: ArenaEvent) {
    const { sound, effects, player } = this
    switch (event.type) {
      case 'shot': {
        const { shooter, item } = event
        const def = itemDef(item)
        sound.gunshot(item, shooter.feet)
        shooter.avatar.kick(1)
        effects.muzzleFlash(shooter.avatar.muzzle(this.muzzle))
        if (shooter === player && def.kind === 'gun') this.cam.kick(def.recoil)
        break
      }
      case 'trace':
        // `muzzle` a été calculé par l'événement `shot` qui précède toujours.
        effects.tracer(this.muzzle, event.end)
        break
      case 'swing':
        sound.swing(event.shooter.feet)
        event.shooter.avatar.startSwing()
        break
      case 'reload':
        sound.reload(event.character.feet)
        break
      case 'consumed':
        sound.drink(event.character.feet)
        break
      case 'jump':
        sound.jump(event.character.feet)
        break
      case 'empty':
        if (event.character === player) sound.ui('empty')
        break
      case 'characterHit':
        this.presentHit(event)
        break
      case 'solidHit': {
        const { target, point, shooter, harvested } = event
        const material = target.kind === 'piece' ? target.piece.material : target.prop.material
        sound.impact(material, point)
        effects.burst(point, DEBRIS_COLORS[material], 5, 2.6, 0.09)
        if (target.kind === 'prop' && event.destroyed) {
          sound.shatter(material, point)
          effects.burst(point, DEBRIS_COLORS[material], 26, 4, 0.24, 0.8)
        }
        if (shooter === player && harvested > 0) this.onHudEvent?.({ type: 'harvest', material, amount: harvested })
        break
      }
      case 'placed':
        sound.place(event.material, event.spec)
        break
      case 'door':
        sound.door(event.material, event.spec, event.open)
        break
      case 'pieceRemoved': {
        const { spec, material } = event.piece
        sound.shatter(material, spec)
        effects.burst(this.muzzle.set(spec.x, spec.y, spec.z), DEBRIS_COLORS[material], 14, 3.2, 0.26, 1.5)
        break
      }
    }
  }

  private presentHit({ shooter, victim, result, head, point, cause }: Extract<ArenaEvent, { type: 'characterHit' }>) {
    const { sound, player, effects } = this
    if (shooter) effects.burst(point, result.shieldHit ? HIT_COLORS.shield : HIT_COLORS.health, 7, 2.4, 0.07)
    if (shooter === player && result.dealt > 0) {
      sound.ui(result.killed ? 'kill' : result.shieldBroken ? 'shieldBreak' : head ? 'headshot' : 'hit')
      this.projected.copy(point).project(this.cam.camera)
      this.onHudEvent?.({
        type: 'hit',
        amount: result.dealt,
        head,
        shield: result.shieldHit,
        killed: result.killed,
        x: (this.projected.x + 1) / 2,
        y: (1 - this.projected.y) / 2,
      })
    }
    if (victim === player) {
      sound.ui('hurt')
      this.onHudEvent?.({ type: 'hurt', angle: shooter ? this.angleTo(shooter) : null })
    }
    if (victim === this.opponent && shooter) this.bot?.onDamaged(result.dealt)
    if (result.killed) this.handleDeath(victim, shooter, cause)
  }

  private handleDeath(victim: Character, killer: Character | null, cause: ItemId | 'fall' | 'storm') {
    const weapon = cause === 'fall' || cause === 'storm' ? DEATH_CAUSES[cause] : itemDef(cause).label
    this.onHudEvent?.({ type: 'kill', killer: killer?.name ?? null, victim: victim.name, weapon })
    const dummy = this.dummies.find(({ character }) => character === victim)
    if (dummy) dummy.respawnIn = CONFIG.match.dummyRespawn
    const winner: Side = victim === this.player ? 'opponent' : 'player'
    this.match?.endRound(winner)
  }

  /** Direction d'un personnage par rapport au regard (0 = devant, positif = à droite). */
  private angleTo({ feet }: Character) {
    const angle = this.cam.yaw - Math.atan2(-(feet.x - this.player.feet.x), -(feet.z - this.player.feet.z))
    return Math.atan2(Math.sin(angle), Math.cos(angle))
  }

  private render(alpha: number, frameDt: number) {
    const paused = !this.input.locked
    // La souris est appliquée à chaque frame (pas à chaque tick) pour une visée réactive.
    const look = this.input.consumeLook()
    this.cam.rotate(look.x, look.y, this.lookSensitivity())
    // La visée affichée suit la souris sans attendre le prochain tick.
    this.player.command.yaw = this.cam.yaw
    this.player.command.pitch = this.cam.pitch

    const animationDt = paused ? 0 : frameDt
    this.arena.render(alpha, animationDt)
    this.effects.update(animationDt)
    const { def } = this.player.arsenal
    const { aim } = this.player.command
    const scoped = this.isScoped()
    this.cam.update(this.player.renderFeet, {
      zoom: aim && def.kind === 'gun' ? def.zoom : 1,
      aiming: aim,
      crouched: this.player.motor.crouched,
    }, frameDt)
    // Dans la lunette, son propre personnage gênerait la vue.
    this.player.avatar.root.visible = !scoped
    this.arena.world.render(this.player.renderFeet, animationDt)
    this.sound.setListener({ x: this.player.feet.x, z: this.player.feet.z, yaw: this.cam.yaw })
    this.updateCrosshair()
    this.renderer.render(this.scene, this.cam.camera)

    this.trackFps(frameDt)
  }

  private isScoped() {
    const { def } = this.player.arsenal
    return def.kind === 'gun' && def.scoped && this.player.command.aim && this.player.alive
  }

  private lookSensitivity() {
    const { sensitivity, aimSensitivity, buildSensitivity, editSensitivity } = this.settings
    if (this.edit.active) return sensitivity * editSensitivity
    if (this.piece) return sensitivity * buildSensitivity
    if (this.player.command.aim) return sensitivity * aimSensitivity * this.cam.currentZoom
    return sensitivity
  }

  /**
   * Écart du réticule = dispersion réelle de l'arme, à l'écran. Écrit dans une
   * variable CSS : il change à chaque frame et ne doit pas passer par Vue.
   */
  private updateCrosshair() {
    const { fov } = this.cam.camera
    const pixelsPerUnit = this.container.clientHeight / 2 / Math.tan(THREE.MathUtils.degToRad(fov) / 2)
    const gap = Math.max(MIN_CROSSHAIR_GAP, Math.tan(this.player.spread) * pixelsPerUnit)
    this.container.parentElement?.style.setProperty('--spread', `${gap.toFixed(1)}px`)
  }

  private trackFps(frameDt: number) {
    this.framesSinceHud++
    this.hudElapsed += frameDt
    if (this.hudElapsed < CONFIG.hud.refreshInterval) return
    this.fps = Math.round(this.framesSinceHud / this.hudElapsed)
    this.framesSinceHud = 0
    this.hudElapsed = 0
    this.emitHud()
  }

  private emitHud() {
    const { player, opponent, edit } = this
    const target = this.piece || edit.active ? null : this.aimedPiece(CONFIG.build.editRange)
    const door = edit.active || !player.alive ? null : this.aimedDoor()?.door ?? null
    this.onHud?.({
      mode: this.options.mode,
      locked: this.input.locked,
      health: player.vitals.health,
      shield: player.vitals.shield,
      enemy: opponent && { name: opponent.name, health: opponent.vitals.health, shield: opponent.vitals.shield },
      slots: player.arsenal.slots.map(({ id, ammo, reserve }) => ({ id, ammo, reserve })),
      activeSlot: player.arsenal.active,
      progress: player.arsenal.progress,
      scoped: this.isScoped(),
      piece: this.piece,
      material: this.material,
      resources: { ...player.resources.amounts },
      infinite: this.mode.infinite,
      pieces: this.arena.build.pieceCount,
      target: target && { hp: Math.ceil(target.hp), maxHp: target.maxHp, material: target.material },
      editing: edit.pieceType,
      editValid: edit.valid,
      door: door && (door.state === 'closed' ? 'closed' : 'open'),
      match: this.hudMatch(),
      fps: this.fps,
      backend: this.backend,
    })
  }

  private hudMatch(): HudMatch | null {
    const { match, mode } = this
    if (!match || !mode.storm) return null
    const { delay, duration } = mode.storm
    const moving = match.elapsed > delay
    return {
      phase: match.phase,
      round: match.round,
      countdown: match.countdown,
      score: { ...match.score },
      roundWinner: match.roundWinner,
      stormTimer: Math.max(0, Math.ceil((moving ? delay + duration : delay) - match.elapsed)),
      stormMoving: moving,
      outsideStorm: this.arena.isOutsideStorm(this.player),
    }
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.container
    if (!width || !height) return
    this.renderer.setSize(width, height, false)
    this.cam.resize(width, height)
  }
}

function cellCenter([cx, cz]: readonly [number, number]) {
  const { tile } = CONFIG.build
  return new THREE.Vector3((cx + 0.5) * tile, 0, (cz + 0.5) * tile)
}
