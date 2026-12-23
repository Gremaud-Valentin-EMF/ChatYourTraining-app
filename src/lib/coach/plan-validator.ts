/**
 * Cadre et contrôle des plans (US-27) et adaptations (US-28).
 * Le modèle compose ; ces règles décident de ce qui peut être proposé.
 */
import { addDays, daysBetween, formatDayFr, isIsoDate, weekdayKey } from "@/lib/dates";
import { MVP_SPORT_SLUGS } from "@/lib/calculations/manual-activity";
import { pastWeeks } from "./analytics";
import { normalize } from "./safety";
import {
  INTENSITIES,
  isHard,
  type ActivityState,
  type AthleteState,
  type Intensity,
} from "./types";

export const MAX_PLAN_WEEKS = 12;
/** TSS moyen par heure d'une séance complète, échauffement et récupérations compris. */
const TSS_PER_HOUR: Record<Intensity, number> = {
  recovery: 30,
  endurance: 50,
  tempo: 65,
  threshold: 75,
  vo2max: 80,
  anaerobic: 80,
};
const TOLERANCE = 1.1;

export const sessionTss = (intensity: Intensity, minutes: number) =>
  Math.round((TSS_PER_HOUR[intensity] * minutes) / 60);

export interface FrameWeek {
  index: number;
  start: string;
  end: string;
  type: "charge" | "allégée" | "affûtage";
  max_tss: number;
  max_minutes: number | null;
  available_dates: string[];
}

export interface PlanFrame {
  basis: string;
  weekly_tss_reference: number;
  weeks: FrameWeek[];
  /** Séances déjà prévues hors plan : conservées et comptées dans la charge. */
  kept_sessions: { date: string; title: string; intensity: string | null; tss: number | null }[];
  constraints: string[];
}

/** Séances planifiées à la main : jamais remplacées par un plan. */
const manualPlanned = (state: AthleteState, from: string, to: string) =>
  state.activities.filter(
    (a) => a.status === "planned" && !a.plan_id && a.date >= from && a.date <= to
  );

export function buildPlanFrame(
  state: AthleteState,
  weekCount: number,
  requestedStart?: string
): PlanFrame {
  const count = Math.min(MAX_PLAN_WEEKS, Math.max(1, Math.round(weekCount) || 1));
  const start =
    isIsoDate(requestedStart) && requestedStart >= state.today
      ? requestedStart
      : addDays(state.today, 1);
  const weekly = state.profile.weekly_hours;

  // Point de départ = ce qui a été fait, pas ce qui est souhaité.
  const history = pastWeeks(state.activities, state.today, 4);
  const active = history.filter((w) => w.tss > 0);
  let reference: number;
  let basis: string;
  if (active.length >= 2) {
    reference = history.reduce((s, w) => s + w.tss, 0) / history.length;
    basis = `moyenne réelle des 4 dernières semaines : ${Math.round(reference)} TSS/semaine`;
    const floor = weekly ? weekly * 50 * 0.4 : 100;
    if (reference < floor) {
      reference = floor;
      basis += `, relevée à ${Math.round(floor)} (reprise douce)`;
    }
  } else {
    reference = weekly ? weekly * 50 * 0.6 : 120;
    basis = `historique insuffisant : départ prudent à ${Math.round(reference)} TSS/semaine`;
  }

  const load = state.load[state.load.length - 1];
  const overloaded = Boolean(load && load.tsb < -30);
  if (overloaded) basis += ` ; première semaine allégée, TSB à ${load.tsb}`;
  const target = state.objectives.find((o) => o.priority === "A" && o.date && o.date >= start);

  let level = reference;
  let sinceRest = 0;
  const weeks: FrameWeek[] = [];
  for (let i = 0; i < count; i++) {
    const from = addDays(start, i * 7);
    const to = addDays(from, 6);
    const daysToGoal = target?.date ? daysBetween(from, target.date) : null;
    const taper = daysToGoal !== null && daysToGoal >= 0 && daysToGoal < 14;
    let type: FrameWeek["type"] = "charge";
    let factor = 1;
    if (taper) {
      type = "affûtage";
      factor = daysToGoal! < 7 ? 0.5 : 0.65;
    } else if ((i === 0 && overloaded) || sinceRest === 3) {
      type = "allégée";
      factor = 0.6;
      sinceRest = 0;
    } else {
      level *= 1.1; // progression maximale de 10 %
      sinceRest++;
    }
    weeks.push({
      index: i + 1,
      start: from,
      end: to,
      type,
      max_tss: Math.round(level * factor),
      max_minutes: weekly ? Math.round(weekly * 60 * (type === "charge" ? 1 : factor)) : null,
      available_dates: Array.from({ length: 7 }, (_, d) => addDays(from, d)).filter(
        (d) => state.availability[weekdayKey(d)]?.available !== false
      ),
    });
  }

  const end = weeks[weeks.length - 1].end;
  return {
    basis,
    weekly_tss_reference: Math.round(reference),
    weeks,
    kept_sessions: manualPlanned(state, start, end).map((a) => ({
      date: a.date,
      title: a.title,
      intensity: a.intensity,
      tss: a.planned_tss,
    })),
    constraints: state.memories.map((m) => `${m.category} : ${m.content}`),
  };
}

