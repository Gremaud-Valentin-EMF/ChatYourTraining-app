# Rapport de finalisation — ChatYourTraining

23 décembre 2026 · branche `feat/garmin-finalisation` · rien n'est commité ni déployé.

## 1. En bref

- Le code des 34 user stories est en place, avec les écarts listés en section 5.
- Strava et Whoop sont remplacés par Garmin (sport et santé).
- Le coach IA est réécrit : le code calcule et vérifie, le modèle raisonne et explique.
- **Trois choses n'ont jamais tourné en réel**, faute de clés et de `.env.local` : ta base Supabase, ton compte Garmin et le vrai modèle d'IA. La qualité réelle des réponses du coach reste donc **à mesurer**.

## 2. Ce que tu dois faire

1. **Révoquer toutes les sessions Supabase.** Un jeton de session (`.playwright-cli/auth.json`) et des exports personnels ont été publiés sur GitHub. Je les ai retirés du suivi Git, mais **ils restent dans l'historique**. Passe aussi le dépôt en privé.
2. Créer `.env.local` à partir de `.env.example`. Garde l'ancienne `TOKENS_ENCRYPTION_KEY` si tu l'as.
3. **Sauvegarder la base**, puis exécuter `supabase/migrations/00016_garmin_coach_finalisation.sql` dans l'éditeur SQL. Si l'avis « Doublons détectés » apparaît, envoie-le-moi : l'index anti-doublon n'aura pas été créé.
4. Produire le jeton Garmin (guide dans `README.md`), le coller dans Intégrations, synchroniser, puis comparer quelques journées avec Garmin Connect.
5. Lancer `npm run coach:eval` et relire les réponses dans `evals/results/`. C'est payant : 27 scénarios joués 3 fois. Commence par `EVAL_RUNS=1 npm run coach:eval`.

## 3. Vérifications effectuées

| Contrôle | Résultat |
|---|---|
| Types, lint, build de production | OK |
| Tests unitaires (`npm test`) | 92 / 92 |
| Base (`npm run test:db`) : 16 migrations, fonctions SQL, isolation entre deux comptes | 20 / 20 |
| Parcours dans le navigateur (`npm run test:e2e`) | 14 / 14 |
| Extraction des calculs NP, NHR, NGP : mêmes résultats qu'avant | OK sur 40 séries |
| Coach avec un vrai modèle (`npm run coach:eval`) | **Non exécuté** |
| Garmin réel, base réelle, météo réelle, e-mails, Vercel | **Non testé** |

Les parcours utilisent le schéma réel dans un Postgres embarqué, une authentification simulée et un **faux modèle d'IA**. Ils prouvent que la mécanique fonctionne, pas que les conseils sont bons.

## 4. État des user stories

- **OK testé** : couvert par des tests automatiques en local.
- **OK non testé** : code écrit ou relu, pas exécuté dans des conditions suffisantes.
- **Partiel** : un critère n'est pas rempli.

| US | Titre | État | Remarque |
|---|---|---|---|
| 01 | Inscription | OK non testé | Code existant relu ; dépend des e-mails Supabase |
| 02 | Connexion | Partiel | Blocage serveur après 5 échecs testé ; cookie `httpOnly` impossible (section 5) |
| 03 | Mot de passe oublié | OK non testé | Code existant relu ; durée d'une heure à régler dans Supabase |
| 04 | Onboarding | OK non testé | Code existant relu |
| 05 | Profil | OK non testé | Page ouverte sans erreur ; mémoire du coach testée |
| 06 | Créer un objectif | OK testé | Sport, date future, 2 A par an, B par défaut |
| 07 | Suivi des objectifs | OK testé | L'alerte J-7 est testée par le calcul seulement |
| 08 | Modifier, supprimer un objectif | OK non testé | |
| 09 | Garmin, activités | OK non testé | Conversion, jeton et doublons testés sur données fictives |
| 10 | Garmin, santé | OK non testé | Idem |
| 11 | Synchronisation manuelle | OK non testé | Reprise par lots testée ; objectif de 15 s non mesuré |
| 12 | Déconnexion | Partiel | Jeton supprimé, données conservées ; pas de révocation chez Garmin |
| 13 | CTL / ATL / TSB | OK testé | Série prolongée jusqu'à aujourd'hui |
| 14 | TSS par activité | OK testé | Priorité propre à chaque sport (section 5) |
| 15 | Historique | OK non testé | Page ouverte ; filtre par sport corrigé |
| 16 | Alertes de charge | OK testé | |
| 17 | Résumé hebdomadaire | OK testé | |
| 18 | Calendrier | OK testé | Affichage testé ; semaine à cheval sur deux mois corrigée, sans test dédié |
| 19 | Planifier une séance | OK non testé | Messages d'erreur testés, pas la création dans le navigateur |
| 20 | Saisir une activité | OK non testé | Idem |
| 21 | Marquer comme fait | OK testé | RPE, TSS et charge recalculés |
| 22 | Séance manquée | OK non testé | Une séance manquée peut être validée après coup |
| 23 | Conversation contextuelle | OK non testé | Affichage, streaming, panne et « Réessayer » testés ; **contenu à évaluer** |
| 24 | Vocabulaire par sport | OK non testé | Zones testées ; contenu à évaluer |
| 25 | Sessions de chat | OK testé | |
| 26 | Alertes à l'ouverture | OK testé | |
| 27 | Plan d'entraînement | OK testé | Mécanique et règles ; pertinence à évaluer |
| 28 | Adaptation du planning | OK testé | Bouton ou réponse « Ok » ; pertinence à évaluer |
| 29 | Limites médicales | OK non testé | Symptômes graves testés (réponse fixe) ; le reste dépend du modèle |
| 30 | Contexte du coach | OK testé | |
| 31 | Analyse de récupération | OK non testé | Calculs testés ; contenu à évaluer |
| 32 | Météo | OK non testé | Calculs testés ; aucune clé météo |
| 33 | Bienvenue | OK testé | |
| 34 | Renommer, supprimer une session | OK testé | Suppression testée, renommage non |

