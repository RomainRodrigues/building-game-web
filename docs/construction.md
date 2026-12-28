# Système de construction

Référence complète du fonctionnement des constructions : ce que fait le jeu, et où c'est
codé. **Toute modification des règles de construction doit mettre ce document à jour**,
ainsi que les tests associés.

| Sujet | Code | Tests |
|---|---|---|
| Grille, pièces, emplacements, placement | `app/game/build/BuildGrid.ts` | `tests/unit/BuildGrid.spec.ts` |
| Appuis et effondrements | `app/game/build/Joints.ts`, `Structure.ts` | `tests/unit/Structure.spec.ts` |
| Édition : gestes, plan de dessin | `app/game/build/EditGesture.ts`, `EditSurface.ts` | `tests/unit/EditGesture.spec.ts` |
| Contact des personnages avec une pièce | `app/game/build/PieceSurface.ts` | `tests/unit/PieceSurface.spec.ts` |
| Modèle détaillé (planches, briques, marches) | `app/game/build/pieceModel.ts` | `tests/unit/PieceShapes.spec.ts` |
| Matériaux de rendu, construction progressive | `app/game/build/pieceMaterials.ts` | navigateur |
| Rendu, collisions, visée, portes, pose / destruction | `app/game/build/BuildSystem.ts` | navigateur (voir `CLAUDE.md`) |
| Touches, turbo | `app/game/Game.ts` | navigateur |
| Coût, propriétaire, dégagement des personnages | `app/game/Arena.ts`, `characters/Character.ts` | navigateur |
| Matériaux et points de vie | `app/game/build/materials.ts` | `tests/unit/materials.spec.ts` |
| Édition : grilles, sélections, tracés | `app/game/build/Edit.ts` | `tests/unit/Edit.spec.ts` |
| Forme des pièces (volumes solides) | `app/game/build/PieceShapes.ts` | `tests/unit/PieceShapes.spec.ts` |
| Édition : mode édition, affichage | `app/game/build/EditSystem.ts` | navigateur |
| Valeurs réglables | `app/game/config.ts` (section `build`) | |

## 1. La grille

Le monde est découpé en **cases** de 5 × 5 m (`build.tile`) et en **étages** de 4 m
(`build.height`). Une case est repérée par `(cx, cz)` et un étage par `level` (0 = le sol).

Les directions suivent l'orientation horizontale de la caméra :

| `dir` | Direction | Axe |
|---|---|---|
| 0 | nord | -Z |
| 1 | ouest | -X |
| 2 | sud | +Z |
| 3 | est | +X |

## 2. Les pièces

| Pièce | Touche | Forme | Position |
|---|---|---|---|
| Mur | Z | Plaque verticale 5 × 4 m | Sur un **bord** de case, du bas au haut de l'étage |
| Sol | X | Dalle 5 × 5 m | Sur la **face du bas** de la case, à la hauteur de l'étage |
| Rampe | C | Plan incliné (~39°) | Dans le **volume** de la case, du bas d'un bord au haut du bord opposé |
| Toit | V | Pyramide creuse de 2 m de haut (`build.roofHeight`) | Dans le **volume** de la case, base à la hauteur de l'étage |

Les touches sont celles d'un clavier QWERTY, modifiables dans les réglages. Toutes les
pièces ont 0,2 m d'épaisseur (`build.thickness`). La molette fait défiler les pièces, et
**Q** (A en AZERTY) bascule entre armes et construction.

### 2.1 Matériaux et points de vie

| Matériau | PV d'un mur à la pose | PV d'un mur terminé | Durée de construction |
|---|---|---|---|
| Bois | 90 | 150 | 4 s |
| Pierre | 100 | 300 | 11 s |
| Métal | 110 | 500 | 20 s |

- Une pièce coûte 10 unités (`build.cost`) ; on en porte 500 au plus par matériau. Si le
  matériau choisi manque, le suivant est utilisé.
- Les PV montent régulièrement pendant la construction, même si la pièce est touchée.
- Sols, rampes et toits ont 7 % de PV en moins que les murs.
- Sous la moitié des PV attendus, la pièce paraît fissurée.
- **Clic droit** en construction change de matériau.

