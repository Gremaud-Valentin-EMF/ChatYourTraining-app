-- Schéma de la base AVANT la migration 00016 (export de l'éditeur Supabase).
-- STRUCTURE SEULEMENT : aucune donnée, ni index, ni politiques RLS, ni fonctions,
-- ni définition des types enum. Ce fichier sert de référence, pas de restauration.
--
-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

CREATE TABLE public.users (
  id uuid NOT NULL,
  email text NOT NULL UNIQUE,
  full_name text,
  avatar_url text,
  timezone text DEFAULT 'Europe/Paris'::text,
  locale text DEFAULT 'fr'::text,
  onboarding_completed boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  latitude double precision,
  longitude double precision,
  location_updated_at timestamp with time zone,
  gender text CHECK (gender = ANY (ARRAY['male'::text, 'female'::text])),
  training_availability jsonb,
  training_goal text,
  CONSTRAINT users_pkey PRIMARY KEY (id),
  CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id)
);
CREATE TABLE public.physiological_data (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL UNIQUE,
  weight_kg numeric,
  height_cm integer,
  birth_date date,
  hr_max integer,
  hr_rest integer,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  lthr integer,
  training_load_seed_ctl numeric,
  training_load_seed_atl numeric,
  training_load_seed_date date,
  CONSTRAINT physiological_data_pkey PRIMARY KEY (id),
  CONSTRAINT physiological_data_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.sports (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  name text NOT NULL UNIQUE,
  name_fr text NOT NULL,
  icon text NOT NULL,
  color text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT sports_pkey PRIMARY KEY (id)
);
CREATE TABLE public.user_sports (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  sport_id uuid NOT NULL,
  level text DEFAULT 'intermediate'::text CHECK (level = ANY (ARRAY['discovery'::text, 'beginner'::text, 'intermediate'::text, 'advanced'::text, 'elite'::text])),
  vma_kmh numeric,
  ftp_watts integer,
  css_per_100m integer,
  target_hours_per_week numeric,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  threshold_pace_per_km double precision,
  CONSTRAINT user_sports_pkey PRIMARY KEY (id),
  CONSTRAINT user_sports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT user_sports_sport_id_fkey FOREIGN KEY (sport_id) REFERENCES public.sports(id)
);
CREATE TABLE public.objectives (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  event_date date,
  event_type text,
  priority character DEFAULT 'B'::bpchar CHECK (priority = ANY (ARRAY['A'::bpchar, 'B'::bpchar, 'C'::bpchar])),
  target_time text,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  family text NOT NULL DEFAULT 'competition'::text,
  status text NOT NULL DEFAULT 'active'::text,
  target_date date,
  metadata jsonb,
  CONSTRAINT objectives_pkey PRIMARY KEY (id),
  CONSTRAINT objectives_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.activities (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  sport_id uuid NOT NULL,
  title text NOT NULL,
  description text,
  scheduled_date date NOT NULL,
  completed_date timestamp with time zone,
  status USER-DEFINED DEFAULT 'planned'::activity_status,
  planned_duration_minutes integer,
  planned_distance_km numeric,
  actual_duration_minutes integer,
  actual_distance_km numeric,
  elevation_gain_m integer,
  avg_hr integer,
  max_hr integer,
  avg_power_watts integer,
  avg_pace_per_km interval,
  tss integer,
  rpe integer CHECK (rpe >= 1 AND rpe <= 10),
  intensity text CHECK (intensity = ANY (ARRAY['recovery'::text, 'endurance'::text, 'tempo'::text, 'threshold'::text, 'vo2max'::text, 'anaerobic'::text])),
  source USER-DEFINED DEFAULT 'manual'::integration_provider,
  external_id text,
  raw_data jsonb,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  tss_type text CHECK (tss_type = ANY (ARRAY['tss'::text, 'rtss'::text, 'stss'::text, 'hrtss'::text, 'rpe'::text, 'estimated'::text])),
  first_viewed_at timestamp with time zone,
  CONSTRAINT activities_pkey PRIMARY KEY (id),
  CONSTRAINT activities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id),
  CONSTRAINT activities_sport_id_fkey FOREIGN KEY (sport_id) REFERENCES public.sports(id)
);
CREATE TABLE public.daily_metrics (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  date date NOT NULL,
  recovery_score integer CHECK (recovery_score >= 0 AND recovery_score <= 100),
  sleep_score integer CHECK (sleep_score >= 0 AND sleep_score <= 100),
  sleep_duration_minutes integer,
  sleep_deep_minutes integer,
  sleep_rem_minutes integer,
  sleep_light_minutes integer,
  sleep_awake_minutes integer,
  hrv_ms integer,
  resting_hr integer,
  respiratory_rate numeric,
  strain numeric,
  stress_level integer CHECK (stress_level >= 1 AND stress_level <= 10),
  mood integer CHECK (mood >= 1 AND mood <= 5),
  fatigue_level integer CHECK (fatigue_level >= 1 AND fatigue_level <= 10),
  notes text,
  source USER-DEFINED DEFAULT 'manual'::integration_provider,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  sleep_needed_minutes integer,
  sleep_start_at timestamp with time zone,
  sleep_end_at timestamp with time zone,
  CONSTRAINT daily_metrics_pkey PRIMARY KEY (id),
  CONSTRAINT daily_metrics_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.integrations (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  provider USER-DEFINED NOT NULL,
  access_token text NOT NULL,
  refresh_token text,
  token_expires_at timestamp with time zone,
  scopes ARRAY,
  is_active boolean DEFAULT true,
  last_sync_at timestamp with time zone,
  sync_errors jsonb,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  sync_config jsonb DEFAULT '{}'::jsonb,
  CONSTRAINT integrations_pkey PRIMARY KEY (id),
  CONSTRAINT integrations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.integration_preferences (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  data_type text NOT NULL CHECK (data_type = ANY (ARRAY['workouts'::text, 'sleep'::text, 'recovery'::text, 'nutrition'::text])),
  preferred_provider USER-DEFINED NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT integration_preferences_pkey PRIMARY KEY (id),
  CONSTRAINT integration_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.training_load (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  date date NOT NULL,
  daily_tss integer DEFAULT 0,
  atl numeric DEFAULT 0,
  ctl numeric DEFAULT 0,
  tsb numeric DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT training_load_pkey PRIMARY KEY (id),
  CONSTRAINT training_load_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.chat_sessions (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  title text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  is_archived boolean NOT NULL DEFAULT false,
  CONSTRAINT chat_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT chat_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id)
);
CREATE TABLE public.chat_messages (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  session_id uuid NOT NULL,
  role USER-DEFINED NOT NULL,
  content text NOT NULL,
  context_snapshot jsonb,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT chat_messages_pkey PRIMARY KEY (id),
  CONSTRAINT chat_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.chat_sessions(id)
);
CREATE TABLE public.activity_streams (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  activity_id uuid NOT NULL,
  provider USER-DEFINED NOT NULL,
  data_type USER-DEFINED NOT NULL,
  values ARRAY NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT activity_streams_pkey PRIMARY KEY (id),
  CONSTRAINT activity_streams_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES public.activities(id)
);
CREATE TABLE public.weather_cache (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  cache_type text NOT NULL CHECK (cache_type = ANY (ARRAY['current'::text, 'forecast'::text])),
  data jsonb NOT NULL,
  fetched_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT weather_cache_pkey PRIMARY KEY (id)
);
