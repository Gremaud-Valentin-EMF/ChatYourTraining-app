/** Analyses chiffrées. Fonctions pures : aucune valeur n'est inventée. */
import { addDays, daysBetween, mondayOf } from "@/lib/dates";
import { INTENSITIES, type ActivityState, type LoadPoint, type MetricDay } from "./types";

export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export const stdev = (v: number[]) => {
  if (v.length < 2) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
};
export const round = (n: number, digits = 0) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

type NumericMetric =
  | "recovery_score"
  | "hrv_ms"
  | "resting_hr"
  | "sleep_duration_minutes"
  | "sleep_score"
  | "avg_stress";

/** Mesures nécessaires avant de parler d'une référence personnelle. */
export const MIN_BASELINE = 7;

export interface MetricReading {
  value: number;
  date: string;
  age_days: number;
  baseline: { mean: number; sd: number; n: number } | null;
  /** Écart à la référence personnelle, en %. */
  delta_percent: number | null;
  position: "au-dessus" | "habituel" | "en-dessous" | "référence insuffisante";
}

/** Dernière valeur connue, comparée aux 28 jours qui la précèdent. */
export function readMetric(
  metrics: MetricDay[],
  key: NumericMetric,
  today: string
): MetricReading | null {
  const known = metrics.filter((m) => m[key] !== null && m.date <= today);
  const last = known[known.length - 1];
  if (!last) return null;
  const value = last[key] as number;
  const window = known
    .filter((m) => m.date < last.date && m.date >= addDays(last.date, -28))
    .map((m) => m[key] as number);
  const reading: MetricReading = {
    value,
    date: last.date,
    age_days: daysBetween(last.date, today),
    baseline: null,
    delta_percent: null,
    position: "référence insuffisante",
  };
  if (window.length < MIN_BASELINE) return reading;
  const m = mean(window);
  const sd = stdev(window);
  // Seuil plancher de 3 % : une série très stable ne doit pas crier au loup.
  const margin = Math.max(sd, m * 0.03);
  return {
    ...reading,
    baseline: { mean: round(m, 1), sd: round(sd, 1), n: window.length },
    delta_percent: m ? round(((value - m) / m) * 100, 1) : null,
    position: value > m + margin ? "au-dessus" : value < m - margin ? "en-dessous" : "habituel",
  };
}

/** Évolution d'une mesure sur une période : moitié récente contre moitié ancienne. */
export function metricTrend(metrics: MetricDay[], key: NumericMetric, from: string, to: string) {
  const points = metrics
    .filter((m) => m[key] !== null && m.date >= from && m.date <= to)
    .map((m) => ({ date: m.date, value: m[key] as number }));
  if (points.length < 4) {
    return { n: points.length, sufficient: false as const, points };
  }
  const half = Math.floor(points.length / 2);
  const older = mean(points.slice(0, half).map((p) => p.value));
  const recent = mean(points.slice(-half).map((p) => p.value));
  const change = older ? ((recent - older) / older) * 100 : 0;
  return {
    n: points.length,
    sufficient: true as const,
    first: points[0],
    last: points[points.length - 1],
    mean: round(mean(points.map((p) => p.value)), 1),
    change_percent: round(change, 1),
    direction: change > 3 ? "hausse" : change < -3 ? "baisse" : "stable",
    points,
  };
}

export interface PeriodTotals {
  from: string;
  to: string;
  sessions: number;
  hours: number;
  distance_km: number;
  elevation_m: number;
  tss: number;
  /** Séances dont la charge est inconnue : le total TSS est alors sous-estimé. */
  sessions_without_load: number;
  by_sport: Record<string, { sessions: number; hours: number; km: number; tss: number }>;
}

export function periodTotals(
  activities: ActivityState[],
  from: string,
  to: string,
  sport?: string
): PeriodTotals {
  const done = activities.filter(
    (a) =>
      a.status === "completed" &&
      a.date >= from &&
      a.date <= to &&
      (!sport || a.sport === sport)
  );
  const by_sport: PeriodTotals["by_sport"] = {};
  for (const a of done) {
    const s = (by_sport[a.sport] ??= { sessions: 0, hours: 0, km: 0, tss: 0 });
    s.sessions++;
    s.hours += (a.minutes ?? 0) / 60;
    s.km += a.distance_km ?? 0;
    s.tss += a.tss ?? 0;
  }
  for (const s of Object.values(by_sport)) {
    s.hours = round(s.hours, 1);
    s.km = round(s.km, 1);
    s.tss = round(s.tss);
  }
  const sum = (f: (a: ActivityState) => number | null) =>
    done.reduce((t, a) => t + (f(a) ?? 0), 0);
  return {
    from,
    to,
    sessions: done.length,
    hours: round(sum((a) => a.minutes) / 60, 1),
    distance_km: round(sum((a) => a.distance_km), 1),
    elevation_m: round(sum((a) => a.elevation_m)),
    tss: round(sum((a) => a.tss)),
    sessions_without_load: done.filter((a) => a.tss === null).length,
    by_sport,
  };
}