## 3. Les emplacements (une pièce par emplacement)

Chaque pièce occupe un **emplacement**, identifié par sa clé (`PieceSpec.key`). Deux pièces
ne peuvent jamais occuper le même emplacement : l'aperçu devient rouge.

| Emplacement | Clé | Pièces |
|---|---|---|
| Bord perpendiculaire à X | `wall:x:<bx>:<étage>:<cz>` | mur |
| Bord perpendiculaire à Z | `wall:z:<cx>:<étage>:<bz>` | mur |
| Face du bas d'une case | `floor:<cx>:<étage>:<cz>` | sol |
| Volume d'une case | `volume:<cx>:<étage>:<cz>` | rampe **ou** toit |

Conséquences :

- Un bord est partagé par les deux cases voisines : on ne peut pas doubler un mur.
- Dans une même case et à un même étage, on peut avoir un sol **et** une rampe, ou un sol
  **et** un toit, mais **jamais une rampe et un toit**, ni deux rampes.
- Le toit d'un étage et la rampe de l'étage du dessous ne se chevauchent pas : ils
  occupent deux emplacements différents.

## 4. Placement : la case du joueur et son regard (`computePlacement`)

Tout part de la **case du joueur** et du **côté qu'il regarde** (quart de tour le plus
proche). Le réticule ne choisit pas une case lointaine : on construit chez soi ou juste devant.

### 4.1 Entrées (`BuildAim`)

- Pieds du joueur, regard horizontal (`yaw`) et vertical (`pitch`).
- `clearance` : distance libre dans le sens du regard, mesurée depuis la **tête** du joueur.
  Depuis la caméra, décalée à l'épaule, on verrait à côté d'un mur placé devant lui.

### 4.2 Case

| Pièce | Règle |
|---|---|
| Mur | Sur le **bord avant de sa case**, où qu'on s'y tienne : tourner sur soi-même construit une boîte. |
| Sol, rampe, toit | Dans la case **de devant** si le bord avant est à moins de 4 m (`build.aimReach`), dans la case **en diagonale** si on regarde vers un coin, sinon dans **sa** case. |
| Rampe | Monte dans le sens du regard, plus un quart de tour par appui sur **R**. Posée depuis une rampe de même sens, elle la **prolonge**, dès que le regard passe par-dessus son sommet. En haut d'une rampe, après avoir tourné, elle reste dans sa case si le bord avant est à plus d'une demi-case (`TURN_REACH`). |
| Toit | Si le volume contient une rampe, il se pose au-dessus d'elle. |

On peut donc construire dans les **8 cases** autour de la sienne, et dans la sienne.

**Une pièce à la fois.** La case visée ne dépend pas de ce qui est déjà posé : si elle est
occupée, rien ne se pose plus loin. Pour la pièce suivante, il faut **avancer** sur celle qu'on
vient de poser. Sur une rampe, il faut en plus que le regard, à l'aplomb du bord avant, atteigne
l'étage du dessus :

| Regard | Rampe suivante à partir de |
|---|---|
| 17° vers le haut | 30 % de la montée |
| Horizontal | 55 % |
| 17° vers le bas | 70 % |

**Diagonale.** Depuis le milieu d'une case, elle commence à 27° de l'axe (`build.diagonalAngle`).
Ce seuil va de 15° contre le bord du côté visé à 39° contre le bord opposé
(`build.diagonalLean`) : un léger écart ne fait jamais quitter l'axe, et regarder à 45° vise
toujours le coin.

- Un **mur** sur le chemin arrête la visée : on construit alors devant, ou chez soi.
- **Murs** : le mur juste devant passe toujours en premier. S'il est déjà posé, regarder en
  diagonale propose le suivant sur la même ligne, pour élargir sa protection. Il
  demande un clic (`Placement.singleClick`) : le clic maintenu ne pose que le mur de devant.

### 4.3 Étage

