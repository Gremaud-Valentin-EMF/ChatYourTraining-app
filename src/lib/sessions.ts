/** Création et validation manuelles des séances (US-14, 19, 20, 21). */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import {
  computeManualTSS,
  deriveActivityStatus,
  loadUserThresholds,
  parsePaceToSeconds,
} from "@/lib/calculations/manual-activity";
import { recomputeAndStoreTrainingLoad } from "@/lib/calculations/persist-training-load";
import { estimateTSSFromRPE, type TSSSType } from "@/lib/calculations/training-load";

type DB = SupabaseClient<Database>;

export const INTENSITY_OPTIONS = [
  { value: "recovery", label: "Récupération" },
  { value: "endurance", label: "Endurance" },
  { value: "tempo", label: "Tempo" },
  { value: "threshold", label: "Seuil" },
  { value: "vo2max", label: "VO2max" },
  { value: "anaerobic", label: "Anaérobie" },
];

/** RPE attendu pour une intensité planifiée. */
const PLANNED_RPE: Record<string, number> = {
  recovery: 2,
  endurance: 4,
  tempo: 6,
  threshold: 7,
  vo2max: 9,
  anaerobic: 10,
};

export function plannedRpe(activity: { rpe?: number | null; intensity?: string | null }) {
  return activity.rpe || PLANNED_RPE[activity.intensity ?? ""] || null;
}

export function manualFields(raw: Json | null | undefined): Record<string, Json | undefined> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const manual = raw._manual;
  return manual && typeof manual === "object" && !Array.isArray(manual) ? manual : {};
}

/** Charge prévue : champ dédié, ou `tss` pour les plans créés avant ce champ. */
export function getPlannedTss(a: {
  status: string;
  tss: number | null;
  manual?: unknown;
}): number | null {
  const value = (a.manual as { planned_tss?: unknown } | null | undefined)?.planned_tss;
  if (typeof value === "number") return value;
  return a.status !== "completed" ? a.tss : null;
}

export interface SessionForm {
  title: string;
  sportId: string;
  plannedDate: string;
  realizedDate: string;
  duration: string;
  distance: string;
  elevation: string;
  pace: string;
  normalizedPower: string;
  avgPower: string;
  avgHr: string;
  maxHr: string;
  intensity: string;
  rpe: number;
}

/** Premier message d'erreur du formulaire, ou null. */
export function validateSession(
  form: Pick<SessionForm, "plannedDate" | "realizedDate" | "duration">,
  today: string
): string | null {
  if (form.realizedDate && form.realizedDate > today) {
    return "Une activité réalisée ne peut pas être dans le futur. Utilisez le statut planned.";
  }
  if (!form.realizedDate && form.plannedDate && form.plannedDate < today) {
    return "Une séance planifiée doit être à une date future. Utilisez le statut completed pour enregistrer une séance déjà effectuée.";
  }
  if (form.duration !== "" && !(Number(form.duration) > 0)) {
    return "La durée doit être supérieure à 0";
  }
  if (form.realizedDate && form.duration === "") {
    return "La durée doit être supérieure à 0";
  }
  return null;
}

const int = (v: string) => (v && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);

/** Crée la séance et renvoie sa date dans le calendrier. */
export async function createSession(
  supabase: DB,
  userId: string,
  form: SessionForm,
  sportSlug: string,
  notes: string,
  today: string
): Promise<string> {
  const invalid = validateSession(form, today);
  if (invalid) throw new Error(invalid);
  const { status, scheduledDate, completedDate } = deriveActivityStatus({
    plannedDate: form.plannedDate,
    realizedDate: form.realizedDate,
    todayStr: today,
  });
  if (!scheduledDate) throw new Error("Choisissez une date.");

  const realized = status === "completed";
  const duration = int(form.duration);
  const distance = form.distance ? Number(form.distance) || null : null;
  const np = int(form.normalizedPower) ?? undefined;
  const pace = parsePaceToSeconds(form.pace);
  const rpe = realized && form.rpe >= 1 ? form.rpe : undefined;

  const load = duration
    ? computeManualTSS(
        {
          sportSlug,
          durationMinutes: duration,
          distanceKm: distance ?? undefined,
          avgPaceSecondsPerKm: pace,
          normalizedPower: np,
          avgPowerWatts: int(form.avgPower) ?? undefined,
          avgHr: int(form.avgHr) ?? undefined,
          // Une séance planifiée sans autre mesure est estimée par son intensité.
          rpe: realized ? rpe : (plannedRpe({ intensity: form.intensity }) ?? undefined),
        },
        await loadUserThresholds(supabase, userId)
      )
    : null;

  const base = {
    user_id: userId,
    title: form.title.trim(),
    sport_id: form.sportId,
    scheduled_date: scheduledDate,
    description: notes.trim() || null,
    intensity: (form.intensity || null) as never,
    source: "manual" as const,
    status,
  };
  const manual: Record<string, number> = {};
  if (!realized) {
    const elevation = int(form.elevation);
    if (elevation) manual.planned_elevation_m = elevation;
    if (pace) manual.planned_pace_seconds = pace;
    if (load && load.tss > 0) manual.planned_tss = load.tss;
  }

  const { error } = await supabase.from("activities").insert(
    realized
      ? {
          ...base,
          completed_date: `${completedDate}T12:00:00`,
          actual_duration_minutes: duration,
          actual_distance_km: distance,
          elevation_gain_m: int(form.elevation),
          avg_hr: int(form.avgHr),
          max_hr: int(form.maxHr),
          avg_power_watts: int(form.avgPower),
          avg_pace_per_km: form.pace || null,
          rpe: rpe ?? null,
          tss: load?.tss ?? null,
          tss_type: load?.type ?? null,
          raw_data: np ? { _calculated: { normalized_power: np } } : null,
        }
      : {
          ...base,
          planned_duration_minutes: duration,
          planned_distance_km: distance,
          raw_data: Object.keys(manual).length > 0 ? { _manual: manual } : null,
        }
  );
  if (error) throw new Error("La séance n'a pas pu être enregistrée. Réessayez.");
  if (realized) await recomputeAndStoreTrainingLoad(supabase, userId);
  return scheduledDate;
}

