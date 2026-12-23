/** Règles d'affichage du tableau de bord (US-07, 16, 17). Fonctions pures. */
import { daysBetween } from "@/lib/dates";

export const HARD_INTENSITIES = ["threshold", "vo2max", "anaerobic"];
/** Sous ce score, une séance intense est déconseillée (US-16). */
export const LOW_RECOVERY = 34;

export interface LoadAlert {
  level: "info" | "danger";
  message: string;
}

export function getLoadAlert(tsb: number | null): LoadAlert | null {
  if (tsb === null) return null;
  const value = Math.round(tsb);
  if (tsb < -30) {
    return {
      level: "danger",
      message: `🚨 Risque de surentraînement : ton TSB est à ${value}. Réduis ton TSS de 50% cette semaine.`,
    };
  }
  if (tsb <= -10) {
    return {
      level: "info",
      message: `💪 Zone de charge productive : ton TSB est à ${value}. Tu progresses — surveille ta récupération.`,
    };
  }
  return null;
}

/** La récupération est-elle insuffisante pour cette séance ? */
export function isTooHardToday(
  recovery: number | null,
  workout: { intensity: string | null; status: string }
): boolean {
  return (
    recovery !== null &&
    recovery < LOW_RECOVERY &&
    ["planned", "in_progress"].includes(workout.status) &&
    HARD_INTENSITIES.includes(workout.intensity ?? "")
  );
}

/** Objectif actif : le prochain A, sinon B, sinon C ; le plus proche à priorité égale. */
export function pickActiveObjective<T extends { event_date: string | null; priority: string }>(
  objectives: T[],
  today: string
): T | null {
  return (
    objectives
      .filter((o) => o.event_date && o.event_date >= today)
      .sort(
        (a, b) =>
          a.priority.localeCompare(b.priority) || a.event_date!.localeCompare(b.event_date!)
      )[0] ?? null
  );
}

/** Objectifs A à moins de 7 jours, pour l'alerte J-X (US-07). */
export function upcomingObjectives<
  T extends { event_date: string | null; priority: string },
>(
  objectives: T[],
  today: string
): (T & { days: number })[] {
  return objectives
    .filter((o) => o.event_date && o.priority === "A")
    .map((o) => ({ ...o, days: daysBetween(today, o.event_date!) }))
    .filter((o) => o.days >= 0 && o.days < 7)
    .sort((a, b) => a.days - b.days);
}

export interface WeekSession {
  status: string;
  planned_duration_minutes: number | null;
  actual_duration_minutes: number | null;
  tss: number | null;
  planned_tss: number | null;
}

/**
 * Réalisé et cibles de la semaine.
 * - Heures : volume hebdomadaire du profil, sinon total des séances planifiées.
 * - TSS : total planifié, sinon CTL × 7 (charge qui maintient la forme actuelle).
 */
export function summarizeWeek(
  sessions: WeekSession[],
  profileHours: number | null,
  ctl: number | null
) {
  const done = sessions.filter((s) => s.status === "completed");
  // Une séance réalisée sans durée prévue n'était pas au programme.
  const planned = sessions.filter(
    (s) => s.status !== "completed" || s.planned_duration_minutes !== null
  );
  const sum = (list: WeekSession[], value: (s: WeekSession) => number | null) =>
    Math.round(list.reduce((total, s) => total + (value(s) ?? 0), 0));
  const plannedTss = sum(planned, (s) => s.planned_tss ?? s.tss);
  return {
    completedMinutes: sum(done, (s) => s.actual_duration_minutes ?? s.planned_duration_minutes),
    completedTss: sum(done, (s) => s.tss),
    completedSessions: done.length,
    targetMinutes: profileHours
      ? Math.round(profileHours * 60)
      : sum(planned, (s) => s.planned_duration_minutes),
    targetTss: plannedTss || Math.round((ctl ?? 0) * 7),
    targetSessions: planned.length,
  };
}