- **Mur** : l'étage que le regard atteint à hauteur du mur.
- **Sol, rampe, toit** : la limite d'étage la plus proche des pieds. Sur la moitié haute d'une
  rampe, ou en sautant dessus, on construit donc déjà à l'étage suivant. On monte d'un étage en
  levant les yeux de plus de 34° (`build.upPitch`), ou 10° pour un toit (`build.roofUpPitch`).
  On descend d'un étage en regardant dans le vide, à plus de 46° vers le bas (`build.downPitch`).
- Toujours à un étage près de celui du joueur, jamais sous le terrain.

### 4.4 Comportements qui en découlent

| Situation | Résultat |
|---|---|
| Mur maintenu en tournant sur soi-même | Quatre murs autour de sa case |
| Dans une boîte, lever un peu les yeux, toit | Toit sur la boîte |
| Avancer en maintenant le clic, rampe en main | Chaque rampe prolonge la précédente |
| Clic maintenu, sans bouger ni tourner | Une seule pièce, sauf après un repli (section 5) |
| Dans une suite de rampes, mur | Il se pose juste devant soi. Pour protéger la rampe suivante, avancer dessus d'abord |
| En haut d'une rampe : sauter, tourner d'un quart, mur, sol, rampe (« 90 ») | On monte d'un étage par tour, dans une seule case |

## 5. Validité d'une pose

L'aperçu est **bleu** si la pièce peut être posée, **rouge** sinon, et absent si
l'emplacement est déjà construit. Une pose est refusée si :

1. son emplacement est déjà occupé (section 3) ;
2. elle sort du terrain (`world.halfSize`) ou passe sous le sol ;
3. elle n'est **pas soutenue** (section 6) ;
4. le personnage n'a plus aucun matériau.

Si l'emplacement voulu n'a pas d'appui, l'aperçu se rabat plus près (`Placement.fallbacks`) :
pour un sol, une rampe ou un toit, sur la case que le regard traverse, puis sur celle du joueur ;
pour un mur, à l'étage du dessous. Dans le vide, viser en diagonale en maintenant le clic pose
donc la case de devant, puis celle du coin.

Clic gauche : pose la pièce. Clic maintenu : pose en rafale toutes les 0,08 s
(`build.turboDelay`). Après un repli, l'attente est de 0,25 s (`build.fallbackDelay`), pour qu'un
simple clic ne pose pas deux pièces ; sauf pour un mur, dont les deux étages s'enchaînent.
Un clic maintenu pendant une édition ne pose rien avant d'être relâché.

## 6. Appuis et effondrements (`Joints.ts`, `Structure.ts`)

### 6.1 Règles

- Une pièce posée à l'**étage 0** repose sur le terrain : elle est **ancrée**.
- Une pièce ne peut être posée que si elle est ancrée **ou** connectée à une pièce
  existante. Toutes les pièces existantes étant reliées au sol, c'est vrai de proche en
  proche. Un seul contact suffit, quel que soit le propriétaire de la pièce.
- Quand une pièce est détruite **ou éditée**, **tout ce qui n'est plus relié au sol
  s'effondre**, quel que soit le nombre de pièces concernées.

### 6.2 L'effondrement

- Il avance **par vagues** : d'abord ce qui touchait la pièce, puis de voisin en voisin, à
  0,09 s d'écart (`build.collapseStep`), et en 1,2 s au plus (`build.collapseMaxDuration`).
- Une pièce **condamnée** (`doomed`) reste solide jusqu'à sa vague : on peut encore sauter
  dessus. Mais elle ne porte plus rien, ne s'édite plus, et rien ne peut la sauver.

### 6.3 Connexions : les jointures

Deux pièces sont connectées si elles partagent une **jointure** de la grille.

| Jointure | Description | Occupée par |
|---|---|---|
| Arête horizontale | Un bord de case, à la hauteur d'un étage | sol (ses 4 bords), toit (les 4 bords de sa base), mur (bord bas et bord haut), rampe (bord bas et bord haut) |
| Poteau | Un coin de case, sur un étage | mur (ses 2 extrémités) |
| Diagonale | Le côté d'une rampe, sur la face verticale d'une frontière, pour un sens de montée | rampe (ses 2 côtés), mur (les 2 sens possibles sur sa face), toit édité en pente |

