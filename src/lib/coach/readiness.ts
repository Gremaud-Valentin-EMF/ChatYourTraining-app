/**
 * Verdict du jour : heuristique prudente et explicable, pas une mesure médicale.
 * Chaque signal vaut 1 ou 2 points ; le coach reçoit les raisons, pas seulement
 * la conclusion, et tient compte du ressenti exprimé dans la conversation.
 */
import { readMetric } from "./analytics";
import { isHard, type AthleteState } from "./types";

export type Verdict = "maintenir" | "alléger" | "remplacer par du facile" | "repos";

export interface Readiness {
  verdict: Verdict | null;
  confidence: "haute" | "moyenne" | "faible";
  points: number;
  reasons: string[];
  positives: string[];
  missing: string[];
  session: { id: string; title: string; intensity: string | null } | null;
}

export function assessReadiness(state: AthleteState): Readiness {
  const { today, metrics } = state;
  const reasons: string[] = [];
  const positives: string[] = [];
  const missing: string[] = [];
  let points = 0;
  let sources = 0;
  const flag = (value: number, reason: string) => {
    points += value;
    reasons.push(reason);
  };
  // Seules les mesures du jour comptent : une valeur ancienne ne juge pas aujourd'hui.
  const fresh = (key: Parameters<typeof readMetric>[1], label: string) => {
    const r = readMetric(metrics, key, today);
    if (r && r.age_days === 0) {
      sources++;
      return r;
    }
    missing.push(r ? `${label} (dernière mesure : ${r.date})` : label);
    return null;
  };

  const recovery = fresh("recovery_score", "score de récupération");
  if (recovery) {
    if (recovery.value < 34) flag(2, `récupération faible : ${recovery.value} %`);
    else if (recovery.value < 50) flag(1, `récupération moyenne : ${recovery.value} %`);
    else if (recovery.value >= 67) positives.push(`récupération à ${recovery.value} %`);
  }
  const hrv = fresh("hrv_ms", "VFC");
  if (hrv?.position === "en-dessous")
    flag(1, `VFC ${hrv.value} ms, sous ta référence (${hrv.baseline!.mean} ms)`);
  else if (hrv && hrv.position !== "référence insuffisante")
    positives.push(`VFC ${hrv.value} ms, dans ou au-dessus de ta référence`);
  const rest = fresh("resting_hr", "FC de repos");
  if (rest?.position === "au-dessus" && rest.value - rest.baseline!.mean >= 3)
    flag(1, `FC de repos ${rest.value} bpm, au-dessus de ta référence (${rest.baseline!.mean})`);
  const sleep = fresh("sleep_duration_minutes", "sommeil");
  if (sleep) {
    const text = `${Math.floor(sleep.value / 60)} h ${String(sleep.value % 60).padStart(2, "0")} de sommeil`;
    if (sleep.value < 300) flag(2, text);
    else if (sleep.value < 360) flag(1, text);
    else if (sleep.value >= 420) positives.push(text);
  }
  const load = state.load[state.load.length - 1];
  if (load) {
    sources++;
    if (load.tsb < -30) flag(2, `TSB à ${load.tsb}, surcharge`);
    else if (load.tsb < -20) flag(1, `TSB à ${load.tsb}, fatigue accumulée`);
    else if (load.tsb >= -10) positives.push(`TSB à ${load.tsb}`);
  } else missing.push("charge d'entraînement");
  const feeling = metrics.find((m) => m.date === today)?.fatigue_level ?? null;
  if (feeling !== null) {
    sources++;
    if (feeling >= 8) flag(2, `fatigue ressentie ${feeling}/10`);
    else if (feeling >= 6) flag(1, `fatigue ressentie ${feeling}/10`);
    else if (feeling <= 3) positives.push(`fatigue ressentie ${feeling}/10`);
  } else missing.push("ressenti du jour");

  // S'il y a plusieurs séances, la plus dure décide.
  const planned = state.activities.filter(
    (a) => a.date === today && (a.status === "planned" || a.status === "in_progress")
  );
  const session = planned.find((a) => isHard(a.intensity)) ?? planned[0] ?? null;

  let verdict: Verdict | null = null;
  if (sources > 0) {
    if (points >= 5) verdict = "repos";
    else if (session && isHard(session.intensity))
      verdict = points >= 2 ? "remplacer par du facile" : points === 1 ? "alléger" : "maintenir";
    else verdict = points >= 3 ? "alléger" : "maintenir";
  }
  return {
    verdict,
    confidence: sources >= 5 ? "haute" : sources >= 3 ? "moyenne" : "faible",
    points,
    reasons,
    positives,
    missing,
    session: session && {
      id: session.id,
      title: session.title,
      intensity: session.intensity,
    },
  };
}
