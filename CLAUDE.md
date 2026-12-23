# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

ChatYourTraining is an AI-powered training coaching platform for endurance athletes (runners, cyclists, triathletes). It syncs sport and health data from Garmin Connect (unofficial personal access for now) and provides personalized training advice via AI chat.

**Tech Stack:** Next.js 14 (App Router) + React 18 + TypeScript + Supabase + Tailwind CSS

## Common Commands

```bash
npm run dev                   # Start development server (localhost:3000)
npm run build                 # Production build (run before deploying)
npm run lint                  # ESLint with Next.js + TypeScript rules
npm test                      # Vitest unit tests (tests/)
npm run test:db               # Migrations, SQL functions and RLS in embedded Postgres (PGlite)
npm run test:e2e              # Playwright on a throwaway local backend (e2e/support), never the real DB
npm run coach:eval            # Coach quality with the REAL model (needs a key, costs tokens)
npm run recalculate-tss       # Dry run; add `-- --apply` to write
npm run backfill-training-load # Backfill the training_load table (CTL/ATL/TSB) for all users
npm run generate:icons        # Regenerate sport icon list from Lucide
```

Validate changes with `npx tsc --noEmit`, `npm run lint`, `npm test`, then `npm run build`. Run `test:db` after touching a migration and `test:e2e` after touching a page or route (stop `next dev` first). When `next dev` is already running, prefer `npx tsc --noEmit` + `npm run lint` for non-regression rather than `npm run build` (which conflicts with the running dev server).

## Architecture

### Directory Structure

```
src/
├── app/
│   ├── (auth)/            # login, register, onboarding (public routes)
│   ├── (dashboard)/       # calendar, chat, health, integrations, objectives,
│   │                      # profile, workouts/[id] (protected routes)
│   └── api/               # auth/login, chat, chat/opening, coach/proposals, garmin/connect,
│                          # sync/garmin, activities/reconcile, objectives/analyze, location, weather
├── components/
│   ├── dashboard/         # Charts and gauges (CTL/ATL/TSB, power curves, etc.)
│   ├── workouts/          # Activity stream chart, RPE modal
│   ├── weather/           # Day badge and icon components
│   └── ui/                # Reusable primitives (button, card, modal, tabs, etc.)
├── lib/
│   ├── supabase/          # server.ts (RSC/API), client.ts (browser), middleware.ts
│   ├── coach/             # AI coach (see below)
│   ├── integrations/      # garmin/, weather.ts, sync-helpers.ts
│   ├── calculations/      # training-load.ts, streams.ts, persist-training-load.ts, manual-activity.ts
│   ├── sessions.ts        # Create / validate / complete a session (shared by calendar and workouts)
│   ├── dashboard.ts, objectives.ts, dates.ts  # Pure rules; always use dates.ts for calendar days
│   └── hooks/             # useGeolocation.ts, useWeatherForecast.ts
├── types/database.ts      # Supabase-generated DB types (do not hand-edit)
└── middleware.ts           # Session refresh via updateSession()
```

### Key Architectural Patterns

**AI Coach ("the code computes and checks, the model reasons and explains")**
`src/lib/coach/`: `athlete-state.ts` loads real data (missing = `null`, never a default), `analytics.ts` / `zones.ts` / `readiness.ts` compute, `dossier.ts` builds the interpreted summary injected on every message plus the opening alerts, `tools.ts` exposes read and proposal tools, `plan-validator.ts` bounds and checks plans, `safety.ts` handles red-flag symptoms without the model, `agent.ts` runs the tool loop (5 rounds max), `llm.ts` is the single OpenAI/Gemini client.
Rules to keep: the model never computes a zone or a load; the user id always comes from the server session, never from tool arguments; proposals write nothing until accepted; the dossier is saved in `chat_messages.context_snapshot` before the model call. Proposals live in `chat_messages.attachment` (`pending|accepted|refused|replaced`) and are applied atomically by the `accept_training_plan` / `apply_plan_adaptation` SQL functions. A plan only replaces sessions with a `plan_id`, never manual ones.

**TSS Calculation Pipeline**
`src/lib/calculations/training-load.ts` implements all five TrainingPeaks TSS types:
- `tss` – cycling power-based (Normalized Power vs FTP)
- `rTSS` – running (Normalized Graded Pace vs vVMA)
- `sTSS` – swimming (pace vs CSS)
- `hrTSS` – heart rate TRIMP with exponential sex-based weighting
- `rpe` – RPE-based via Friel's TSS-per-hour table

CTL (42-day EMA), ATL (7-day EMA), TSB (previous-day CTL − ATL). `interpretTSB(tsb)` is the single source of the TSB status label (used by both the dashboard and the coach context). During activity import the best available TSS type is computed automatically. Without usable data, imports store 0 with type `estimated`. The planned load of a session lives in `raw_data._manual.planned_tss`; `activities.tss` is the actual load. `recalculate-tss` recomputes Garmin sessions.

