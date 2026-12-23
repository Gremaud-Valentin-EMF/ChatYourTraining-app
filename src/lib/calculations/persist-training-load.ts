/**
 * Persistence layer for daily training load (US-13).
 *
 * Recomputes the athlete's full CTL/ATL/TSB series from their activities and
 * stores it in the `training_load` table so the dashboard can READ pre-computed
 * values instead of recalculating on every render (AC4 — affichage < 2 s, lu
 * depuis `training_load`).
 *
 * Call this after any mutation that changes a completed activity's TSS, status
 * or date: Garmin import, manual creation, edit (TSS/RPE override) and
 * deletion. Accepts either the server or the browser Supabase client (RLS
 * policy "Users can manage own training load" allows the owner to upsert).
 */
import { computeTrainingLoadSeries } from "./training-load";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function recomputeAndStoreTrainingLoad(
  supabase: any,
  userId: string
): Promise<{ activityDays: number }> {
  // 1. Load every activity that could contribute to training load.
  //    Paged: Supabase caps a response at 1000 rows.
  const PAGE = 1000;
  const activities: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("activities")
      .select("id, scheduled_date, completed_date, tss, external_id")
      .eq("user_id", userId)
      .eq("status", "completed")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) {
      console.error("[training_load] failed to load activities:", error.message);
      return { activityDays: 0 };
    }
    activities.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }

  // 2. Build the daily TSS series — only completed activities count, dated on
  //    their realized day (completed_date) when available.
  const tssData = activities
    .map((a: any) => {
      // Imported sessions: scheduled_date is the athlete's local day, whereas
      // completed_date is a UTC instant (a 00:30 run would shift to the day before).
      const raw = (a.external_id
        ? a.scheduled_date
        : a.completed_date || a.scheduled_date) as string | null;
      return { date: raw ? raw.slice(0, 10) : null, tss: a.tss || 0 };
    })
    .filter((d: { date: string | null }): d is { date: string; tss: number } =>
      Boolean(d.date)
    );

  // 3. Compute the full CTL/ATL/TSB series.
  const series = computeTrainingLoadSeries(tssData);

  // 4a. No activity → clear any stale rows for this user.
  if (series.length === 0) {
    await supabase.from("training_load").delete().eq("user_id", userId);
    return { activityDays: 0 };
  }

  // 4b. Upsert the series, then drop days outside its range. The table is never
  //     empty in between, so a failed write cannot wipe the dashboard.
  // Dedupe by date (defensive — a single row per date is required by the
  // UNIQUE(user_id, date) constraint).
  const byDate = new Map<string, Record<string, unknown>>();
  for (const d of series) {
    byDate.set(d.date, {
      user_id: userId,
      date: d.date,
      daily_tss: Math.round(d.dailyTss),
      atl: d.atl,
      ctl: d.ctl,
      tsb: d.tsb,
    });
  }
  const rows = Array.from(byDate.values());

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("training_load")
      .upsert(rows.slice(i, i + 500), { onConflict: "user_id,date" });
    if (error) {
      console.error("[training_load] upsert failed:", error.message);
      return { activityDays: 0 };
    }
  }
  const dates = rows.map((r) => r.date as string).sort();
  await supabase.from("training_load").delete().eq("user_id", userId).lt("date", dates[0]);
  await supabase
    .from("training_load")
    .delete()
    .eq("user_id", userId)
    .gt("date", dates[dates.length - 1]);

  return {
    activityDays: rows.filter((r) => (r.daily_tss as number) > 0).length,
  };
}
