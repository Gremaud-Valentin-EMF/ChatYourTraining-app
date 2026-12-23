/**
 * Assemble l'état réel de l'athlète. Chaque valeur garde sa date ; ce qui
 * manque vaut null. Aucune valeur par défaut n'est fabriquée ici.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/types/database";
import { extendTrainingLoad } from "@/lib/calculations/training-load";
import { getWeatherContext } from "@/lib/integrations/weather";
import {
  addDays,
  daysBetween,
  safeTimezone,
  todayIn,
  WEEKDAY_KEYS,
} from "@/lib/dates";
import { getPlannedTss } from "@/lib/sessions";
import type { ActivityState, AthleteState, DayAvailability } from "./types";

type DB = SupabaseClient<Database>;
const HISTORY_DAYS = 120;
const FUTURE_DAYS = 120;

export const ACTIVITY_COLUMNS =
  "id, title, description, scheduled_date, status, planned_duration_minutes, actual_duration_minutes, planned_distance_km, actual_distance_km, elevation_gain_m, intensity, tss, tss_type, rpe, avg_hr, avg_power_watts, plan_id, manual:raw_data->_manual, sports(name)";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toActivityState(a: any): ActivityState {
  const completed = a.status === "completed";
  const unknownLoad = a.tss === null || (a.tss_type === "estimated" && !a.tss);
  return {
    id: a.id,
    date: a.scheduled_date,
    sport: a.sports?.name ?? "other",
    title: a.title,
    description: a.description?.slice(0, 600) ?? null,
    status: a.status,
    minutes: completed ? (a.actual_duration_minutes ?? null) : null,
    planned_minutes: a.planned_duration_minutes ?? null,
    distance_km: (completed ? a.actual_distance_km : a.planned_distance_km) ?? null,
    elevation_m: a.elevation_gain_m ?? null,
    intensity: a.intensity ?? null,
    tss: completed && !unknownLoad ? a.tss : null,
    planned_tss: getPlannedTss(a),
    tss_type: a.tss_type ?? null,
    rpe: completed ? a.rpe || null : null,
    avg_hr: a.avg_hr ?? null,
    avg_power: a.avg_power_watts ?? null,
    plan_id: a.plan_id ?? null,
  };
}

const toMinutes = (hhmm: unknown): number | null => {
  const m = typeof hhmm === "string" ? hhmm.match(/^(\d{1,2}):(\d{2})/) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** `{ monday: { enabled, slots: [{ start, end }] } }` → jours lisibles. */
export function parseAvailability(raw: unknown): AthleteState["availability"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: AthleteState["availability"] = {};
  for (const day of WEEKDAY_KEYS) {
    const value = (raw as Record<string, { enabled?: boolean; slots?: unknown }>)[day];
    if (!value || typeof value !== "object") continue;
    const slots = (Array.isArray(value.slots) ? value.slots : []) as {
      start?: string;
      end?: string;
    }[];
    let minutes = 0;
    const labels: string[] = [];
    for (const slot of slots) {
      const start = toMinutes(slot.start);
      const end = toMinutes(slot.end);
      if (start === null || end === null || end <= start) continue;
      minutes += end - start;
      labels.push(`${slot.start}-${slot.end}`);
    }
    out[day] = {
      available: value.enabled !== false,
      minutes: minutes || null,
      slots: labels.join(", ") || null,
    } satisfies DayAvailability;
  }
  // Tout désactivé = formulaire jamais rempli, et non « jamais disponible ».
  return Object.values(out).some((d) => d?.available) ? out : {};
}

function ageOn(birthDate: string | null | undefined, today: string): number | null {
  if (!birthDate) return null;
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5, 10) ? years - 1 : years;
}

