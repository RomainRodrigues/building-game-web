# Build Arena

Un jeu de construction + tir à la 3e personne **dans le navigateur**, projet d'apprentissage
(non publié). Trois modes en solo :

- **Duel 1v1** contre un rival qui construit, édite et se soigne, dans une zone qui
  rétrécit. Premier à 5 manches, trois niveaux.
- **Box Fight** : chacun commence dans sa boîte, à deux cases de l'autre.
- **Construction libre** : tout est illimité, avec des cibles d'entraînement.

## Lancer le jeu

```bash
pnpm install
pnpm dev
```

Puis ouvrir http://localhost:3000, choisir un mode et cliquer sur **Jouer**.

Touches par défaut (positions QWERTY ; le jeu affiche celles de ton clavier). Tout se
change dans **Réglages et touches**.

| Action | QWERTY | AZERTY |
|---|---|---|
| Se déplacer / sauter / sprinter | WASD / Espace / Maj | ZQSD / Espace / Maj |
| S'accroupir, glisser en sprint | F | F |
| Mur / sol / rampe / toit | Z / X / C / V | W / X / C / V |
| Armes / construction | Q | A |
| Tirer, construire (maintenir = turbo) | Clic gauche | Clic gauche |
| Viser, ou changer de matériau | Clic droit | Clic droit |
| Recharger, ou tourner la rampe | R | R |
| Éditer sa pièce visée | G | G |
| Ouvrir ou fermer une porte | E | E |
| Pioche, armes, bouclier | 1 à 6, molette | 1 à 6, molette |
| Supprimer une pièce (construction libre) | T | T |
| Pause | Échap | Échap |

Les boutons latéraux de la souris posent aussi mur et rampe.

Le fonctionnement complet des constructions (grille, emplacements, placement, appuis,
effondrements) est décrit dans [`docs/construction.md`](docs/construction.md), et celui des armes, du
rival et des manches dans [`docs/combat.md`](docs/combat.md).

## Scripts

| Commande | Rôle |
|---|---|
| `pnpm dev` | Serveur de développement (http://localhost:3000) |
| `pnpm lint` / `pnpm lint:fix` | ESLint (+ formatage ESLint Stylistic) |
| `pnpm typecheck` | Vérification TypeScript (app + tests) |
| `pnpm test` / `pnpm test:watch` | Tests unitaires Vitest |
| `pnpm check` | Lint + types + tests (à lancer avant chaque commit) |
| `pnpm build` | Build de production |

La CI GitHub Actions (`.github/workflows/ci.yml`) exécute lint, types, tests et build
sur chaque pull request.

## Stack

- **Nuxt 4** : menu, HUD, pages (le jeu est en `ssr: false`).
- **Three.js `WebGPURenderer`** : WebGPU si dispo, sinon WebGL2 automatiquement.
- **Rapier** (WASM) : physique, collisions, *kinematic character controller*.
- **TypeScript** strict, **ESLint** (`@nuxt/eslint` + Stylistic), **Vitest**, **pnpm**.

## Architecture

```
app/
  pages/                    index (menu), play (jeu, ?mode=duel&bot=normal)
  components/
    GameCanvas.client.vue   pont Vue <-> moteur (crée / détruit le Game)
    GameHud.vue             HUD + menu pause (Vue pur)
    SettingsPanel.vue       réglages et touches
  game/                     moteur 100 % TypeScript, aucune dépendance à Vue
    Game.ts                 relie entrées, simulation, manches et présentation
    Arena.ts                simulation : physique, constructions, personnages, événements
    config.ts               constantes de gameplay
    hud.ts                  contrat de données moteur -> Vue
    core/                   boucle à pas fixe, entrées par actions, touches
    settings/               réglages sauvegardés, noms des touches
    characters/             personnage (déplacement, vie, équipement) et avatar animé
    combat/                 armes, équipement, vie (PURS, testés), tirs
    build/                  grille, appuis, édition, formes, matériaux (PURS, testés), rendu
    ai/Bot.ts               rival
    match/                  manches et modes (PURS, testés)
    player/                 caméra 3e personne
    world/                  ciel, île, décors destructibles, textures procédurales
    fx/, audio/             effets visuels, sons synthétisés
tests/unit/                 tests Vitest de la logique pure
```

Principes :

1. **La boucle de jeu ne passe jamais par la réactivité Vue.** Le moteur pousse un petit
   objet `HudState` ~10 fois/s ; tout le reste vit dans des objets JS classiques.
2. **Simulation à pas fixe** (60 Hz) séparée du rendu (interpolé) : comportement identique
   quel que soit l'écran (60/144 Hz).
3. **Entrées → commande → simulation** (`CharacterCommand`) : joueur et bot produisent le
   même format, celui qu'on enverrait à un serveur en multijoueur.
4. **Logique pure séparée du rendu** (`BuildGrid`, `Structure`, `Loop`, `random`) : testable sans navigateur.
5. **Zéro allocation par tick** dans les chemins chauds (vecteurs et rayons réutilisés),
   et chaque système libère ses ressources GPU dans `dispose()`.

En dev, le jeu est accessible dans la console via `window.__game`.

## Feuille de route

- [x] Phase 0 : Nuxt 4 + Three.js WebGPU + Rapier, boucle de jeu
- [x] Phase 1 : personnage 3e personne, caméra par-dessus l'épaule anti-collision
- [x] Qualité : ESLint, Vitest, CI GitHub Actions
- [x] Phase 3 (base) : mur / sol / rampe sur grille, aperçu, turbo build, destruction
- [x] Intégrité structurelle : pièces obligatoirement reliées au sol, effondrements
- [x] Toit en pyramide
- [x] Édition de pièces (murs, sols, rampes, toits), portes battantes, garde-corps
- [x] Matériaux (bois / pierre / métal) et PV visibles
- [x] Armes, cibles d'entraînement, rival qui construit
- [x] Manches, zone qui rétrécit, réglages
- [x] Avatar animé par le code, sons synthétisés, particules
- [ ] Vrai modèle animé (glTF)
- [ ] Passer à `@dimforge/rapier3d` (vrai fichier `.wasm`, ~30 % plus léger que la version base64)
- [ ] (optionnel) Multijoueur local : serveur Colyseus/WebSocket, testable en 2 onglets
