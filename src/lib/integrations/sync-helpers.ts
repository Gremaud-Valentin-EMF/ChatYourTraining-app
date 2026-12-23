import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Database,
  IntegrationProvider,
  ActivityStatus,
  Json,
} from "@/types/database";
import type { TSSSType } from "@/lib/calculations/training-load";

type DBClient = SupabaseClient<Database>;

export type SyncState = {
  lock?: {
    started_at: string;
    provider: IntegrationProvider;
  };
  last_error?: string;
  last_success_at?: string;
} & {
  [key: string]: Json | undefined;
};

const SYNC_LOCK_TTL_MS = 1000 * 60 * 5; // 5 minutes

export class SyncLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SyncLockError";
  }
}

export async function acquireSyncLock(
  supabase: DBClient,
  integrationId: string,
  provider: IntegrationProvider,
  currentState?: SyncState | null
) {
  const state: SyncState = { ...(currentState ?? {}) };
  const lock = state.lock;
  if (lock?.started_at) {
    const lockAge =
      Date.now() - new Date(lock.started_at).getTime();
    if (lockAge < SYNC_LOCK_TTL_MS) {
      throw new SyncLockError("Sync already running");
    }
  }

  state.lock = {
    started_at: new Date().toISOString(),
    provider,
  };

  await supabase
    .from("integrations")
    .update({ sync_errors: state as Json })
    .eq("id", integrationId);

  return state;
}

export async function releaseSyncLock(
  supabase: DBClient,
  integrationId: string,
  state: SyncState,
  {
    success,
    errorMessage,
  }: { success: boolean; errorMessage?: string }
) {
  const nextState: SyncState = { ...state };
  delete nextState.lock;

  if (success) {
    nextState.last_success_at = new Date().toISOString();
    delete nextState.last_error;
  } else if (errorMessage) {
    nextState.last_error = errorMessage;
  }

  await supabase
    .from("integrations")
    .update({ sync_errors: nextState as Json })
    .eq("id", integrationId);
}

export interface ImportedActivityData {
  title: string;
  description: string | null;
  scheduled_date: string;
  completed_date: string;
  status: ActivityStatus;
  actual_duration_minutes: number | null;
  actual_distance_km: number | null;
  elevation_gain_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  avg_power_watts: number | null;
  tss: number | null;
  tss_type: TSSSType | null;
  source: IntegrationProvider;
  external_id: string;
  raw_data: Json;
}

function mergeRawData(previous: Json | null, next: Json): Json {
  const isObject = (v: Json | null): v is { [key: string]: Json | undefined } =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  return isObject(previous) && isObject(next) ? { ...previous, ...next } : next;
}

export async function matchPlannedWorkout(
  supabase: DBClient,
  params: {
    userId: string;
    sportId: string;
    scheduledDate: string;
    data: ImportedActivityData;
  }
): Promise<string | null> {
  const { userId, sportId, scheduledDate, data } = params;
  const targetDuration =
    data.actual_duration_minutes ?? 0;

  const { data: candidates } = await supabase
    .from("activities")
    .select("id, status, planned_duration_minutes, actual_duration_minutes, description, raw_data")
    .eq("user_id", userId)
    .eq("sport_id", sportId)
    .eq("scheduled_date", scheduledDate)
    // "skipped" is matchable so a late import can revive a missed planned
    // session into "completed" instead of creating a duplicate.
    // A session the athlete already logged by hand ("completed", no external
    // id) is enriched with the measured data for the same reason.
    .in("status", ["planned", "in_progress", "skipped", "completed"])
    .is("external_id", null)
    .order("planned_duration_minutes", { ascending: true });

  if (!candidates || candidates.length === 0) {
    return null;
  }

  let bestCandidate: (typeof candidates)[number] | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const plannedDuration = (candidate.status === "completed" ? candidate.actual_duration_minutes : null) ??
      candidate.planned_duration_minutes ??
      targetDuration;
    const diff = Math.abs(
      (plannedDuration || 0) - (targetDuration || plannedDuration || 0)
    );
    const tolerance = Math.max(
      20,
      Math.round(Math.max(plannedDuration || 0, targetDuration || 0) * 0.35)
    );

    if (diff <= tolerance && diff < bestDiff) {
      bestCandidate = candidate;
      bestDiff = diff;
    }
  }

  if (!bestCandidate) {
    return null;
  }

  const updatePayload: Partial<ImportedActivityData> = {
    status: "completed",
    completed_date: data.completed_date,
    actual_duration_minutes: data.actual_duration_minutes,
    actual_distance_km: data.actual_distance_km,
    elevation_gain_m: data.elevation_gain_m,
    avg_hr: data.avg_hr,
    max_hr: data.max_hr,
    avg_power_watts: data.avg_power_watts,
    tss: data.tss,
    tss_type: data.tss_type,
    source: data.source,
    external_id: data.external_id,
    // Keep what was planned (target TSS…) next to the measured data.
    raw_data: mergeRawData(bestCandidate.raw_data, data.raw_data),
  };

  if (data.description) {
    updatePayload.description = data.description;
  }

  const { error } = await supabase
    .from("activities")
    .update(updatePayload)
    .eq("id", bestCandidate.id);

  if (error) {
    console.error("Failed to update planned workout:", error);
    return null;
  }

  return bestCandidate.id;
}
