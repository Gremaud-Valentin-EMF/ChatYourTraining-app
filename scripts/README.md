# Scripts

| Commande | Rôle | Écrit en base ? |
|---|---|---|
| `.venv-garmin/bin/python scripts/garmin-login.py` | Produit le jeton Garmin à coller dans Intégrations | Non |
| `npm run recalculate-tss` | Compare le TSS stocké au TSS recalculé avec les seuils actuels | Non |
| `npm run recalculate-tss -- --apply` | Enregistre ces TSS, puis recalcule CTL/ATL/TSB (`--user <id>` pour un seul compte) | **Oui** |
| `npm run backfill-training-load` | Recalcule la table `training_load` | **Oui** |
| `npm run generate:icons` | Régénère la liste d'icônes de sport | Non |

`recalculate-tss` réutilise le moteur de l'application. Il ne traite que les séances
Garmin réalisées ; un TSS issu d'un RPE n'est pas modifié.

Les autres scripts (`calibrate-*`, `analyze-*`, `compare-*`, `verify-*`, `test-*`,
`check-*`, `backfill-hr-tss`) sont des outils ponctuels de calibration de l'époque
Strava. Ils sont conservés pour mémoire et n'ont pas été revalidés.