Ce que cela donne :

| Pièces | Connectées ? |
|---|---|
| Mur posé sur le bord d'un sol, ou sol posé sur le haut d'un mur | Oui |
| Deux murs empilés, ou deux murs en coin | Oui |
| Toit sur le haut d'un mur, d'un sol ou d'une rampe | Oui |
| Rampe prolongeant une autre rampe | Oui (bord haut / bord bas) |
| Rampe contre un mur (sur son côté) | Oui |
| Deux rampes côte à côte montant dans le **même** sens | Oui (côté diagonal commun) |
| Deux rampes côte à côte de sens **différents** | **Non** (contact par un coin seulement) |
| Deux sols en diagonale | **Non** (contact par un coin seulement) |
| Deux sols d'étages différents, ou éloignés | Non |

### 6.4 Pièces éditées

Les jointures suivent la **forme éditée**. Une pièce garde celles qu'elle touche encore, même par
un point :

| Édition | Effet |
|---|---|
| Fenêtre, porte, arche, triangle | Le mur porte toujours l'étage du dessus |
| Mur à mi-hauteur, mur bas | Il ne porte **plus** l'étage du dessus |
| Mur étroit ou petit mur | Il lâche le mur voisin du côté coupé |
| Sol coupé en deux | Il lâche le sol voisin du côté vide |
| Rampe tournée, L ou U | Elle tient par son nouveau bas et son nouveau haut |
| Demi-escalier | Il ne s'appuie que sur le mur qu'il longe |
| Toit relevé | Un bord relevé touche l'étage du dessus, un bord en pente se comporte comme le côté d'une rampe |

Refermer la pièce rend ses appuis, mais ne ramène pas ce qui est tombé.

## 7. Le joueur et les pièces

- **Remontée** (`liftHeightAfterPlacing`) : si une pièce posée **traverse le corps** du
  joueur, c'est-à-dire si sa surface est entre ses pieds et le haut de sa tête, le joueur
  est remonté dessus, avec 5 cm de jeu (`LIFT_CLEARANCE`). Une pièce entièrement
  au-dessus de sa tête le laisse libre dessous : **jamais de téléportation**. Exception : s'il
  reste moins de 0,5 m entre sa tête et une pente (`SLOPE_HEADROOM`), il passe dessus, car il
  ne pourrait plus bouger dessous.
- **Écartement** (`pushOut`) : un mur, une porte ou un garde-corps apparu à travers un
  personnage l'écarte du côté où se trouve son centre. Remontée et écartement valent pour tous les personnages, et aussi
  quand une édition referme un trou (`Arena.makeRoomFor`).
- **Collisions** : elles viennent des mêmes volumes que l'affichage (`PieceShapes.ts`).
  On peut marcher sur les rampes et les toits, et se tenir sous un toit.
- **Destruction** : armes et pioche font baisser les PV (voir `docs/combat.md`). En
  construction libre, **T** supprime la pièce visée jusqu'à 12 m (`build.editRange`).

## 8. Édition des pièces (`Edit.ts`, `EditGesture.ts`, `EditSurface.ts`, `EditSystem.ts`)

On n'édite que **ses propres pièces**. Une pièce éditée est décrite par un code entier
(`EditCode`), sérialisable : un masque de tuiles, ou le trajet d'un escalier.

### 8.1 Les grilles

Pour un mur, la ligne 0 est en bas. Pour les autres pièces, la grille est **à plat** au bas de
la case (`FLAT_LIFT`) : les colonnes suivent +X et les lignes +Z, quelle que soit leur
orientation.

| Pièce | Grille | Effet du dessin |
|---|---|---|
| Mur | 3 × 3 | Les tuiles sélectionnées sont **retirées**. |
| Sol | 2 × 2 | Les tuiles sélectionnées sont **retirées**. |
| Toit | 2 × 2 | Les coins sélectionnés sont **relevés** d'un étage, les autres sont en bas. |
| Rampe | Anneau de 8 tuiles : 4 coins, 4 milieux de côté | Le **trajet**, du bas vers le haut, donne la forme de l'escalier. |

