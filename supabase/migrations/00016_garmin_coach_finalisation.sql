-- Finalisation : source Garmin, coach IA outillé, objectifs par sport, sécurité.
-- Idempotente. N'efface aucune donnée. À exécuter après une sauvegarde.

-- 1. Colonne utilisée par l'application mais absente des migrations précédentes
ALTER TABLE public.integrations
  ADD COLUMN IF NOT EXISTS sync_config JSONB DEFAULT NULL;

-- 2. Mesures de santé Garmin
ALTER TABLE public.daily_metrics
  ADD COLUMN IF NOT EXISTS body_battery_wake INTEGER,
  ADD COLUMN IF NOT EXISTS body_battery_high INTEGER,
  ADD COLUMN IF NOT EXISTS body_battery_low INTEGER,
  ADD COLUMN IF NOT EXISTS avg_stress INTEGER,
  ADD COLUMN IF NOT EXISTS steps INTEGER,
  -- Origine du score de récupération : whoop, training_readiness, body_battery…
  ADD COLUMN IF NOT EXISTS recovery_source TEXT;

COMMENT ON COLUMN public.daily_metrics.avg_stress IS
  'Stress moyen Garmin (0-100), distinct de stress_level (ressenti, 1-10).';

-- 3. Objectifs rattachés à un sport
ALTER TABLE public.objectives
  ADD COLUMN IF NOT EXISTS sport_id UUID REFERENCES public.sports(id) ON DELETE SET NULL;

-- 4. Séances issues d'un plan du coach (seules remplaçables par un nouveau plan)
ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS plan_id UUID;
CREATE INDEX IF NOT EXISTS idx_activities_plan
  ON public.activities (user_id, plan_id) WHERE plan_id IS NOT NULL;

-- 5. Un même entraînement externe ne peut être importé qu'une fois.
--    Si des doublons existent déjà, l'index n'est pas créé et un avis est émis.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.activities
    WHERE external_id IS NOT NULL
    GROUP BY user_id, source, external_id HAVING COUNT(*) > 1
  ) THEN
    RAISE WARNING 'Doublons (user_id, source, external_id) détectés : index unique non créé. À nettoyer puis relancer.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_activities_external
      ON public.activities (user_id, source, external_id);
  END IF;
END $$;

-- 6. Chat : propositions persistées (plan, adaptation), sources, accueil unique
ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS attachment JSONB DEFAULT NULL;
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS coach_welcomed_at TIMESTAMPTZ DEFAULT NULL;

DROP POLICY IF EXISTS "Users can update own chat messages" ON public.chat_messages;
CREATE POLICY "Users can update own chat messages" ON public.chat_messages
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM public.chat_sessions s
            WHERE s.id = chat_messages.session_id AND s.user_id = auth.uid())
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM public.chat_sessions s
            WHERE s.id = chat_messages.session_id AND s.user_id = auth.uid())
  );

-- 7. Mémoire du coach (blessures, matériel, contraintes, préférences)
CREATE TABLE IF NOT EXISTS public.coach_memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('injury', 'equipment', 'constraint', 'preference', 'other')),
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 300),
  review_at DATE,
  source_message_id UUID REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_coach_memories_user ON public.coach_memories (user_id, created_at DESC);
ALTER TABLE public.coach_memories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage own coach memories" ON public.coach_memories;
CREATE POLICY "Users can manage own coach memories" ON public.coach_memories
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 8. Verrouillage de connexion côté serveur : accessible au seul service-role
CREATE TABLE IF NOT EXISTS public.login_attempts (
  email_hash TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  first_failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ
);
ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.login_attempts FROM anon, authenticated;