export async function loadAthleteState(
  supabase: DB,
  userId: string,
  requestedTimezone?: string | null,
  options: { weather?: boolean } = {}
): Promise<AthleteState> {
  const timezone = safeTimezone(requestedTimezone);
  const today = todayIn(timezone);
  const unavailable: string[] = [];
  /** Une lecture en échec est signalée, jamais confondue avec une absence. */
  async function read<R extends { data: unknown; error: { code?: string } | null }>(
    label: string,
    query: PromiseLike<R>
  ): Promise<R["data"]> {
    const { data, error } = await query;
    if (error) {
      console.error(`Coach: lecture impossible (${label})`, error.code);
      unavailable.push(label);
    }
    return data;
  }

  const [user, physio, sports, objectives, metrics, activities, load, memories, garmin] =
    await Promise.all([
      read("profil", supabase.from("users").select("*").eq("id", userId).maybeSingle()),
      read(
        "seuils",
        supabase.from("physiological_data").select("*").eq("user_id", userId).maybeSingle()
      ),
      read("sports", supabase.from("user_sports").select("*, sports(name, name_fr)").eq("user_id", userId)),
      read(
        "objectifs",
        supabase
          .from("objectives")
          .select("*")
          .eq("user_id", userId)
          .eq("status", "active")
          .order("priority")
      ),
      read(
        "santé",
        supabase
          .from("daily_metrics")
          .select("*")
          .eq("user_id", userId)
          .gte("date", addDays(today, -90))
          .lte("date", today)
          .order("date")
      ),
      read(
        "séances",
        supabase
          .from("activities")
          .select(ACTIVITY_COLUMNS)
          .eq("user_id", userId)
          .gte("scheduled_date", addDays(today, -HISTORY_DAYS))
          .lte("scheduled_date", addDays(today, FUTURE_DAYS))
          .order("scheduled_date")
          .limit(1000)
      ),
      read(
        "charge",
        supabase
          .from("training_load")
          .select("date, ctl, atl, tsb")
          .eq("user_id", userId)
          .lte("date", today)
          .order("date", { ascending: false })
          .limit(HISTORY_DAYS)
      ),
      read(
        "mémoire",
        supabase
          .from("coach_memories")
          .select("id, category, content, review_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(50)
      ),
      read(
        "connexion Garmin",
        supabase
          .from("integrations")
          .select("is_active, last_sync_at")
          .eq("user_id", userId)
          .eq("provider", "garmin")
          .maybeSingle()
      ),
    ]);

  let weather: AthleteState["weather"] = null;
  if (options.weather !== false && user?.latitude != null && user?.longitude != null) {
    try {
      weather = await getWeatherContext(Number(user.latitude), Number(user.longitude));
    } catch {
      unavailable.push("météo");
    }
  }

  type SportRow = Tables<"user_sports"> & {
    sports: { name: string; name_fr: string } | null;
  };
  const sportRows = (sports ?? []) as unknown as SportRow[];
  // Le volume saisi est global et recopié sur chaque sport : ne jamais l'additionner.
  const hours = sportRows.map((s) => Number(s.target_hours_per_week) || 0);

  return {
    today,
    time: new Date().toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    }),
    timezone,
    first_name: user?.full_name?.trim().split(/\s+/)[0] || null,
    profile: {
      age: ageOn(physio?.birth_date, today),
      gender: user?.gender ?? null,
      weight_kg: physio?.weight_kg ?? null,
      height_cm: physio?.height_cm ?? null,
      hr_max: physio?.hr_max ?? null,
      hr_rest: physio?.hr_rest ?? null,
      lthr: physio?.lthr ?? null,
      goal: user?.training_goal ?? null,
      weekly_hours: Math.max(0, ...hours) || null,
    },
    sports: sportRows.map((s) => ({
      slug: s.sports?.name ?? "other",
      label: s.sports?.name_fr ?? "Autre",
      level: s.level ?? null,
      vma_kmh: Number(s.vma_kmh) || null,
      ftp_watts: s.ftp_watts || null,
      threshold_pace_per_km: s.threshold_pace_per_km || null,
      css_per_100m: s.css_per_100m || null,
    })),
    availability: parseAvailability(user?.training_availability),
    objectives: (objectives ?? [])
      .map((o) => {
        const date = o.event_date ?? o.target_date ?? null;
        return {
          id: o.id,
          name: (o.metadata as { event_name?: string } | null)?.event_name || o.name,
          priority: o.priority ?? "B",
          family: o.family ?? null,
          type: o.event_type ?? o.name,
          sport: sportRows.find((s) => s.sport_id === o.sport_id)?.sports?.name ?? null,
          date,
          days_remaining: date ? daysBetween(today, date) : null,
          target_time: o.target_time ?? null,
          notes: o.notes ?? null,
          metadata: o.metadata ?? null,
        };
      })
      .filter((o) => o.days_remaining === null || o.days_remaining >= 0)
      .sort(
        (a, b) =>
          a.priority.localeCompare(b.priority) ||
          (a.days_remaining ?? 9999) - (b.days_remaining ?? 9999)
      ),
    metrics: (metrics ?? []).map((m) => ({
      date: m.date,
      source: m.source,
      recovery_score: m.recovery_score,
      recovery_source: m.recovery_source ?? (m.source === "whoop" ? "whoop" : null),
      hrv_ms: m.hrv_ms || null,
      resting_hr: m.resting_hr || null,
      sleep_duration_minutes: m.sleep_duration_minutes || null,
      sleep_needed_minutes: m.sleep_needed_minutes || null,
      sleep_score: m.sleep_score,
      avg_stress: m.avg_stress,
      body_battery_high: m.body_battery_high,
      body_battery_low: m.body_battery_low,
      fatigue_level: m.fatigue_level,
      stress_level: m.stress_level,
      mood: m.mood,
      notes: m.notes?.slice(0, 300) ?? null,
    })),
    activities: (activities ?? []).map(toActivityState),
    load: extendTrainingLoad(
      (load ?? [])
        .map((l) => ({
          date: l.date,
          ctl: Number(l.ctl),
          atl: Number(l.atl),
          tsb: Number(l.tsb),
        }))
        .reverse(),
      today
    ),
    memories: memories ?? [],
    weather,
    garmin: {
      connected: Boolean(garmin?.is_active),
      last_sync_at: garmin?.last_sync_at ?? null,
    },
    unavailable,
  };
}