### 8.2 Contrôles

| Action | Touche | Effet |
|---|---|---|
| Entrer en édition | **G** en regardant sa pièce, à 7 m au plus (`build.editReach`) | La pièce devient un plan bleu avec sa grille. |
| Dessiner | **Clic gauche**, tuile par tuile ou en glissant | La première tuile du geste bascule, les suivantes prennent le même état. Le geste peut commencer hors de la pièce. |
| Tourner un escalier | **R** | Un quart de tour. |
| Valider | **G** | La pièce prend sa nouvelle forme. Une forme interdite est ignorée. |
| Réinitialiser | **Clic droit** | La pièce redevient entière (à valider). |
| Annuler | **Échap**, choisir une arme ou une pièce, ou s'éloigner | Rien ne change. |

La pièce choisie est **celle qu'on voit** sous le réticule (`editTarget`). Un mur ou un sol édité
se vise aussi à travers ses trous, pour pouvoir les refermer. Un escalier ou un toit édité se
vise aussi dans le vide de sa case, mais seulement s'il n'y a rien d'autre à éditer : le sol à
côté d'un demi-escalier passe avant lui.

Couleur des tuiles :

| Tuile | Aspect |
|---|---|
| Gardée | Bleue, bord blanc |
| Retirée | Grise, avec une croix |
| Forme interdite | Rouge |
| Escalier : sur le trajet | Bleue, avec un chevron blanc dans le sens de la montée |

Le plan bleu montre **en direct** la forme obtenue. Les touches utiles s'affichent près du viseur.

Avec le réglage `confirmEditOnRelease` (désactivé par défaut), relâcher le clic ou réinitialiser
valide aussitôt. Entre deux ticks, le geste est balayé (`SWEEP_STEPS`) : un mouvement
rapide ne saute aucune tuile, et il est pris en compte avant la validation.

### 8.3 Formes d'un mur

**Seules 14 formes sont permises** : le mur entier et les 13 formes ci-dessous
(`wallCatalogue`), avec leurs versions décalées ou en miroir, soit 27 sélections. Tout le reste est refusé. Tuiles numérotées `6 7 8`
en haut, `3 4 5` au milieu, `0 1 2` en bas :

| Forme | Tuiles retirées | Variantes |
|---|---|---|
| Fenêtre | `4` | `3`, `5` |
| Double fenêtre | `3 5` | |
| Porte | `1 4` | `0 3`, `2 5` |
| Porte et fenêtre | `2 5 3` | `0 3 5` |
| Mur à mi-hauteur | `6 7 8` | |
| Mur à mi-hauteur avec porte | `1 4 6 7 8` | `0 3 6 7 8`, `2 5 6 7 8` |
| Mur bas (27 % de la hauteur) | `3 4 5 6 7 8` | |
| Petit mur bas | `2 3 4 5 6 7 8` | `0 3 4 5 6 7 8` |
| Petit mur de côté | `1 2 4 5 6 7 8` | `0 1 3 4 6 7 8` |
| Mur étroit (24 % de la largeur) | `1 2 4 5 7 8` | `0 1 3 4 6 7` |
| Triangle | `5 7 8` (un coin et ses deux voisines) | les 3 autres coins |
| Arche | `0 1 2 4` | |
| Demi-arche | `1 2 4 5` | `0 1 3 4` |

Pour ajouter une forme : un `yield` dans `wallCatalogue`, avec son image dans un miroir, et ses volumes dans `PieceShapes.ts`.

### 8.4 Formes d'un escalier

| Geste | Forme |
|---|---|
| D'un milieu de côté à **un autre milieu de côté** | Escalier entier, qui monte du côté de départ vers celui d'en face |
| D'un coin au coin voisin | Demi-escalier |
| Jusqu'au coin suivant | **L** : palier plat dans le virage |
| Jusqu'au dernier coin | **U** : deux paliers |