-- Incrément atomique : 5 échecs en 15 minutes → blocage 15 minutes
CREATE OR REPLACE FUNCTION public.register_failed_login(p_email_hash TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
  INSERT INTO login_attempts AS la (email_hash, failed_count, first_failed_at)
  VALUES (p_email_hash, 1, NOW())
  ON CONFLICT (email_hash) DO UPDATE SET
    failed_count = CASE WHEN la.first_failed_at < NOW() - INTERVAL '15 minutes'
                        THEN 1 ELSE la.failed_count + 1 END,
    first_failed_at = CASE WHEN la.first_failed_at < NOW() - INTERVAL '15 minutes'
                           THEN NOW() ELSE la.first_failed_at END,
    locked_until = CASE WHEN la.first_failed_at >= NOW() - INTERVAL '15 minutes'
                             AND la.failed_count + 1 >= 5
                        THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
  RETURNING locked_until;
$$;
REVOKE ALL ON FUNCTION public.register_failed_login(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_failed_login(TEXT) TO service_role;

-- 9. Acceptation d'un plan : suppression de l'ancien plan et insertion atomiques.
--    SECURITY INVOKER : les politiques RLS de l'utilisateur s'appliquent.
CREATE OR REPLACE FUNCTION public.accept_training_plan(
  p_message_id UUID, p_plan_id UUID, p_today DATE, p_sessions JSONB
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_count INTEGER;
  v_first DATE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;

  -- Verrouille la proposition : un double clic ne crée pas deux fois le plan
  UPDATE chat_messages
     SET attachment = jsonb_set(attachment, '{status}', '"accepted"')
   WHERE id = p_message_id
     AND attachment->>'type' = 'plan'
     AND attachment->>'status' = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'proposal_not_pending'; END IF;

  SELECT MIN((s->>'date')::date) INTO v_first FROM jsonb_array_elements(p_sessions) s;
  IF v_first IS NULL OR v_first < p_today THEN RAISE EXCEPTION 'past_session'; END IF;

  DELETE FROM activities
   WHERE user_id = auth.uid() AND status = 'planned'
     AND plan_id IS NOT NULL AND scheduled_date >= v_first;

  INSERT INTO activities (user_id, sport_id, title, description, scheduled_date, status,
                          planned_duration_minutes, intensity, raw_data, source, plan_id)
  SELECT auth.uid(), (s->>'sport_id')::uuid, s->>'title', s->>'description', (s->>'date')::date,
         'planned', (s->>'duration_minutes')::int, s->>'intensity', jsonb_build_object('_manual', jsonb_build_object('planned_tss', (s->>'tss')::int)),
         'manual', p_plan_id
  FROM jsonb_array_elements(p_sessions) s;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END $$;

-- 10. Application d'une adaptation : toutes les séances ou aucune
CREATE OR REPLACE FUNCTION public.apply_plan_adaptation(
  p_message_id UUID, p_today DATE, p_changes JSONB
) RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  c JSONB;
  v_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated'; END IF;
  UPDATE chat_messages
     SET attachment = jsonb_set(attachment, '{status}', '"accepted"')
   WHERE id = p_message_id
     AND attachment->>'type' = 'adaptation'
     AND attachment->>'status' = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'proposal_not_pending'; END IF;

  FOR c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    IF c->>'action' = 'cancel' THEN
      DELETE FROM activities
       WHERE id = (c->>'activity_id')::uuid AND user_id = auth.uid()
         AND status = 'planned' AND scheduled_date >= p_today;
    ELSE
      IF (c->>'date')::date < p_today THEN RAISE EXCEPTION 'past_session'; END IF;
      UPDATE activities SET
        sport_id = (c->>'sport_id')::uuid,
        title = c->>'title',
        description = c->>'description',
        scheduled_date = (c->>'date')::date,
        planned_duration_minutes = (c->>'duration_minutes')::int,
        intensity = c->>'intensity',
        tss = NULL,
        raw_data = COALESCE(raw_data, '{}'::jsonb) || jsonb_build_object('_manual',
          COALESCE(raw_data->'_manual', '{}'::jsonb)
          || jsonb_build_object('planned_tss', (c->>'tss')::int))
       WHERE id = (c->>'activity_id')::uuid AND user_id = auth.uid()
         AND status = 'planned' AND scheduled_date >= p_today;
    END IF;
    IF NOT FOUND THEN RAISE EXCEPTION 'session_not_modifiable'; END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

REVOKE ALL ON FUNCTION public.accept_training_plan(UUID, UUID, DATE, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.apply_plan_adaptation(UUID, DATE, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_training_plan(UUID, UUID, DATE, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.apply_plan_adaptation(UUID, DATE, JSONB) TO authenticated;

-- 11. Sécurité : la vue s'exécutait avec les droits de son propriétaire et
--     contournait donc RLS (tous les profils lisibles par tout compte connecté).
ALTER VIEW public.user_dashboard_summary SET (security_invoker = true);
REVOKE ALL ON public.user_dashboard_summary FROM anon;

-- 12. Cache météo : lecture/écriture par le serveur uniquement (service-role)
ALTER TABLE public.weather_cache ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.weather_cache FROM anon, authenticated;
