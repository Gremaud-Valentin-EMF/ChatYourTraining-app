/**
 * Contrat d'une source Garmin.
 *
 * L'application ne dépend que de cette interface : l'accès personnel actuel
 * (personal-client.ts) pourra être remplacé par l'API officielle du Garmin
 * Connect Developer Program sans toucher à la synchronisation ni à l'interface.
 */

/** Sous-ensemble des champs d'activité utilisés, au format Garmin Connect. */
export interface GarminActivity {
  activityId: number;
  activityName?: string | null;
  description?: string | null;
  startTimeLocal: string; // "YYYY-MM-DD HH:MM:SS"
  startTimeGMT: string; // "YYYY-MM-DD HH:MM:SS"
  activityType?: { typeKey?: string | null } | null;
  distance?: number | null; // m
  duration?: number | null; // s, chronomètre
  movingDuration?: number | null; // s
  elapsedDuration?: number | null; // s, pauses comprises
  elevationGain?: number | null; // m
  averageHR?: number | null;
  maxHR?: number | null;
  avgPower?: number | null;
  normPower?: number | null;
  averageSpeed?: number | null; // m/s
  maxSpeed?: number | null; // m/s
  calories?: number | null;
  averageRunningCadenceInStepsPerMinute?: number | null;
  averageBikingCadenceInRevPerMinute?: number | null;
  aerobicTrainingEffect?: number | null;
  anaerobicTrainingEffect?: number | null;
  activityTrainingLoad?: number | null;
  totalSets?: number | null;
  totalReps?: number | null;
}

export interface GarminActivityDetails {
  metricDescriptors?: { metricsIndex?: number; key?: string }[] | null;
  activityDetailMetrics?: { metrics?: (number | null)[] | null }[] | null;
}

export interface GarminDailySummary {
  restingHeartRate?: number | null;
  averageStressLevel?: number | null;
  totalSteps?: number | null;
  bodyBatteryAtWakeTime?: number | null;
  bodyBatteryHighestValue?: number | null;
  bodyBatteryLowestValue?: number | null;
}

export interface GarminSleep {
  dailySleepDTO?: {
    sleepTimeSeconds?: number | null;
    deepSleepSeconds?: number | null;
    lightSleepSeconds?: number | null;
    remSleepSeconds?: number | null;
    awakeSleepSeconds?: number | null;
    sleepStartTimestampGMT?: number | null;
    sleepEndTimestampGMT?: number | null;
    averageRespirationValue?: number | null;
    sleepScores?: { overall?: { value?: number | null } | null } | null;
    sleepNeed?: { actual?: number | null; baseline?: number | null } | null;
  } | null;
  avgOvernightHrv?: number | null;
  restingHeartRate?: number | null;
}

export interface GarminHrv {
  hrvSummary?: { lastNightAvg?: number | null } | null;
}

export interface GarminReadiness {
  score?: number | null;
  inputContext?: string | null;
}

export interface GarminDayHealth {
  summary: GarminDailySummary | null;
  sleep: GarminSleep | null;
  hrv: GarminHrv | null;
  readiness: GarminReadiness | null;
}

export interface GarminProvider {
  /** Vérifie l'accès et renvoie l'identifiant de profil nécessaire aux appels santé. */
  getDisplayName(): Promise<string>;
  listActivities(startDate: string, endDate: string): Promise<GarminActivity[]>;
  getActivityDetails(activityId: number): Promise<GarminActivityDetails | null>;
  getDayHealth(date: string): Promise<GarminDayHealth>;
}

/** Jeton absent, expiré ou refusé : l'utilisateur doit se reconnecter. */
export class GarminAuthError extends Error {
  name = "GarminAuthError";
}
/** Garmin limite les appels : ne pas réessayer tout de suite. */
export class GarminRateLimitError extends Error {
  name = "GarminRateLimitError";
}
/** Garmin indisponible ou réponse inattendue. */
export class GarminApiError extends Error {
  name = "GarminApiError";
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}
