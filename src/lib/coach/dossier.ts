/** Résumé interprété injecté à chaque message (US-30) et alertes d'ouverture. */
import { interpretTSB } from "@/lib/calculations/training-load";
import { addDays, formatDayFr, mondayOf } from "@/lib/dates";
import { getRecoverySourceLabel } from "@/lib/utils";
import {
  indicativeVolume,
  loadSummary,
  objectivePhase,
  pastWeeks,
  periodTotals,
  readMetric,
} from "./analytics";
import { assessReadiness } from "./readiness";
import { isHard, type ActivityState, type AthleteState } from "./types";
import { allTargets, computeTarget } from "./zones";

const DAY_FR: Record<string, string> = {
  monday: "lundi",
  tuesday: "mardi",
  wednesday: "mercredi",
  thursday: "jeudi",
  friday: "vendredi",
  saturday: "samedi",
  sunday: "dimanche",
};

export function briefActivity(a: ActivityState) {
  return Object.fromEntries(
    Object.entries({
      id: a.id,
      date: a.date,
      jour: formatDayFr(a.date),
      sport: a.sport,
      titre: a.title,
      statut: a.status,
      duree_min: a.status === "completed" ? a.minutes : undefined,
      duree_prevue_min: a.planned_minutes,
      distance_km: a.distance_km,
      denivele_m: a.elevation_m,
      intensite: a.intensity,
      tss: a.status === "completed" ? (a.tss ?? "inconnu") : undefined,
      tss_prevu: a.planned_tss,
      rpe: a.rpe,
      fc_moy: a.avg_hr,
      puissance_moy_w: a.avg_power,
      description: a.description?.slice(0, 200),
    }).filter(([, v]) => v !== null && v !== undefined && v !== "")
  );
}

const outdoorKey = (sport: string): "running" | "cycling" | null =>
  ["cycling", "mountain-biking"].includes(sport)
    ? "cycling"
    : ["running", "walking", "hiking"].includes(sport)
      ? "running"
      : null;

export function buildDossier(state: AthleteState) {
  const { today, metrics, activities } = state;
  const monday = mondayOf(today);
  const load = loadSummary(state.load, activities, today);
  const recoverySource = [...metrics]
    .reverse()
    .find((m) => m.recovery_score !== null)?.recovery_source;
  const weeks = pastWeeks(activities, today, 4);
  const feeling = metrics.find((m) => m.date === today);
  const last14 = activities.filter((a) => a.date >= addDays(today, -14) && a.date < today);

  return {
    maintenant: {
      date: today,
      jour: formatDayFr(today),
      heure: state.time,
      fuseau: state.timezone,
    },
    athlete: {
      prenom: state.first_name,
      ...state.profile,
      weekly_hours: undefined,
      volume_cible_total_h_par_semaine: state.profile.weekly_hours,
      sports: state.sports.map((s) => ({ sport: s.slug, niveau: s.level })),
      zones: allTargets(state),
      disponibilites: Object.keys(state.availability).length
        ? Object.fromEntries(
            Object.entries(state.availability).map(([day, a]) => [
              DAY_FR[day],
              a?.available ? (a.slots ?? "disponible") : "indisponible",
            ])
          )
        : null,
    },
    memoire: state.memories.map((m) => ({
      categorie: m.category,
      fait: m.content,
      ...(m.review_at
        ? { a_reverifier: m.review_at <= today ? "maintenant" : m.review_at }
        : {}),
    })),
    objectifs: state.objectives.slice(0, 5).map((o) => ({
      nom: o.name,
      priorite: o.priority,
      type: o.type,
      sport: o.sport,
      date: o.date,
      jours_restants: o.days_remaining,
      phase: objectivePhase(o.days_remaining),
      temps_cible: o.target_time,
      notes: o.notes,
      volume_indicatif: indicativeVolume(o.type),
    })),
    recuperation: {
      source_du_score: getRecoverySourceLabel(recoverySource),
      score: readMetric(metrics, "recovery_score", today),
      vfc_ms: readMetric(metrics, "hrv_ms", today),
      fc_repos: readMetric(metrics, "resting_hr", today),
      sommeil_min: readMetric(metrics, "sleep_duration_minutes", today),
      score_sommeil: readMetric(metrics, "sleep_score", today),
      stress_garmin: readMetric(metrics, "avg_stress", today),
      ressenti_du_jour: feeling
        ? {
            fatigue_sur_10: feeling.fatigue_level,
            stress_sur_10: feeling.stress_level,
            humeur_sur_5: feeling.mood,
            note: feeling.notes,
          }
        : null,
    },
    charge: load && { ...load, statut_tsb: interpretTSB(load.tsb).label },
    semaine_en_cours: periodTotals(activities, monday, today),
    semaines_precedentes: weeks,
    seances_recentes: activities
      .filter((a) => a.status === "completed" && a.date <= today)
      .slice(-5)
      .map(briefActivity),
    seances_manquees_14j: last14.filter((a) => a.status === "skipped").length,
    planning: {
      aujourdhui: activities.filter((a) => a.date === today).map(briefActivity),
      a_venir: activities
        .filter((a) => a.date > today && a.date <= addDays(today, 10) && a.status === "planned")
        .slice(0, 10)
        .map(briefActivity),
    },
    verdict_du_jour: assessReadiness(state),
    meteo: weatherDays(state, 2),
    sources: {
      garmin: state.garmin.connected ? "connecté" : "non connecté",
      derniere_synchro: state.garmin.last_sync_at,
      lectures_en_echec: state.unavailable,
    },
  };
}