## 5. Écarts et choix à connaître

- **Cookie `httpOnly` (US-02)** : les pages lisent Supabase depuis le navigateur, qui doit donc accéder à la session. Il faudrait réécrire tous les accès aux données.
- **Priorité du TSS** : US-14 et US-20 se contredisent. J'ai gardé le moteur calibré (mesure propre au sport d'abord).
- **Exemple de l'US-24 faux** : 85-88 % d'une VMA de 16 donne 4'25-4'16/km, pas 4'45-4'30. Documentation corrigée.
- **Natation et triathlon** : absents des 9 sports MVP. L'exemple « Ironman 70.3 » de l'US-27 n'est pas réalisable tel quel.
- **Ton** : le coach te tutoie, le reste de l'interface vouvoie encore.
- **Plans** : 12 semaines maximum.

## 6. Garmin

Garmin n'offre pas d'API officielle à usage personnel. J'utilise l'accès interne de Garmin Connect, **non officiel** : il peut casser sans préavis et Garmin peut limiter les appels.

- Ton mot de passe reste entre ton ordinateur et Garmin. L'application ne reçoit qu'un jeton, stocké chiffré.
- Import initial : 120 jours d'activités, 30 jours de santé. Ensuite, seulement le nouveau.
- La vívoactive 4 ne devrait pas fournir Training Readiness : le score viendra alors de Body Battery, et l'application l'affiche. La VFC risque d'être absente ; le coach le dira au lieu de l'inventer.
- Tes anciennes données Strava et Whoop restent en base.
- API officielle : une seule classe à écrire, derrière l'interface `GarminProvider`.

## 7. Coach IA

**Pourquoi les réponses n'étaient pas fiables**

- Volume hebdomadaire multiplié par le nombre de sports.
- « Semaine » calculée sur 3 jours, séances prévues comprises.
- Valeurs inventées quand une donnée manquait.
- Mesures anciennes présentées comme celles du jour.
- Zones calculées de tête par le modèle.
- Plans jamais vérifiés, et adaptations jamais appliquées au calendrier.

**Ce qui change**

- **Tes références** : récupération, VFC, FC de repos et sommeil sont comparés à tes 28 derniers jours.
- **Verdict du jour** avec ses raisons et son niveau de confiance.
- **11 outils** : analyser une séance, comparer deux périodes, suivre la récupération, calculer des zones, proposer un plan…
- **Plans vérifiés** : jours disponibles, progression de 10 % (avec 10 % de tolérance), semaines allégées, affûtage, matériel, séances intenses. Un plan invalide n'est jamais proposé.
- **Mémoire** : blessures, matériel et contraintes, visibles et modifiables dans le profil.
- **« Données utilisées »** sous chaque réponse, pour vérifier.
- **Accord obligatoire** : rien ne va au calendrier sans toi, et tes séances manuelles sont conservées.

**Limites**

- Les seuils du verdict et le TSS estimé par heure sont des choix prudents de ma part, pas une validation scientifique. À ajuster avec ton expérience.
- Le contrôle automatique porte sur les plans et adaptations, pas sur chaque phrase du coach.
- La détection des symptômes graves repose sur des expressions : une formulation inhabituelle peut lui échapper. Elle ne se prolonge pas d'une conversation à l'autre.
- Un long plan peut dépasser les 60 secondes accordées par requête. Le coach affiche alors « momentanément indisponible » et rien n'est écrit.
- **Confidentialité** : tes données d'entraînement et de santé, dont tes notes, sont envoyées à Google ou OpenAI à chaque message. Vérifie leurs conditions, surtout en offre gratuite.

## 8. Sécurité

**Corrigé**

- Une vue SQL laissait tout compte connecté lire les profils des autres.
- Table météo sans protection.
- Analyse d'objectifs accessible sans connexion.
- `/chat`, `/objectives` et `/onboarding` non protégées.
- Blocage de connexion contournable en vidant le navigateur.

Les deux premiers points ne seront effectifs **qu'après la migration 00016**.

**Reste à faire : Next.js 14.2.35** a des failles signalées, dont des critiques. Le correctif demande une version majeure (16), que je n'ai pas appliquée sans ton accord. J'ai désactivé l'optimiseur d'images, visé par certaines d'entre elles et inutilisé ici. Je recommande cette mise à jour avant d'ouvrir l'application à d'autres personnes.

## 9. Autres corrections

- Tableau de bord : fatigue du jour enregistrée au mauvais endroit, objectif affiché qui n'était pas le prioritaire, conseils inventés retirés, jauge « PRÊT » affichée même à 28 %.
- Les anciennes saisies de fatigue, stockées dans la colonne `strain`, n'ont pas été migrées.
- Météo de repli : le vent était lu comme de la pluie.
- `npm run recalculate-tss` simule par défaut ; `--apply` écrit.
- La route `/api/admin/backfill-tss`, citée dans `CLAUDE.md`, n'existait pas : mention retirée.
