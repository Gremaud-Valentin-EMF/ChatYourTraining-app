import { addDays } from "@/lib/dates";
import type { ActivityState, AthleteState, MetricDay } from "@/lib/coach/types";

export const TODAY = "2026-06-17"; // mercredi
export const USER = "user-1";

export const metric = (date: string, over: Partial<MetricDay> = {}): MetricDay => ({
  date, source: "garmin", recovery_score: null, recovery_source: null, hrv_ms: null,
  resting_hr: null, sleep_duration_minutes: null, sleep_needed_minutes: null, sleep_score: null,
  avg_stress: null, body_battery_high: null, body_battery_low: null, fatigue_level: null,
  stress_level: null, mood: null, notes: null, ...over,
});

let counter = 0;
export const activity = (over: Partial<ActivityState> = {}): ActivityState => ({
  id: `a${++counter}`, date: TODAY, sport: "running", title: "Footing", description: null,
  status: "completed", minutes: 60, planned_minutes: null, distance_km: 10, elevation_m: null,
  intensity: "endurance", tss: 50, planned_tss: null, tss_type: "rtss", rpe: null, avg_hr: null,
  avg_power: null, plan_id: null, ...over,
});

/** Coureur régulier, 4 séances de 60 min par semaine, bonnes mesures du jour. */
export function athlete(over: Partial<AthleteState> = {}): AthleteState {
  const activities: ActivityState[] = [];
  for (let i = 1; i <= 42; i++)
    if (i % 7 < 4) activities.unshift(activity({ date: addDays(TODAY, -i) }));
  const metrics = Array.from({ length: 28 }, (_, i) =>
    metric(addDays(TODAY, i - 28), {
      recovery_score: 70, recovery_source: "body_battery_wake", hrv_ms: 60 + (i % 3),
      resting_hr: 50 + (i % 2), sleep_duration_minutes: 450,
    })
  );
  metrics.push(metric(TODAY, {
    recovery_score: 72, recovery_source: "body_battery_wake", hrv_ms: 61, resting_hr: 50,
    sleep_duration_minutes: 455,
  }));
  return {
    today: TODAY, time: "08:00", timezone: "Europe/Paris", first_name: "Alex",
    profile: {
      age: 35, gender: null, weight_kg: 70, height_cm: 175, hr_max: 190, hr_rest: 50, lthr: 170,
      goal: "performance", weekly_hours: 5,
    },
    sports: [{
      slug: "running", label: "Course à pied", level: "intermediate", vma_kmh: 16,
      ftp_watts: null, threshold_pace_per_km: null, css_per_100m: null,
    }],
    availability: {}, objectives: [], metrics, activities,
    load: Array.from({ length: 60 }, (_, i) => ({
      date: addDays(TODAY, i - 59), ctl: 28, atl: 30, tsb: -2,
    })),
    memories: [], weather: null,
    garmin: { connected: true, last_sync_at: null }, unavailable: [], ...over,
  };
}
export const withTsb = (state: AthleteState, tsb: number): AthleteState => ({
  ...state, load: state.load.map((p, i, l) => (i === l.length - 1 ? { ...p, tsb } : p)),
});
export const todayMetric = (state: AthleteState, over: Partial<MetricDay>): AthleteState => ({
  ...state, metrics: state.metrics.map((m) => (m.date === TODAY ? { ...m, ...over } : m)),
});