export function weatherDays(state: AthleteState, days: number) {
  if (!state.weather) return null;
  return {
    lieu: state.weather.location.city_name,
    jours: state.weather.forecast
      .filter((f) => f.date >= state.today)
      .slice(0, days)
      .map((f) => ({
        date: f.date,
        ciel: f.description,
        temperature: `${Math.round(f.temp_min_c)} à ${Math.round(f.temp_max_c)} °C`,
        vent_max_kmh: Math.round(f.wind_speed_kmh),
        pluie_mm: Math.round(f.precipitation_mm * 10) / 10,
        neige_mm: Math.round(f.snow_mm * 10) / 10,
        course: f.outdoor_feasibility.running,
        velo: f.outdoor_feasibility.cycling,
      })),
  };
}

export interface CoachAlert {
  id: string;
  level: "info" | "warning" | "danger";
  message: string;
  /** Message proposé à l'athlète pour agir. */
  action?: { label: string; prompt: string };
}

const PHASE_ADVICE: Record<string, string> = {
  "semaine de l'objectif": "Tu es dans la semaine de l'objectif : repos et activation légère.",
  affûtage: "Phase d'affûtage : baisse le volume, garde quelques rappels d'intensité courts.",
};

/** Alertes à l'ouverture du chat (US-26, US-32). Rien sans donnée du jour. */
export function buildAlerts(state: AthleteState): CoachAlert[] {
  const alerts: CoachAlert[] = [];
  const { today } = state;
  const planned = state.activities.filter((a) => a.date === today && a.status === "planned");
  const hard = planned.find((a) => isHard(a.intensity));
  const recovery = readMetric(state.metrics, "recovery_score", today);
  const adapt = {
    label: "Adapter la séance",
    prompt: "Propose-moi une adaptation de ma séance d'aujourd'hui selon mon état du jour.",
  };

  if (recovery?.age_days === 0 && recovery.value < 34 && hard) {
    alerts.push({
      id: "recovery",
      level: "warning",
      message: `⚠️ Alerte Récupération : ton score est à ${recovery.value} % et tu as une séance intense prévue (${hard.title}). Souhaites-tu qu'on adapte ?`,
      action: adapt,
    });
  }
  const load = state.load[state.load.length - 1];
  if (load && load.tsb < -30) {
    alerts.push({
      id: "load",
      level: "danger",
      message: `🚨 Alerte Charge : ton TSB est à ${load.tsb}. Une semaine allégée s'impose avant de reprendre la progression.`,
      action: {
        label: "Alléger ma semaine",
        prompt: "Mon TSB est critique : propose-moi d'alléger mes prochaines séances.",
      },
    });
  }
  const sleep = readMetric(state.metrics, "sleep_duration_minutes", today);
  if (sleep?.age_days === 0 && sleep.value < 360) {
    alerts.push({
      id: "sleep",
      level: "warning",
      message: `💤 Sommeil court : ${Math.floor(sleep.value / 60)} h ${String(sleep.value % 60).padStart(2, "0")} cette nuit. Garde de la marge sur l'intensité aujourd'hui.`,
      ...(hard ? { action: adapt } : {}),
    });
  }
  for (const o of state.objectives) {
    if (o.priority !== "A" || o.days_remaining === null || o.days_remaining > 14) continue;
    const phase = objectivePhase(o.days_remaining);
    alerts.push({
      id: `objective-${o.id}`,
      level: "info",
      message: `🎯 ${o.name} : J-${o.days_remaining}. ${PHASE_ADVICE[phase ?? ""] ?? ""}`.trim(),
    });
  }
  const forecast = state.weather?.forecast.find((f) => f.date === today);
  for (const session of planned) {
    const key = outdoorKey(session.sport);
    if (!forecast || !key || forecast.outdoor_feasibility[key] !== "deconseille") continue;
    const target =
      session.intensity && computeTarget(state, session.sport, session.intensity as never);
    const effort = target ? (target.power ?? target.pace ?? `RPE ${target.rpe}`) : null;
    const minutes = session.planned_minutes ? `${session.planned_minutes} min ` : "";
    alerts.push({
      id: `weather-${session.id}`,
      level: "warning",
      message: `🌬️ Conditions extérieures défavorables aujourd'hui (${forecast.description}, vent ${Math.round(forecast.wind_speed_kmh)} km/h). « ${session.title} » est déconseillée dehors. Alternative équivalente, si tu as le matériel : ${minutes}sur ${key === "cycling" ? "home trainer" : "tapis"}${effort ? `, même intensité (${effort})` : ", même intensité"}.`,
    });
    break;
  }
  return alerts;
}