/** Semaines complètes précédentes (lundi-dimanche), de la plus ancienne à la plus récente. */
export function pastWeeks(activities: ActivityState[], today: string, count: number) {
  const monday = mondayOf(today);
  return Array.from({ length: count }, (_, i) => {
    const from = addDays(monday, -7 * (count - i));
    return periodTotals(activities, from, addDays(from, 6));
  });
}

export function loadSummary(load: LoadPoint[], activities: ActivityState[], today: string) {
  const now = load[load.length - 1];
  if (!now) return null;
  const at = (days: number) => load.find((p) => p.date === addDays(today, -days));
  const evolution = (days: number) => {
    const past = at(days);
    return past ? round(now.ctl - past.ctl, 1) : null;
  };
  const daily = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, -i);
    return periodTotals(activities, day, day).tss;
  });
  const sd = stdev(daily);
  return {
    ...now,
    ctl_change: { "7j": evolution(7), "28j": evolution(28), "90j": evolution(90) },
    // Monotonie de Foster : au-delà de 2, charge trop uniforme.
    monotony_7d: sd > 0 && mean(daily) > 0 ? round(mean(daily) / sd, 2) : null,
  };
}

export interface Streams {
  time?: number[];
  heartrate?: number[];
  distance?: number[];
  power?: number[];
}

/** Lecture d'une séance : zones FC, dérive cardiaque, allure par tranche. */
export function analyzeStreams(streams: Streams, hrFloors: number[] | null) {
  const { time, heartrate, distance, power } = streams;
  if (!time || time.length < 10) return null;
  const n = time.length;
  // Une pause d'enregistrement ne compte pas comme du temps d'effort.
  const step = (i: number) => Math.min(30, Math.max(0, time[i] - time[i - 1]));
  const usable = (s?: number[]): s is number[] => Boolean(s && s.length === n);
  const out: {
    minutes_by_zone?: Record<string, number>;
    cardiac_drift_percent?: number;
    segments?: { km: string; pace_s_per_km: number; hr: number | null }[];
  } = {};

  if (usable(heartrate) && hrFloors) {
    const seconds = INTENSITIES.map(() => 0);
    for (let i = 1; i < n; i++) {
      let zone = 0;
      hrFloors.forEach((floor, z) => {
        if (heartrate[i] >= floor) zone = z;
      });
      seconds[zone] += step(i);
    }
    out.minutes_by_zone = Object.fromEntries(
      INTENSITIES.map((z, i) => [z, round(seconds[i] / 60)])
    );
  }

  // Dérive : rapport allure (ou puissance)/FC de la 2e moitié face à la 1re.
  if (usable(heartrate) && time[n - 1] - time[0] >= 40 * 60) {
    const middle = time[0] + (time[n - 1] - time[0]) / 2;
    const efficiency = (from: number, to: number) => {
      let work = 0;
      let beats = 0;
      for (let i = 1; i < n; i++) {
        if (time[i] <= from || time[i] > to) continue;
        const dt = step(i);
        if (usable(power)) work += power[i] * dt;
        else if (usable(distance)) work += Math.max(0, distance[i] - distance[i - 1]);
        beats += heartrate[i] * dt;
      }
      return beats > 0 ? work / beats : 0;
    };
    const first = efficiency(time[0] + 600, middle); // hors échauffement
    const second = efficiency(middle, time[n - 1]);
    if (first > 0 && second > 0) {
      out.cardiac_drift_percent = round(((first - second) / first) * 100, 1);
    }
  }

  if (usable(distance)) {
    const totalKm = distance[n - 1] / 1000;
    const size = totalKm > 15 ? 5 : 1;
    const segments: NonNullable<typeof out.segments> = [];
    let start = 0;
    for (let i = 1; i < n && segments.length < 25; i++) {
      const covered = (distance[i] - distance[start]) / 1000;
      const last = i === n - 1;
      if (covered >= size || (last && covered >= size * 0.4)) {
        const hr = usable(heartrate) ? round(mean(heartrate.slice(start, i + 1))) : null;
        const from = distance[start] / 1000;
        segments.push({
          km: `${round(from, 1)}-${round(from + covered, 1)}`,
          pace_s_per_km: round((time[i] - time[start]) / covered),
          hr,
        });
        start = i;
      }
    }
    if (segments.length) out.segments = segments;
  }
  return Object.keys(out).length ? out : null;
}

/** Volumes hebdomadaires indicatifs (documentation/coach/prompt_system.md). */
export function indicativeVolume(type: string | null): string | null {
  const t = (type ?? "").toLowerCase();
  if (/vtt|enduro/.test(t)) return "5-8 h/sem.";
  if (/ultra|trail/.test(t)) return "10 h/sem. et plus";
  if (/semi/.test(t)) return "4-6 h/sem.";
  if (/marathon/.test(t)) return "6-8 h/sem. pour terminer, 10-15 h/sem. pour la performance";
  if (/cyclosportive|fondo/.test(t)) return "6-10 h/sem.";
  if (/powerlifting|halt|force/.test(t)) return "4-6 h/sem.";
  return null;
}

export function objectivePhase(days: number | null): string | null {
  if (days === null || days < 0) return null;
  if (days <= 7) return "semaine de l'objectif";
  if (days <= 14) return "affûtage";
  if (days <= 42) return "spécifique";
  if (days <= 84) return "construction";
  return "base";
}