export interface PlanSession {
  date: string;
  sport: string;
  title: string;
  description: string;
  duration_minutes: number;
  intensity: Intensity;
  tss: number;
  weather_note?: string;
}
export interface Plan {
  summary: string;
  weeks: {
    index: number;
    focus: string;
    type: FrameWeek["type"];
    start: string;
    end: string;
    total_tss: number;
    total_minutes: number;
    sessions: PlanSession[];
  }[];
}

const EQUIPMENT: Record<string, { label: string; pattern: RegExp }> = {
  home_trainer: { label: "home trainer", pattern: /home.?trainer|velo d'interieur|spinning/ },
  treadmill: { label: "tapis de course", pattern: /tapis/ },
  gym: { label: "salle ou charges", pattern: /salle|halter|barre|charges|kettlebell|muscu/ },
  pool: { label: "piscine", pattern: /piscine|bassin/ },
};
export const EQUIPMENT_KEYS = Object.keys(EQUIPMENT);

// Seul « pas de tapis » écarte un matériel ; « home trainer, pas de tapis » garde le premier.
function hasEquipment(state: AthleteState, key: string): boolean {
  const { pattern } = EQUIPMENT[key];
  return state.memories
    .filter((m) => m.category === "equipment")
    .some((m) =>
      normalize(m.content)
        .split(/[,;.]|\bmais\b|\bet\b/)
        .some((part) => pattern.test(part) && !/\b(pas|aucune?|sans|ni)\b/.test(part))
    );
}

type RawSession = Record<string, unknown>;

/** Contrôle une séance isolée et recalcule son TSS. */
function checkSession(
  raw: RawSession,
  state: AthleteState,
  label: string,
  errors: string[]
): PlanSession | null {
  const before = errors.length;
  const { date, sport, title, intensity } = raw;
  const minutes = Math.round(Number(raw.duration_minutes));
  if (!isIsoDate(date)) errors.push(`${label} : date invalide.`);
  else if (date < state.today) errors.push(`${label} : la date ${date} est passée.`);
  if (!(MVP_SPORT_SLUGS as readonly unknown[]).includes(sport))
    errors.push(`${label} : sport inconnu « ${String(sport)} ».`);
  if (typeof title !== "string" || !title.trim()) errors.push(`${label} : titre manquant.`);
  if (!(INTENSITIES as readonly unknown[]).includes(intensity))
    errors.push(`${label} : intensité inconnue « ${String(intensity)} ».`);
  if (!Number.isFinite(minutes) || minutes < 10 || minutes > 600)
    errors.push(`${label} : durée hors limites (10 à 600 min).`);
  for (const key of Array.isArray(raw.equipment) ? raw.equipment : []) {
    if (EQUIPMENT[String(key)] && !hasEquipment(state, String(key)))
      errors.push(
        `${label} : ${EQUIPMENT[String(key)].label} non confirmé par l'athlète. Choisis une séance sans ce matériel, ou pose la question.`
      );
  }
  if (errors.length > before) return null;
  return {
    date: date as string,
    sport: sport as string,
    title: (title as string).trim().slice(0, 120),
    description: typeof raw.description === "string" ? raw.description.slice(0, 2000) : "",
    duration_minutes: minutes,
    intensity: intensity as Intensity,
    tss: sessionTss(intensity as Intensity, minutes),
    ...(typeof raw.weather_note === "string" && raw.weather_note
      ? { weather_note: raw.weather_note.slice(0, 200) }
      : {}),
  };
}

export function validatePlan(
  raw: { summary?: unknown; start_date?: unknown; weeks?: unknown },
  state: AthleteState
): { plan: Plan | null; errors: string[] } {
  const rawWeeks = Array.isArray(raw.weeks) ? (raw.weeks as Record<string, unknown>[]) : [];
  if (!rawWeeks.length) return { plan: null, errors: ["Le plan ne contient aucune semaine."] };
  if (rawWeeks.length > MAX_PLAN_WEEKS)
    return { plan: null, errors: [`Le plan est limité à ${MAX_PLAN_WEEKS} semaines.`] };

  const errors: string[] = [];
  const frame = buildPlanFrame(state, rawWeeks.length, String(raw.start_date ?? ""));
  const kept = manualPlanned(state, frame.weeks[0].start, frame.weeks[frame.weeks.length - 1].end);
  const goalDates = new Set(state.objectives.map((o) => o.date));
  const hardDays = new Set(kept.filter((a) => isHard(a.intensity)).map((a) => a.date));

  const weeks = frame.weeks.map((week, w) => {
    const items = Array.isArray(rawWeeks[w].sessions) ? (rawWeeks[w].sessions as RawSession[]) : [];
    const sessions = items
      .map((s, i) => checkSession(s ?? {}, state, `Semaine ${w + 1}, séance ${i + 1}`, errors))
      .filter((s): s is PlanSession => s !== null)
      .sort((a, b) => a.date.localeCompare(b.date));

    for (const s of sessions) {
      const day = formatDayFr(s.date);
      if (s.date < week.start || s.date > week.end)
        errors.push(`« ${s.title} » (${s.date}) est hors de la semaine ${week.start} → ${week.end}.`);
      const slot = state.availability[weekdayKey(s.date)];
      // Le jour J s'impose, même si ce jour est d'habitude indisponible.
      if (goalDates.has(s.date)) continue;
      if (slot && !slot.available) errors.push(`${day} : jour indisponible.`);
    }
    const byDay = new Map<string, PlanSession[]>();
    sessions.forEach((s) => byDay.set(s.date, [...(byDay.get(s.date) ?? []), s]));
    byDay.forEach((list, date) => {
      const slot = state.availability[weekdayKey(date)];
      const total = list.reduce((t, s) => t + s.duration_minutes, 0);
      if (slot?.minutes && total > slot.minutes && !goalDates.has(date))
        errors.push(
          `${formatDayFr(date)} : ${total} min prévues pour ${slot.minutes} min disponibles (${slot.slots}).`
        );
      const hard = list.filter((s) => isHard(s.intensity)).length;
      if (hard + (hardDays.has(date) ? 1 : 0) > 1)
        errors.push(`${formatDayFr(date)} : deux séances intenses le même jour.`);
    });
    sessions.filter((s) => isHard(s.intensity)).forEach((s) => hardDays.add(s.date));

    const keptHere = kept.filter((a) => a.date >= week.start && a.date <= week.end);
    // L'épreuve elle-même n'est pas une charge d'entraînement à plafonner.
    const counted = sessions.filter((s) => !goalDates.has(s.date));
    const load =
      counted.reduce((t, s) => t + s.tss, 0) + keptHere.reduce((t, a) => t + (a.planned_tss ?? 0), 0);
    const minutes =
      counted.reduce((t, s) => t + s.duration_minutes, 0) +
      keptHere.reduce((t, a) => t + (a.planned_minutes ?? 0), 0);
    if (load > week.max_tss * TOLERANCE)
      errors.push(
        `Semaine ${w + 1} (${week.type}) : ${load} TSS au total, maximum ${week.max_tss}. Réduis durée ou intensité.`
      );
    if (week.max_minutes && minutes > week.max_minutes * TOLERANCE)
      errors.push(`Semaine ${w + 1} : ${minutes} min au total, maximum ${week.max_minutes}.`);
    // Deux jours sans intensité et courts, ou sans séance.
    const easy = Array.from({ length: 7 }, (_, d) => addDays(week.start, d)).filter((d) => {
      const list = byDay.get(d) ?? [];
      return (
        !keptHere.some((a) => a.date === d) &&
        list.every(
          (s) => ["recovery", "endurance"].includes(s.intensity) && s.duration_minutes <= 45
        )
      );
    });
    if (easy.length < 2) errors.push(`Semaine ${w + 1} : prévois au moins 2 jours légers ou de repos.`);

    return {
      index: week.index,
      focus: String(rawWeeks[w].focus ?? "").slice(0, 120),
      type: week.type,
      start: week.start,
      end: week.end,
      total_tss: sessions.reduce((t, s) => t + s.tss, 0),
      total_minutes: sessions.reduce((t, s) => t + s.duration_minutes, 0),
      sessions,
    };
  });

  const hard = Array.from(hardDays).sort();
  for (let i = 2; i < hard.length; i++) {
    if (daysBetween(hard[i - 2], hard[i]) === 2)
      errors.push(`Trois jours intenses d'affilée jusqu'au ${formatDayFr(hard[i])}.`);
  }
  if (weeks.every((w) => w.sessions.length === 0)) errors.push("Le plan ne contient aucune séance.");
  if (errors.length) return { plan: null, errors: Array.from(new Set(errors)) };
  return {
    plan: { summary: String(raw.summary ?? "").slice(0, 500), weeks },
    errors: [],
  };
}

export interface AdaptationChange {
  activity_id: string;
  action: "update" | "cancel";
  reason: string;
  before: Omit<PlanSession, "tss" | "intensity" | "duration_minutes"> & {
    tss: number | null;
    intensity: string | null;
    duration_minutes: number | null;
  };
  after: PlanSession | null;
}
export interface Adaptation {
  summary: string;
  changes: AdaptationChange[];
}

export function validateAdaptation(
  raw: { summary?: unknown; changes?: unknown },
  state: AthleteState
): { adaptation: Adaptation | null; errors: string[] } {
  const items = Array.isArray(raw.changes) ? (raw.changes as RawSession[]) : [];
  if (!items.length) return { adaptation: null, errors: ["Aucune modification proposée."] };
  const errors: string[] = [];
  const seen = new Set<string>();
  const changes: AdaptationChange[] = [];

  items.forEach((item, i) => {
    const label = `Modification ${i + 1}`;
    const current: ActivityState | undefined = state.activities.find(
      (a) => a.id === item.activity_id
    );
    if (!current) {
      errors.push(`${label} : séance introuvable. Utilise un id de get_planned_sessions.`);
      return;
    }
    if (current.date < state.today) {
      errors.push(
        `${label} : « ${current.title} » est passée et ne peut pas être modifiée. Propose d'adapter les séances futures.`
      );
      return;
    }
    if (current.status !== "planned") {
      errors.push(`${label} : « ${current.title} » n'est plus une séance planifiée.`);
      return;
    }
    if (seen.has(current.id)) {
      errors.push(`${label} : la même séance apparaît deux fois.`);
      return;
    }
    seen.add(current.id);
    const before: AdaptationChange["before"] = {
      date: current.date,
      sport: current.sport,
      title: current.title,
      description: current.description ?? "",
      duration_minutes: current.planned_minutes,
      intensity: current.intensity,
      tss: current.planned_tss,
    };
    const reason = String(item.reason ?? "").slice(0, 300);
    if (item.action === "cancel") {
      changes.push({ activity_id: current.id, action: "cancel", reason, before, after: null });
      return;
    }
    const after = checkSession(
      {
        date: item.date ?? before.date,
        sport: item.sport ?? before.sport,
        title: item.title ?? before.title,
        description: item.description ?? before.description,
        duration_minutes: item.duration_minutes ?? before.duration_minutes,
        intensity: item.intensity ?? before.intensity,
        equipment: item.equipment,
      },
      state,
      label,
      errors
    );
    if (!after) return;
    if (
      after.date !== before.date &&
      state.availability[weekdayKey(after.date)]?.available === false
    )
      errors.push(`${label} : ${formatDayFr(after.date)} est un jour indisponible.`);
    changes.push({ activity_id: current.id, action: "update", reason, before, after });
  });

  // Une journée ne doit pas se retrouver avec deux séances intenses.
  const result = [
    ...state.activities
      .filter((a) => a.status === "planned" && a.date >= state.today && !seen.has(a.id))
      .map((a) => ({ date: a.date, intensity: a.intensity })),
    ...changes.flatMap((c) => (c.after ? [c.after] : [])),
  ].filter((s) => isHard(s.intensity));
  for (const c of changes) {
    if (c.after && isHard(c.after.intensity)) {
      if (result.filter((r) => r.date === c.after!.date).length > 1)
        errors.push(`${formatDayFr(c.after.date)} : deux séances intenses le même jour.`);
    }
  }
  if (errors.length) return { adaptation: null, errors: Array.from(new Set(errors)) };
  return { adaptation: { summary: String(raw.summary ?? "").slice(0, 500), changes }, errors: [] };
}