**La première tuile décide** : depuis un coin, seuls les coins comptent, et les petites tuiles
entre eux se remplissent seules ; depuis un milieu de côté, seuls les milieux comptent. Un
escalier n'est donc jamais une forme interdite. Avec une seule tuile, le trajet est incomplet :
valider ne change rien.

Pour un escalier entier, **seul le départ compte** : viser le milieu voisin en diagonale suffit,
ce qui est plus court que de traverser la case. Revenir en arrière pendant le geste raccourcit
le trajet.

Un escalier étroit a un **garde-corps** du côté du vide, et autour de ses paliers.

### 8.5 Formes d'un sol et d'un toit

| Sol : quarts retirés | Forme |
|---|---|
| 1 | Coin ouvert |
| 2 voisins | Moitié |
| 2 opposés | Passerelle en diagonale |
| 3 | Quart de cercle |

Chaque bord coupé porte un **muret** de 1 m (`build.railHeight`) : il arrête la marche, mais
on peut le sauter. Avec le sol entier, cela fait 5 formes.

| Toit : coins relevés | Forme |
|---|---|
| 0 | Pyramide |
| 1 | Coin relevé |
| 2 voisins | Pente |
| 2 opposés | Arête en diagonale |
| 3 | Un seul coin en bas |

Un coin relevé monte d'**un étage entier**. La surface se plie toujours le long de la diagonale
la plus haute. Au moins une tuile de sol, et un coin de toit en bas, doivent rester.

### 8.6 Les portes

- Toute porte a un **battant**, fermé à la pose. **E** l'ouvre ou la ferme, à 3,5 m au plus
  (`build.doorReach`) : celle du réticule, sinon celle qui est droit devant le personnage.
- N'importe qui peut ouvrir une porte, même celle d'un adversaire.
- Elle s'ouvre **à l'opposé** de celui qui l'actionne (`toggleDoor`).
- Fermée, elle arrête les personnages et les tirs. Ouverte, elle ne gêne plus les
  personnages (`PASSABLE_GROUPS`), mais arrête encore les tirs.
- Se refermer sur un personnage l'écarte, comme un mur.

### 8.7 Ce que l'édition change ou non

- **Les personnages** sont dégagés selon la forme **éditée** (`PieceSurface.ts`) : on passe
  sous un escalier qu'on retourne, et un garde-corps apparu à travers un personnage l'écarte.
- **Le placement** suit le nouveau sens d'une rampe éditée.
- **L'emplacement** ne change pas : on ne peut pas construire dans le trou d'un mur édité.
- **Les appuis** suivent la nouvelle forme : ce qu'elle ne touche plus peut s'effondrer
  (section 6.4).
- **Les points de vie** ne changent pas.

## 9. Apparence des pièces (`pieceModel.ts`, `pieceMaterials.ts`)

`PieceShapes.ts` décrit les volumes solides d'une pièce. Trois choses en découlent :
les **collisions**, le **plan bleu**, et le **modèle détaillé**, fait d'éléments découpés par
la forme de la pièce :

| Matériau | Éléments |
|---|---|
| Bois | Planches un peu tordues, avec des jours, tenues par des traverses |
| Pierre | Briques en relief, bords en escalier, quelques briques manquantes |
| Métal | Tôles rivetées et rapiécées, bordées d'une cornière |

Un escalier a de vraies marches sur des limons, avec des renforts en croix dessous. Ses
collisions suivent la pente : on le monte sans à-coups.

**Construction** : chaque élément porte un rang (`order`, du bas vers le haut). Tant que la pièce
se construit, les éléments dont le rang est dépassé sont pleins et tombent en place, les autres
restent en plan bleu. Tout se passe dans le matériau : la géométrie ne change pas.

Les teintes et la pose de chaque matériau sont dans `MATERIAL_LOOKS`. Les géométries sont
partagées entre pièces de même forme et de même matériau.

## 10. Limites connues et évolutions prévues

- Les murs ne peuvent pas être posés en diagonale.
- Un petit jour entre deux planches se voit, mais les tirs ne le traversent pas.