export function canMarkDone(
  activity: { status: string; scheduled_date: string },
  today: string
): boolean {
  return (
    ["planned", "in_progress", "skipped"].includes(activity.status) &&
    activity.scheduled_date <= today
  );
}

/** TSS d'une séance validée à la main (US-21). */
export function completedTss(params: {
  durationMinutes: number | null;
  rpe: number | null;
  expectedRpe: number | null;
  plannedTss: number | null;
}): { tss: number; type: TSSSType } {
  const { durationMinutes, rpe, expectedRpe, plannedTss } = params;
  // Effort conforme au prévu : la charge prévue reste valable.
  if (plannedTss && (rpe === null || rpe === expectedRpe)) {
    return { tss: Math.round(plannedTss), type: "rpe" };
  }
  const used = rpe ?? expectedRpe;
  if (!used || !durationMinutes) return { tss: 0, type: "estimated" };
  return {
    tss: Math.round(estimateTSSFromRPE({ rpe: used, durationSeconds: durationMinutes * 60 })),
    type: "rpe",
  };
}

/** Marque une séance comme faite. `usedEstimate` : aucun RPE saisi (US-21). */
export async function markSessionDone(
  supabase: DB,
  userId: string,
  activityId: string,
  rpe: number | null,
  today: string
): Promise<{ usedEstimate: boolean }> {
  const { data: a } = await supabase
    .from("activities")
    .select(
      "status, scheduled_date, planned_duration_minutes, actual_duration_minutes, planned_distance_km, actual_distance_km, tss, rpe, intensity, raw_data"
    )
    .eq("id", activityId)
    .eq("user_id", userId)
    .single();
  if (!a || !canMarkDone(a, today)) {
    throw new Error("Cette séance ne peut pas être marquée comme faite.");
  }
  const duration = a.actual_duration_minutes ?? a.planned_duration_minutes;
  const expected = plannedRpe(a);
  const load = completedTss({
    durationMinutes: duration,
    rpe,
    expectedRpe: expected,
    plannedTss: getPlannedTss({ ...a, manual: manualFields(a.raw_data) }),
  });
  const { data: updated, error } = await supabase
    .from("activities")
    .update({
      status: "completed",
      // Faute d'autre indication, la séance a eu lieu le jour prévu.
      completed_date: `${a.scheduled_date}T12:00:00`,
      actual_duration_minutes: duration,
      actual_distance_km: a.actual_distance_km ?? a.planned_distance_km,
      rpe: rpe ?? expected,
      tss: load.tss,
      tss_type: load.type,
      first_viewed_at: new Date().toISOString(),
    })
    .eq("id", activityId)
    .eq("user_id", userId)
    .eq("status", a.status)
    .select("id");
  if (error || !updated?.length) {
    throw new Error("La séance n'a pas pu être mise à jour. Réessayez.");
  }
  await recomputeAndStoreTrainingLoad(supabase, userId);
  return { usedEstimate: rpe === null };
}

/** Champs à enregistrer quand l'athlète change le RPE d'une séance réalisée. */
export function rpeUpdate(
  activity: {
    tss_type: string | null;
    actual_duration_minutes: number | null;
    planned_duration_minutes: number | null;
  },
  rpe: number
): { rpe: number | null; tss?: number; tss_type?: TSSSType } {
  const value = Math.min(10, Math.max(0, Math.round(rpe))) || null;
  // Une charge mesurée (puissance, allure, FC) prime sur le ressenti.
  if (activity.tss_type && !["estimated", "rpe"].includes(activity.tss_type)) {
    return { rpe: value };
  }
  const minutes = activity.actual_duration_minutes ?? activity.planned_duration_minutes ?? 0;
  if (!value || !minutes) return { rpe: value, tss: 0, tss_type: "estimated" };
  return {
    rpe: value,
    tss: Math.round(estimateTSSFromRPE({ rpe: value, durationSeconds: minutes * 60 })),
    tss_type: "rpe",
  };
}
