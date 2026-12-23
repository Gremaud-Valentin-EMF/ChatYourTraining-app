/* eslint-disable no-console */
/**
 * Recalcule le TSS des séances importées avec les seuils actuels de l'athlète,
 * en réutilisant le moteur de l'application (aucune formule dupliquée).
 *
 *   npm run recalculate-tss             # simulation : affiche les écarts
 *   npm run recalculate-tss -- --apply  # écrit en base, puis recalcule CTL/ATL/TSB
 *   … -- --user <id>                    # un seul compte
 *
 * Ne touche ni aux séances planifiées, ni aux séances saisies à la main, ni à
 * un TSS issu d'un RPE. Les anciennes séances Strava/Whoop gardent leur valeur.
 */
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { calculateActivityTSS } from "../src/lib/calculations/training-load";
import { loadUserThresholds } from "../src/lib/calculations/manual-activity";
import { recomputeAndStoreTrainingLoad } from "../src/lib/calculations/persist-training-load";

dotenv.config({ path: ".env.local" });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Variables Supabase absentes de .env.local");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false } });
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const onlyUser = args.includes("--user") ? args[args.indexOf("--user") + 1] : null;
const PAGE = 200;

/* eslint-disable @typescript-eslint/no-explicit-any */
async function recalculate(userId: string) {
  const thresholds = await loadUserThresholds(supabase, userId);
  let changed = 0;
  let total = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("activities")
      .select("*, sports(name)")
      .eq("user_id", userId)
      .eq("source", "garmin")
      .eq("status", "completed")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const a of (data ?? []) as any[]) {
      if (a.tss_type === "rpe") continue;
      total++;
      const raw = a.raw_data ?? {};
      const calc = raw._calculated ?? {};
      const seconds = (a.actual_duration_minutes ?? 0) * 60;
      const sport = a.sports?.name === "mountain-biking" ? "cycling" : a.sports?.name;
      const { data: rows } = await supabase
        .from("activity_streams")
        .select("data_type, values")
        .eq("activity_id", a.id)
        .in("data_type", ["heartrate", "time"]);
      const stream = (type: string) => rows?.find((r) => r.data_type === type)?.values;
      const result = calculateActivityTSS({
        sport,
        durationSeconds: seconds,
        elapsedTimeSeconds: raw.elapsed_time || seconds,
        hasRealPower: true,
        normalizedPower: calc.normalized_power || undefined,
        avgPowerWatts: a.avg_power_watts || undefined,
        ftp: thresholds.ftp,
        avgPacePerKm:
          calc.normalized_pace ||
          (a.actual_distance_km ? seconds / a.actual_distance_km : undefined),
        distanceKm: a.actual_distance_km || undefined,
        thresholdPacePerKm: thresholds.thresholdPacePerKm,
        hrStream: stream("heartrate"),
        timeStream: stream("time"),
        avgHr: a.avg_hr || undefined,
        hrRest: thresholds.hrRest,
        hrMax: thresholds.hrMax,
        lthr: thresholds.lthr,
        gender: thresholds.gender,
      });
      const tss = Math.round(result.tss);
      if (tss === a.tss && result.type === a.tss_type) continue;
      changed++;
      console.log(`${a.scheduled_date} ${a.title}: ${a.tss} (${a.tss_type}) → ${tss} (${result.type})`);
      if (apply) {
        const { error: e } = await supabase
          .from("activities")
          .update({ tss, tss_type: result.type })
          .eq("id", a.id);
        if (e) throw new Error(e.message);
      }
    }
    if (!data || data.length < PAGE) break;
  }
  if (apply && changed) await recomputeAndStoreTrainingLoad(supabase, userId);
  console.log(`Compte ${userId.slice(0, 8)}… : ${changed} écart(s) sur ${total} séance(s)`);
}

async function main() {
  const query = supabase.from("users").select("id");
  const { data, error } = await (onlyUser ? query.eq("id", onlyUser) : query);
  if (error) throw new Error(error.message);
  for (const user of data ?? []) await recalculate(user.id);
  console.log(apply ? "Terminé." : "Simulation : rien n'a été écrit. Ajoute --apply pour enregistrer.");
}
main().catch((e) => {
  console.error("Échec :", e.message);
  process.exit(1);
});
