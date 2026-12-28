# Combat, rival et manches

Référence des règles hors construction. **Toute modification de ces règles met ce document à
jour**, avec les tests associés.

| Sujet | Code | Tests |
|---|---|---|
| Armes, dégâts, dispersion | `app/game/combat/items.ts` | `tests/unit/combat.spec.ts` |
| Cadence, munitions, rechargement | `app/game/combat/Arsenal.ts` | `tests/unit/combat.spec.ts` |
| Vie et bouclier | `app/game/combat/Vitals.ts` | `tests/unit/combat.spec.ts` |
| Trajectoire des tirs, pioche | `app/game/combat/Combat.ts` | navigateur |
| Déplacement | `app/game/characters/Motor.ts` | navigateur |
| Rival | `app/game/ai/Bot.ts` | navigateur |
| Manches et modes | `app/game/match/` | `tests/unit/match.spec.ts` |

## 1. Vie, bouclier et dégâts

- 100 PV et 100 de bouclier au départ. Le bouclier encaisse en premier, sauf pour les
  **chutes** et la **zone**, qui touchent directement la vie.
- Une chute blesse à partir d'environ 12 m (`player.safeFallSpeed`).
- Un tir est plafonné à 200 dégâts (`combat.maxShotDamage`).
- Un tir à la tête touche les 42 cm du haut (`player.headZone`).

## 2. Équipement

| Touche | Objet | Dégâts | Tête | Constructions | Chargeur |
|---|---|---|---|---|---|
| 1 | Pioche | 20 | | 55 | |
| 2 | Fusil d'assaut | 32 | × 1,5 | 32 | 30 |
| 3 | Fusil à pompe | 10 × 10 plombs | × 1,75 | 9 par plomb | 5 |
| 4 | Mitraillette | 18 | × 1,5 | 20 | 30 |
| 5 | Sniper | 105 | × 2 | 105 | 1 |
| 6 | Bouclier | +50 en 2 s | | | 3 potions |

- Les dégâts baissent avec la distance, de `falloffStart` à `falloffEnd`.
- La **dispersion** dépend de l'arme, des tirs récents et de la posture : pire en l'air ou en
  courant, meilleure accroupi ou en visant. L'écart du réticule montre la vraie dispersion.
  Le cône du fusil à pompe est fixe. Le sniper n'est précis que dans la lunette.
- Le fusil à pompe se recharge cartouche par cartouche ; tirer interrompt le rechargement.
- Changer d'arme ou construire interrompt un rechargement ou une potion.
- La **pioche** sur un décor donne 14 unités de son matériau : arbres et caisses pour le bois,
  rochers pour la pierre, conteneurs pour le métal. Les décors reviennent à chaque manche.

Un tir part de la caméra pour trouver le point visé, puis des yeux du personnage vers ce
point. On touche ce qu'on vise, mais jamais à travers un mur que seule la caméra contourne.

## 3. Déplacement

Marche 5,6 m/s, sprint 7,6 m/s vers l'avant, accroupi 2,9 m/s, visée à 70 %. S'accroupir en
plein sprint déclenche une **glissade** à 10,5 m/s, qui ralentit jusqu'à 4,2 m/s.

## 4. Le rival

Il suit les mêmes règles que le joueur : mêmes armes, même cadence, matériaux payés, et
édition de ses seules pièces. À chaque tick, il regarde si la vue est dégagée, puis :

1. **se soigne** s'il est à l'abri avec moins de 50 de bouclier ;
2. **s'enferme** dans une boîte après de gros dégâts en peu de temps ;
3. **pose un mur** quand il est touché ou visé ;
4. **monte en rampes** vers une cible plus haute ;
5. **ouvre son mur** en fenêtre ou en porte pour tirer ou sortir, et **pousse les portes**
   fermées sur son chemin, même celles du joueur ;
6. **tire dans les murs adverses** à moins de 14 m pour les percer ;
7. **évite le vide** en prolongeant le sol devant lui ;
8. **revient dans la zone** avant tout autre déplacement.

Le niveau change son temps de réaction, sa précision, ses vitesses de construction et
d'édition, et sa prudence (`SKILLS`).

## 5. Manches et modes

Compte à rebours de 3 s, manche, puis pause de 3,2 s. Le premier à 5 manches gagne. Tout est
remis à neuf entre deux manches. Échap met la partie en pause.

| Mode | Matériaux | Zone |
|---|---|---|
| Duel | 300 de chaque | 60 m, rétrécit à 7 m entre 45 s et 2 min, 5 PV/s |
| Box Fight | 500 de chaque | 19 m, rétrécit à 6 m entre 60 s et 100 s, 8 PV/s |
| Construction libre | illimités | aucune |
