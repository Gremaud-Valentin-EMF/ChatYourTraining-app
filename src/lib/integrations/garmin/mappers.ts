/** Conversion Garmin → modèle de l'application. Fonctions pures, testées. */
import {
  calculateActivityTSS,
  type TSSSType,
} from "@/lib/calculations/training-load";
import {
  calculateNormalizedGradedPace,
  calculateNormalizedHeartRate,
  calculateNormalizedPower,
} from "@/lib/calculations/streams";
import type { UserThresholds } from "@/lib/calculations/manual-activity";
import type { ImportedActivityData } from "@/lib/integrations/sync-helpers";
import type { ActivityStreamType, Json } from "@/types/database";
import type {
  GarminActivity,
  GarminActivityDetails,
  GarminDayHealth,
} from "./provider";

export type GarminStreams = Partial<Record<ActivityStreamType, number[]>>;

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const positive = (v: unknown): number | null => {
  const n = num(v);
  return n !== null && n > 0 ? n : null;
};
const round = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n);
};
const percent = (v: unknown): number | null => {
  const n = round(v);
  return n !== null && n >= 0 && n <= 100 ? n : null;
};

/** Type d'activité Garmin → un des 9 sports MVP. */
export function mapGarminSport(typeKey?: string | null): string {
  const key = (typeKey ?? "").toLowerCase();
  if (/cross_country_ski|skate_ski|nordic_ski/.test(key)) return "cross-country-skiing";
  if (/ski|snowboard/.test(key) && !/water|wake/.test(key)) return "alpine-skiing";
  if (/mountain_bik|downhill_bik|enduro_mtb|e_bike_mountain|bmx/.test(key))
    return "mountain-biking";
  if (/cycl|bik|virtual_ride/.test(key) && !/motor/.test(key)) return "cycling";
  if (/run/.test(key)) return "running";
  if (/hik|mountaineering|rucking|snow_shoe/.test(key)) return "hiking";
  if (/walk/.test(key)) return "walking";
  if (/strength/.test(key)) return "strength";
  return "other";
}

