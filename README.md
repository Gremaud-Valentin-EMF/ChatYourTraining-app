# ChatYourTraining

Coach d'entraînement pour sports d'endurance : données Garmin, charge d'entraînement (TSS, CTL/ATL/TSB), calendrier et coach IA fondé sur les données réelles de l'athlète.

Next.js 14 · React 18 · TypeScript · Supabase · Tailwind CSS

## Démarrer

```bash
npm install
cp .env.example .env.local   # puis compléter
npm run dev                  # http://localhost:3000
```

Base de données : exécuter les fichiers de `supabase/migrations/` dans l'ordre, dans l'éditeur SQL de Supabase. Faire une sauvegarde avant.

## Connecter Garmin

Garmin ne propose pas d'API officielle pour un usage personnel. L'application utilise l'accès **non officiel** de Garmin Connect, qui peut cesser de fonctionner sans préavis.

```bash
python3 -m venv .venv-garmin                               # Python 3.12 ou plus
.venv-garmin/bin/pip install "garminconnect==0.3.22"
.venv-garmin/bin/python scripts/garmin-login.py
```

Le script demande l'e-mail, le mot de passe et le code éventuel, puis copie un jeton. Collez-le dans **Intégrations > Garmin**. Le mot de passe n'est jamais transmis à l'application ; le jeton est stocké chiffré. Ce jeton donne accès au compte Garmin : ne le partagez pas.

Pour passer à l'API officielle, il faudra écrire une classe qui respecte l'interface `GarminProvider` (`src/lib/integrations/garmin/provider.ts`).

## Vérifier

```bash
npx tsc --noEmit && npm run lint
npm test              # logique : TSS, Garmin, coach, règles
npm run test:db       # migrations, fonctions SQL et RLS dans un Postgres embarqué
npm run test:e2e      # parcours complets, base jetable et faux modèle d'IA
npm run coach:eval    # qualité du coach avec le VRAI modèle (clé requise, payant)
```

`test:e2e` n'utilise ni `.env.local` ni la vraie base. Arrêter `npm run dev` avant de le lancer.

## Guide de déploiement sur Vercel

### Prérequis

- Un compte Vercel relié à votre fournisseur Git (GitHub, GitLab ou Bitbucket).
- Node.js 18+ et npm/pnpm/bun installés localement pour vérifier que le build passe (`npm run build`).
- Un projet Supabase configuré et les identifiants API des fournisseurs externes (OpenAI ou Gemini, OpenWeatherMap).

### 1. Préparer l'application localement

1. Installez les dépendances avec `npm install`.
2. Copiez vos secrets dans `.env.local` (voir tableau plus bas) et lancez `npm run dev` pour vérifier l'app en local.
3. Avant de pousser du code, exécutez `npm run lint` puis `npm run build`. Corrigez les éventuels warnings bloquants : Vercel n'exécutera pas `next build` si cette étape échoue.

### 2. Créer (ou connecter) le projet Vercel

- Via le dashboard Vercel : `Add New... > Project`, sélectionnez le dépôt Git contenant cette application et gardez les paramètres par défaut (`Framework Preset: Next.js`, `Build Command: next build`, `Output Directory: .next`).
- Via CLI : `npm i -g vercel`, puis `vercel login` et `vercel` pour initialiser. Pour un déploiement direct sans Git, utilisez `vercel --prod`.

### 3. Déclarer les variables d'environnement

Reproduisez l'intégralité de votre `.env.local` dans Vercel (`Project Settings > Environment Variables`). Les variables `NEXT_PUBLIC_*` sont exposées au navigateur, les autres doivent rester uniquement côté serveur.

| Variable | Portée conseillée | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Preview + Production | URL du projet Supabase. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Preview + Production | Clé publique Supabase. |
| `SUPABASE_SERVICE_ROLE_KEY` | Serveur | Blocage de connexion, cache météo, scripts. |
| `TOKENS_ENCRYPTION_KEY` | Serveur | Chiffrement du jeton Garmin, 64 caractères hexadécimaux (`openssl rand -hex 32`). |
| `AI_PROVIDER` | Serveur | `gemini` ou `openai`. |
| `GOOGLE_GEMINI_API_KEY`, `GOOGLE_GEMINI_MODEL` | Serveur | Modèle par défaut : `gemini-helium`. |
| `GOOGLE_GEMINI_REASONING_EFFORT` | Serveur | `low`, `medium` (défaut), `high` ou `off`. |
| `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | Serveur | Si `AI_PROVIDER=openai`. |
| `COACH_MAX_OUTPUT_TOKENS` | Serveur | Budget de sortie, réflexion comprise (16000 par défaut). |
| `OPENWEATHERMAP_API_KEY` | Serveur | Météo, facultatif. |

Astuce : utilisez `vercel env add VARIABLE_NAME` ou importez un fichier avec `vercel env pull .env.local && vercel env push`.

### 4. Lancer le premier déploiement

1. Poussez votre branche principale (`main` ou `master`). Vercel déclenche automatiquement un déploiement Preview.
2. Vérifiez les logs (`Deployments > View Build Logs`) pour confirmer que `next build` et les appels Supabase réussissent.
3. Promouvez vers la production via le bouton **Promote to Production** ou en poussant sur la branche de prod configurée.

### 5. Vérifications post-déploiement

- Ouvrez `https://<project>.vercel.app` et testez la connexion à Supabase (tableaux d'entraînement, synchronisation Garmin).
- Connectez Garmin dans Intégrations et lancez une synchronisation.
- Inspectez l'onglet `Functions` dans Vercel si vos API routes (intégrations, webhooks) doivent rester sur la région `iad1` par défaut ; adaptez `Regional Edge` si besoin.

### 6. Mises à jour continues

- Chaque `git push` déclenche un environnement Preview isolé : utilisez-le pour tester et commenter avant fusion.
- Pour des correctifs urgents, `vercel --prod` déploie directement la branche courante.
- Pensez à synchroniser les variables d'environnement entre `Preview`, `Production` et `Development` (via `vercel env pull`) pour conserver un comportement homogène.