**Training Load Persistence (write-through)**
`training_load` is a materialized daily table read by the dashboard and the Santé (health) page — values are **read from the table, not recomputed on render**. `src/lib/calculations/persist-training-load.ts` exposes `recomputeAndStoreTrainingLoad(supabase, userId)` (accepts a server or browser client), which is invoked after any mutation that changes an activity's TSS/status/date: the Garmin sync route, and the calendar / workouts / workouts/[id] pages. Use `npm run backfill-training-load` to populate the table for existing data.

**Authentication Flow**
Sign-in goes through `/api/auth/login`, which locks an account for 15 minutes after 5 failures (`login_attempts`, service role only).
`src/middleware.ts` calls `updateSession()` for every non-static route, refreshing the Supabase session server-side. Use `createClient()` from `lib/supabase/server.ts` in Server Components and API routes; use `lib/supabase/client.ts` in Client Components.

**Garmin Sync**
`src/lib/integrations/garmin/`: `provider.ts` (interface to implement for the official API), `personal-client.ts` (unofficial Garmin Connect access, rotating refresh token saved encrypted), `mappers.ts` (pure), `sync.ts` (batched within a time budget: 120 days of activities, 30 of health, then incremental; the browser loops until `done`). A distributed lock (`sync-helpers.ts`) prevents duplicate runs, and activities are matched with planned sessions by date/sport. A 429 stops the sync immediately. Recovery score = Training Readiness, else Body Battery; its origin is in `daily_metrics.recovery_source`. Old Strava/Whoop rows stay in the database.

**Weather Integration**
`lib/integrations/weather.ts` provides forecast data injected into the AI context and rendered on the calendar. Client-side geolocation is abstracted via `lib/hooks/useGeolocation.ts` and `useWeatherForecast.ts`.

### API Routes

| Route | Method | Purpose |
|---|---|---|
| `/api/auth/login` | POST | Sign-in with server-side lockout |
| `/api/chat` | POST / GET / PATCH / DELETE | SSE coach reply / history / rename, archive / delete |
| `/api/chat/opening` | POST | Alerts of the day and one-time welcome |
| `/api/coach/proposals` | POST | Accept or refuse a plan or adaptation |
| `/api/garmin/connect` | POST / DELETE | Store / remove the Garmin token |
| `/api/sync/garmin` | POST | One sync batch |
| `/api/activities/reconcile` | POST | Mark overdue planned sessions as missed |
| `/api/objectives/analyze` | POST | Objective compatibility alerts |
| `/api/location`, `/api/weather` | GET | Location and forecast |

## Database

Supabase PostgreSQL with Row Level Security (RLS). Types are auto-generated — update `src/types/database.ts` by running `supabase gen types typescript`. Schema migrations live in `supabase/migrations/` (sequential numbered SQL files).

**MVP sports:** the onboarding ships a fixed set of MVP sports seeded with fixed `00000000-…` UUIDs (`running`, `cycling`, `mountain-biking`, `walking`, `hiking`, `alpine-skiing`, `cross-country-skiing`, `strength`, `other`). `activities.sport_id` is `ON DELETE RESTRICT` while `user_sports.sport_id` is `ON DELETE CASCADE`, so non-MVP sports referenced by real activities cannot be deleted without first reassigning those activities.

**Key Tables:**
- `users`, `physiological_data`, `user_sports` – Athlete profiles and thresholds (FTP, vVMA, LTHR, CSS)
- `activities`, `daily_metrics`, `scheduled_activities` – Training data
- `training_load` – Materialized daily CTL/ATL/TSB (write-through; see persistence pattern above)
- `chat_sessions`, `chat_messages` – AI conversation history (`chat_messages.context_snapshot` stores the injected coach context)
- `integrations` – Garmin token (encrypted) and sync state
- `coach_memories` – Durable facts (injuries, equipment…), editable in the profile
- `login_attempts`, `weather_cache` – Service role only

## Environment Variables

See `.env.example`.

## Code Conventions

- **Language:** UI labels and AI responses are in French
- **Imports:** Use `@/*` path alias for `src/*`
- **Styling:** Tailwind CSS with a custom dark theme (`tailwind.config.ts`); use `clsx` + `tailwind-merge` for conditional classes
- **Icons:** Lucide React only
- **Charts:** Recharts wrapped by `components/ui/chart.tsx`
- **DB access in API routes:** always use the server Supabase client (`lib/supabase/server.ts`), never the browser client

## Deployment

Vercel with automatic Preview deployments on push. Build command: `next build`. See `README.md` for the full Vercel deployment guide and the per-variable scope table (which secrets are `NEXT_PUBLIC_*` vs server-only).
