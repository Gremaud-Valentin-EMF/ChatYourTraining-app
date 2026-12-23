import type { WeatherContext } from "@/lib/integrations/weather";
import type { WeekdayKey } from "@/lib/dates";
import type { CoachMemoryCategory } from "@/types/database";

export const INTENSITIES = [
  "recovery",
  "endurance",
  "tempo",
  "threshold",
  "vo2max",
  "anaerobic",
] as const;
export type Intensity = (typeof INTENSITIES)[number];

export const isHard = (intensity: string | null | undefined) =>
  ["threshold", "vo2max", "anaerobic"].includes(intensity ?? "");

export interface SportProfile {
  slug: string;
  label: string;
  level: string | null;
  vma_kmh: number | null;
  ftp_watts: number | null;
  threshold_pace_per_km: number | null;
  css_per_100m: number | null;
}

export interface ObjectiveState {
  id: string;
  name: string;
  priority: string;
  family: string | null;
  type: string | null;
  sport: string | null;
  date: string | null;
  days_remaining: number | null;
  target_time: string | null;
  notes: string | null;
  metadata: unknown;
}

export interface MetricDay {
  date: string;
  source: string | null;
  recovery_score: number | null;
  recovery_source: string | null;
  hrv_ms: number | null;
  resting_hr: number | null;
  sleep_duration_minutes: number | null;
  sleep_needed_minutes: number | null;
  sleep_score: number | null;
  avg_stress: number | null;
  body_battery_high: number | null;
  body_battery_low: number | null;
  fatigue_level: number | null;
  stress_level: number | null;
  mood: number | null;
  notes: string | null;
}

export interface ActivityState {
  id: string;
  date: string;
  sport: string;
  title: string;
  description: string | null;
  status: "planned" | "completed" | "skipped" | "in_progress";
  minutes: number | null;
  planned_minutes: number | null;
  distance_km: number | null;
  elevation_m: number | null;
  intensity: string | null;
  /** null = charge inconnue (jamais 0 par défaut). */
  tss: number | null;
  planned_tss: number | null;
  tss_type: string | null;
  rpe: number | null;
  avg_hr: number | null;
  avg_power: number | null;
  plan_id: string | null;
}

export interface LoadPoint {
  date: string;
  ctl: number;
  atl: number;
  tsb: number;
}

export interface MemoryState {
  id: string;
  category: CoachMemoryCategory;
  content: string;
  review_at: string | null;
}

export interface DayAvailability {
  available: boolean;
  /** Durée totale des créneaux, null si non précisée. */
  minutes: number | null;
  slots: string | null;
}

export interface AthleteState {
  today: string;
  time: string;
  timezone: string;
  first_name: string | null;
  profile: {
    age: number | null;
    gender: string | null;
    weight_kg: number | null;
    height_cm: number | null;
    hr_max: number | null;
    hr_rest: number | null;
    lthr: number | null;
    goal: string | null;
    weekly_hours: number | null;
  };
  sports: SportProfile[];
  availability: Partial<Record<WeekdayKey, DayAvailability>>;
  objectives: ObjectiveState[];
  metrics: MetricDay[]; // ordre chronologique
  activities: ActivityState[]; // ordre chronologique
  load: LoadPoint[]; // jusqu'à aujourd'hui
  memories: MemoryState[];
  weather: WeatherContext | null;
  garmin: { connected: boolean; last_sync_at: string | null };
  /** Lectures en échec : à signaler, pas à confondre avec une absence. */
  unavailable: string[];
}
