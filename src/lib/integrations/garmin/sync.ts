/**
 * Synchronisation Garmin par lots.
 *
 * Un appel traite ce qu'il peut dans son budget de temps, puis indique s'il
 * reste du travail : l'interface relance jusqu'à `done`. La reprise est sûre,
 * car une activité importée est reconnue par son identifiant et la santé avance
 * jour par jour grâce à un curseur.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, InsertTables } from "@/types/database";
import { loadUserThresholds } from "@/lib/calculations/manual-activity";
import { matchPlannedWorkout, type SyncState } from "@/lib/integrations/sync-helpers";
import { addDays, daysBetween } from "@/lib/dates";
import {
  findCrossSourceDuplicate,
  mapGarminActivity,
  mapGarminDay,
  parseGarminStreams,
  type ExistingActivity,
  type GarminStreams,
} from "./mappers";
import { GarminApiError, type GarminProvider } from "./provider";

type DB = SupabaseClient<Database>;

/** 120 jours ≈ 3 × la constante de temps du CTL (42 j). */
export const HISTORY_DAYS = 120;
export const HEALTH_HISTORY_DAYS = 30;
/** Recouvrement : montres synchronisées en retard, sommeil recalculé. */
const ACTIVITY_OVERLAP_DAYS = 14;
const HEALTH_OVERLAP_DAYS = 2;

export interface GarminSyncResult {
  synced: number;
  matchedToPlan: number;
  skipped: number;
  failed: number;
  healthDays: number;
  done: boolean;
  remaining: number;
}

export async function syncGarmin(params: {
  supabase: DB;
  userId: string;
  provider: GarminProvider;
  state: SyncState;
  config: { activities: boolean; health: boolean };
  today: string;
  deadline: number; // epoch ms
}): Promise<GarminSyncResult> {
  const { supabase, userId, provider, state, config, today, deadline } = params;
  const result: GarminSyncResult = {
    synced: 0,
    matchedToPlan: 0,
    skipped: 0,
    failed: 0,
    healthDays: 0,
    done: true,
    remaining: 0,
  };
  const outOfTime = () => Date.now() > deadline;

  // ── Santé d'abord : peu d'appels au quotidien, et utile au coach dès le matin
  if (config.health) {
    const cursor =
      typeof state.garmin_health_through === "string" ? state.garmin_health_through : null;
    const oldest = addDays(today, -(HEALTH_HISTORY_DAYS - 1));
    let date = cursor ? addDays(cursor, -HEALTH_OVERLAP_DAYS) : oldest;
    if (date < oldest) date = oldest;

    while (date <= today) {
      if (outOfTime()) {
        result.done = false;
        result.remaining += daysBetween(date, today) + 1;
        break;
      }
      const patch = mapGarminDay(await provider.getDayHealth(date));
      if (patch) {
        // L'upsert ne touche que les colonnes fournies : le ressenti saisi reste.
        const { error } = await supabase
          .from("daily_metrics")
          .upsert(
            { user_id: userId, date, ...patch, source: "garmin" },
            { onConflict: "user_id,date" }
          );
        if (error) throw new Error(`Enregistrement santé impossible (${error.code})`);
        result.healthDays++;
      }
      state.garmin_health_through = date;
      date = addDays(date, 1);
    }
  }

  if (!config.activities) return result;

  // ── Activités
  const historyDone = state.garmin_history_done === true;
  const from = addDays(today, -(historyDone ? ACTIVITY_OVERLAP_DAYS : HISTORY_DAYS));
  // +1 jour : une activité locale peut déjà être datée du lendemain côté serveur.
  const remote = await provider.listActivities(from, addDays(today, 1));

  const { data: existing, error: existingError } = await supabase
    .from("activities")
    .select("id, source, external_id, completed_date, actual_duration_minutes")
    .eq("user_id", userId)
    .not("external_id", "is", null)
    .gte("scheduled_date", addDays(from, -1))
    .limit(5000);
  if (existingError) throw new Error(`Lecture des activités impossible (${existingError.code})`);
  const known = (existing ?? []) as ExistingActivity[];
  const importedIds = new Set(
    known.filter((e) => e.source === "garmin").map((e) => e.external_id)
  );

  const fresh = remote.filter((a) => a.activityId && !importedIds.has(String(a.activityId)));
  result.skipped = remote.length - fresh.length;
  // Du plus ancien au plus récent, pour une reprise ordonnée.
  fresh.sort((a, b) => a.startTimeGMT.localeCompare(b.startTimeGMT));

  if (fresh.length > 0) {
    const thresholds = await loadUserThresholds(supabase, userId);
    if (thresholds.hrRest === undefined) {
      // FC repos non saisie : médiane mesurée par la montre, pas une valeur supposée.
      const { data: rest } = await supabase
        .from("daily_metrics")
        .select("resting_hr")
        .eq("user_id", userId)
        .not("resting_hr", "is", null)
        .order("date", { ascending: false })
        .limit(30);
      const values = (rest ?? []).map((r) => r.resting_hr as number).sort((a, b) => a - b);
      if (values.length >= 5) thresholds.hrRest = values[Math.floor(values.length / 2)];
    }
    const { data: sports } = await supabase.from("sports").select("id, name");
    const sportIds = new Map((sports ?? []).map((s) => [s.name, s.id]));

    for (let i = 0; i < fresh.length; i++) {
      if (outOfTime()) {
        result.done = false;
        result.remaining += fresh.length - i;
        break;
      }
      const activity = fresh[i];
      try {
        // Évite l'appel de détail si la séance vient déjà d'une autre source.
        const preview = mapGarminActivity(activity, {}, thresholds);
        if (findCrossSourceDuplicate(preview.data, known)) {
          result.skipped++;
          continue;
        }
        const streams = parseGarminStreams(
          await provider.getActivityDetails(activity.activityId)
        );
        const { sport, data } = mapGarminActivity(activity, streams, thresholds);
        const sportId = sportIds.get(sport) ?? sportIds.get("other");
        if (!sportId) throw new GarminApiError("Table des sports incomplète.");

        let activityId = await matchPlannedWorkout(supabase, {
          userId,
          sportId,
          scheduledDate: data.scheduled_date,
          data,
        });
        if (activityId) {
          result.matchedToPlan++;
        } else {
          const { data: inserted, error } = await supabase
            .from("activities")
            .insert({ user_id: userId, sport_id: sportId, ...data })
            .select("id")
            .single();
          if (error?.code === "23505") {
            result.skipped++; // importée entre-temps
            continue;
          }
          if (error || !inserted) throw new Error(error?.code ?? "insert");
          activityId = inserted.id;
        }
        result.synced++;
        await saveStreams(supabase, activityId, streams);
      } catch (error) {
        // Jeton refusé, limite d'appels ou panne : on arrête tout, sans insister.
        if (error instanceof Error && error.name.startsWith("Garmin")) throw error;
        result.failed++;
        console.error(
          "Garmin sync: activité ignorée",
          error instanceof Error ? error.message : "erreur"
        );
      }
    }
  }
  if (result.done && result.failed === 0) state.garmin_history_done = true;
  return result;
}

async function saveStreams(supabase: DB, activityId: string, streams: GarminStreams) {
  const rows = Object.entries(streams).map(([type, values]) => ({
    activity_id: activityId,
    provider: "garmin" as const,
    data_type: type,
    values,
  })) as InsertTables<"activity_streams">[];
  if (rows.length === 0) return;
  const { error } = await supabase
    .from("activity_streams")
    .upsert(rows, { onConflict: "activity_id,data_type" });
  if (error) console.error("Garmin sync: courbes non enregistrées", error.code);
}