/** "2026-12-23 07:12:00" (GMT) → ISO 8601. */
function gmtToIso(value: string): string {
  const iso = value.trim().replace(" ", "T");
  return new Date(/Z$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`).toISOString();
}

/** Bouche les trous ponctuels ; renvoie null si le flux est trop incomplet. */
function fillGaps(values: (number | null)[]): number[] | null {
  const present = values.filter((v) => v !== null).length;
  if (present < 2 || present < values.length / 2) return null;
  let last = values.find((v) => v !== null) as number;
  return values.map((v) => (v === null ? last : (last = v)));
}

/** Transforme les mesures positionnelles de Garmin en flux alignés. */
export function parseGarminStreams(details: GarminActivityDetails | null): GarminStreams {
  const samples = details?.activityDetailMetrics ?? [];
  const index = new Map<string, number>();
  for (const d of details?.metricDescriptors ?? []) {
    if (typeof d.key === "string" && Number.isInteger(d.metricsIndex) && d.metricsIndex! >= 0) {
      index.set(d.key, d.metricsIndex!);
    }
  }
  if (samples.length < 2) return {};

  const column = (key: string): (number | null)[] | null => {
    const i = index.get(key);
    return i === undefined ? null : samples.map((s) => num(s.metrics?.[i]));
  };

  // Axe du temps : horodatage réel de préférence, sinon durée écoulée.
  const stamps = column("directTimestamp");
  const elapsed = column("sumElapsedDuration") ?? column("sumDuration");
  const rawTime = stamps?.every((v) => v !== null)
    ? stamps.map((v) => (v! - stamps[0]!) / 1000)
    : elapsed;
  if (!rawTime) return {};

  // Garde les échantillons dont le temps est connu et strictement croissant.
  const keep: number[] = [];
  let previous = -Infinity;
  rawTime.forEach((t, i) => {
    if (t !== null && t > previous) {
      keep.push(i);
      previous = t;
    }
  });
  if (keep.length < 2) return {};
  const pick = (values: (number | null)[] | null) =>
    values ? fillGaps(keep.map((i) => values[i])) : null;

  const streams: GarminStreams = { time: keep.map((i) => Math.round(rawTime[i]!)) };
  const assign = (type: ActivityStreamType, values: number[] | null) => {
    if (values) streams[type] = values;
  };
  const hr = column("directHeartRate");
  assign("heartrate", pick(hr ? hr.map((v) => (v && v > 0 ? v : null)) : null));
  assign("distance", pick(column("sumDistance")));
  assign("altitude", pick(column("directElevation")));
  assign("speed", pick(column("directSpeed")));
  const power = column("directPower");
  if (power?.some((v) => (v ?? 0) > 0)) {
    streams.power = keep.map((i) => power[i] ?? 0);
  }
  assign("cadence", pick(column("directDoubleCadence") ?? column("directBikeCadence")));
  return streams;
}

/** Sport attendu par le moteur TSS (le VTT utilise la puissance vélo). */
const engineSport = (slug: string) => (slug === "mountain-biking" ? "cycling" : slug);

/**
 * Convertit une activité. Le TSS n'utilise que les seuils réels de l'athlète :
 * sans donnée exploitable, il vaut 0 avec le type "estimated" (US-14), jamais
 * une valeur calculée sur une FTP ou une FC max supposée.
 */
export function mapGarminActivity(
  activity: GarminActivity,
  streams: GarminStreams,
  thresholds: UserThresholds
): { sport: string; data: ImportedActivityData } {
  const sport = mapGarminSport(activity.activityType?.typeKey);
  const seconds = Math.round(
    positive(activity.duration) ??
      positive(activity.movingDuration) ??
      positive(activity.elapsedDuration) ??
      0
  );
  const elapsed = positive(activity.elapsedDuration);
  // Garde contre une montre oubliée en marche.
  const elapsedSeconds =
    elapsed && elapsed >= seconds && elapsed <= seconds * 3 ? Math.round(elapsed) : seconds;
  const distanceM = positive(activity.distance);

  const { time, heartrate, power, distance, altitude } = streams;
  const nhr = heartrate ? calculateNormalizedHeartRate(heartrate, time) : 0;
  const np =
    sport === "cycling" || sport === "mountain-biking"
      ? positive(activity.normPower) ?? (power ? calculateNormalizedPower(power, time) : 0)
      : 0;
  const ngp =
    sport === "running" && time && distance
      ? calculateNormalizedGradedPace(time, distance, altitude)
      : 0;
  const avgPace = distanceM && seconds ? seconds / (distanceM / 1000) : undefined;

  const result = calculateActivityTSS({
    sport: engineSport(sport),
    durationSeconds: seconds,
    elapsedTimeSeconds: elapsedSeconds,
    hasRealPower: true,
    normalizedPower: np || undefined,
    avgPowerWatts: positive(activity.avgPower) ?? undefined,
    ftp: thresholds.ftp,
    avgPacePerKm: ngp || avgPace,
    distanceKm: distanceM ? distanceM / 1000 : undefined,
    thresholdPacePerKm: thresholds.thresholdPacePerKm,
    hrStream: heartrate,
    timeStream: time,
    avgHr: positive(activity.averageHR) ?? undefined,
    hrRest: thresholds.hrRest,
    hrMax: thresholds.hrMax,
    lthr: thresholds.lthr,
    gender: thresholds.gender,
  });

  // Champs utiles uniquement : ni identité, ni coordonnées GPS.
  const raw = {
    start_date_local: activity.startTimeLocal.replace(" ", "T"),
    type_key: activity.activityType?.typeKey ?? null,
    moving_time: round(positive(activity.movingDuration) ?? seconds),
    elapsed_time: elapsedSeconds,
    average_speed: num(activity.averageSpeed),
    max_speed: num(activity.maxSpeed),
    calories: round(activity.calories),
    average_cadence:
      num(activity.averageRunningCadenceInStepsPerMinute) ??
      num(activity.averageBikingCadenceInRevPerMinute),
    aerobic_training_effect: num(activity.aerobicTrainingEffect),
    anaerobic_training_effect: num(activity.anaerobicTrainingEffect),
    garmin_training_load: num(activity.activityTrainingLoad),
    total_sets: num(activity.totalSets),
    total_reps: num(activity.totalReps),
    _calculated: {
      normalized_hr: nhr || null,
      normalized_power: np || null,
      normalized_pace: ngp || null,
    },
  };

  return {
    sport,
    data: {
      title: activity.activityName?.trim() || "Activité Garmin",
      description: activity.description?.trim() || null,
      scheduled_date: activity.startTimeLocal.slice(0, 10),
      completed_date: gmtToIso(activity.startTimeGMT),
      status: "completed",
      actual_duration_minutes: seconds ? Math.max(1, Math.round(seconds / 60)) : null,
      actual_distance_km: distanceM ? Math.round(distanceM / 10) / 100 : null,
      elevation_gain_m: round(activity.elevationGain),
      avg_hr: round(positive(activity.averageHR)),
      max_hr: round(positive(activity.maxHR)),
      avg_power_watts: round(positive(activity.normPower) ?? positive(activity.avgPower)),
      tss: Math.round(result.tss),
      tss_type: result.type as TSSSType,
      source: "garmin",
      external_id: String(activity.activityId),
      raw_data: raw as unknown as Json,
    },
  };
}

export interface GarminMetricsPatch {
  recovery_score?: number;
  recovery_source?: string;
  sleep_score?: number;
  sleep_duration_minutes?: number;
  sleep_deep_minutes?: number;
  sleep_rem_minutes?: number;
  sleep_light_minutes?: number;
  sleep_awake_minutes?: number;
  sleep_needed_minutes?: number;
  sleep_start_at?: string;
  sleep_end_at?: string;
  hrv_ms?: number;
  resting_hr?: number;
  respiratory_rate?: number;
  body_battery_wake?: number;
  body_battery_high?: number;
  body_battery_low?: number;
  avg_stress?: number;
  steps?: number;
}

/**
 * Convertit une journée de santé. Seules les valeurs présentes figurent dans le
 * résultat, pour ne jamais effacer une saisie manuelle. Renvoie null si Garmin
 * n'a rien ce jour-là.
 *
 * Score de récupération : Training Readiness si la montre le calcule, sinon
 * Body Battery au réveil (à défaut, maximum du jour). L'origine est conservée.
 */
export function mapGarminDay(day: GarminDayHealth): GarminMetricsPatch | null {
  const { summary, sleep, hrv, readiness } = day;
  const dto = sleep?.dailySleepDTO;
  const minutes = (seconds: unknown) => {
    const n = num(seconds);
    return n === null || n < 0 ? null : Math.round(n / 60);
  };
  const slept = positive(dto?.sleepTimeSeconds) !== null;
  const wake = percent(summary?.bodyBatteryAtWakeTime);
  const high = percent(summary?.bodyBatteryHighestValue);
  const ready = percent(readiness?.score);
  const [score, source] =
    ready !== null
      ? [ready, "training_readiness"]
      : wake !== null
        ? [wake, "body_battery_wake"]
        : high !== null
          ? [high, "body_battery_high"]
          : [null, null];
  const stamp = (ms: unknown) => {
    const n = positive(ms);
    return n === null ? null : new Date(n).toISOString();
  };

  const candidate: Record<string, number | string | null> = {
    recovery_score: score,
    recovery_source: source,
    sleep_score: slept ? percent(dto?.sleepScores?.overall?.value) : null,
    sleep_duration_minutes: slept ? minutes(dto?.sleepTimeSeconds) : null,
    sleep_deep_minutes: slept ? minutes(dto?.deepSleepSeconds) : null,
    sleep_rem_minutes: slept ? minutes(dto?.remSleepSeconds) : null,
    sleep_light_minutes: slept ? minutes(dto?.lightSleepSeconds) : null,
    sleep_awake_minutes: slept ? minutes(dto?.awakeSleepSeconds) : null,
    sleep_needed_minutes: slept
      ? round(positive(dto?.sleepNeed?.actual) ?? positive(dto?.sleepNeed?.baseline))
      : null,
    sleep_start_at: slept ? stamp(dto?.sleepStartTimestampGMT) : null,
    sleep_end_at: slept ? stamp(dto?.sleepEndTimestampGMT) : null,
    hrv_ms: round(positive(hrv?.hrvSummary?.lastNightAvg) ?? positive(sleep?.avgOvernightHrv)),
    resting_hr: round(positive(summary?.restingHeartRate) ?? positive(sleep?.restingHeartRate)),
    respiratory_rate: positive(dto?.averageRespirationValue),
    body_battery_wake: wake,
    body_battery_high: high,
    body_battery_low: percent(summary?.bodyBatteryLowestValue),
    // Garmin renvoie -1 ou -2 quand le stress n'est pas mesurable.
    avg_stress: percent(summary?.averageStressLevel),
    steps: round(positive(summary?.totalSteps)),
  };
  const patch = Object.fromEntries(
    Object.entries(candidate).filter(([, v]) => v !== null)
  ) as GarminMetricsPatch;
  return Object.keys(patch).length > 0 ? patch : null;
}

export interface ExistingActivity {
  id: string;
  source: string;
  external_id: string | null;
  completed_date: string | null;
  actual_duration_minutes: number | null;
}

/**
 * Cherche la même séance déjà importée d'une AUTRE source (Strava, Whoop) :
 * début à moins de 10 minutes et durée comparable.
 */
export function findCrossSourceDuplicate(
  data: Pick<ImportedActivityData, "completed_date" | "actual_duration_minutes">,
  existing: ExistingActivity[]
): ExistingActivity | null {
  const start = Date.parse(data.completed_date);
  const duration = data.actual_duration_minutes ?? 0;
  return (
    existing.find((e) => {
      if (e.source === "garmin" || !e.external_id || !e.completed_date) return false;
      if (Math.abs(Date.parse(e.completed_date) - start) > 10 * 60_000) return false;
      const other = e.actual_duration_minutes ?? 0;
      return Math.abs(other - duration) <= Math.max(10, 0.25 * Math.max(other, duration));
    }) ?? null
  );
}