/** Message unique de bienvenue (US-33), à partir du profil réel. */
export function buildWelcome(state: AthleteState): string {
  const sport = state.sports[0];
  const objective = state.objectives.find((o) => o.days_remaining !== null);
  const missing = sport ? computeTarget(state, sport.slug, "endurance").missing : [];
  const threshold = missing.filter((m) => !m.startsWith("FC"))[0];
  const tip = !state.garmin.connected
    ? "Première étape : connecte Garmin dans Intégrations, pour que je parte de tes vraies séances."
    : threshold
      ? `Première étape : renseigne ta ${threshold} dans ton profil, pour que je te donne des intensités précises.`
      : state.load.length < 14
        ? "Pour commencer, garde des séances faciles et régulières : j'ai besoin d'environ deux semaines de données pour bien juger ta charge."
        : "Pour commencer, demande-moi une analyse de tes quatre dernières semaines.";
  return [
    `Bienvenue${state.first_name ? ` ${state.first_name}` : ""} ! Je suis ton Coach IA${sport ? `, prêt à t'accompagner en ${sport.label.toLowerCase()}` : ""}.`,
    objective
      ? `Tu prépares **${objective.name}** dans ${objective.days_remaining} jours.`
      : "Tu n'as pas encore d'objectif daté : ajoute-en un pour donner une direction à ton entraînement.",
    tip,
    "Dis-moi comment tu te sens aujourd'hui, ou pose-moi ta première question.",
  ].join("\n\n");
}
