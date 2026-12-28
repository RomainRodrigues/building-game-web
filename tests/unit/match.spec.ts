import { describe, expect, it } from 'vitest'
import { CONFIG } from '../../app/game/config'
import { Match, type MatchEvent } from '../../app/game/match/Match'
import { isDifficulty, isGameMode, stormRadius } from '../../app/game/match/modes'

const DT = 1 / 60

/** Avance pendant `seconds` et renvoie les événements rencontrés. */
function run(match: Match, seconds: number) {
  const events: MatchEvent[] = []
  for (let t = 0; t < seconds / DT; t++) {
    const event = match.update(DT)
    if (event) events.push(event)
  }
  return events
}

describe('Match', () => {
  it('commence par un compte à rebours', () => {
    const match = new Match()
    expect(match.countdown).toBe(CONFIG.match.countdown)
    const events = run(match, CONFIG.match.countdown + 0.1)
    expect(events.filter((e) => e === 'countdownTick')).toHaveLength(CONFIG.match.countdown - 1)
    expect(events.at(-1)).toBe('roundStart')
    expect(match.phase).toBe('playing')
  })

  it('ne compte une manche qu\'une fois, même si les deux joueurs meurent', () => {
    const match = new Match()
    run(match, CONFIG.match.countdown + 0.1)
    expect(match.endRound('player')).toBe(true)
    expect(match.endRound('opponent')).toBe(false)
    expect(match.score).toEqual({ player: 1, opponent: 0 })
  })

  it('enchaîne les manches jusqu\'à la victoire, puis peut recommencer', () => {
    const match = new Match()
    for (let round = 1; round <= CONFIG.match.roundsToWin; round++) {
      expect(match.round).toBe(round)
      run(match, CONFIG.match.countdown + 0.1)
      match.endRound('opponent')
      run(match, CONFIG.match.roundEndDelay + 0.1)
    }
    expect(match.phase).toBe('matchEnd')
    expect(match.winner).toBe('opponent')
    match.restart()
    expect(match).toMatchObject({ phase: 'countdown', round: 1, score: { player: 0, opponent: 0 } })
  })
})

describe('modes', () => {
  it('rétrécit la zone après l\'attente, puis la garde stable', () => {
    const plan = { startRadius: 50, endRadius: 10, delay: 20, duration: 40, damagePerSecond: 1 }
    expect(stormRadius(plan, 0)).toBe(50)
    expect(stormRadius(plan, 20)).toBe(50)
    expect(stormRadius(plan, 40)).toBe(30)
    expect(stormRadius(plan, 500)).toBe(10)
  })

  it('valide les paramètres d\'URL', () => {
    expect(isGameMode('duel')).toBe(true)
    expect(isGameMode('toString')).toBe(false)
    expect(isGameMode(undefined)).toBe(false)
    expect(isDifficulty('hard')).toBe(true)
    expect(isDifficulty(['hard'])).toBe(false)
  })
})
