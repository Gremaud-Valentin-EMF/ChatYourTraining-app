/** Zones d'entraînement en valeurs absolues. Le modèle ne les calcule jamais. */
import { INTENSITIES, type AthleteState, type Intensity } from "./types";

type Range = [number, number | null];

/** % de VMA. Seuil : 85-88 % (US-24). */
const VMA: Record<Intensity, Range> = {
  recovery: [55, 65],
  endurance: [65, 75],
  tempo: [78, 85],
  threshold: [85, 88],
  vo2max: [95, 105],
  anaerobic: [105, 120],
};
/** % de la vitesse seuil, quand seule l'allure seuil est connue. */
const THRESHOLD_SPEED: Record<Intensity, Range> = {
  recovery: [65, 75],
  endurance: [75, 87],
  tempo: [90, 96],
  threshold: [98, 102],
  vo2max: [106, 115],
  anaerobic: [115, 130],
};
/** % de FTP (Coggan). */
const FTP: Record<Intensity, Range> = {
  recovery: [45, 55],
  endurance: [56, 75],
  tempo: [76, 90],
  threshold: [91, 105],
  vo2max: [106, 120],
  anaerobic: [121, 150],
};
/** % de FC seuil (Friel, simplifié). */
const LTHR: Record<Intensity, Range> = {
  recovery: [65, 80],
  endurance: [81, 89],
  tempo: [90, 94],
  threshold: [95, 102],
  vo2max: [103, 106],
  anaerobic: [106, null],
};
/** % de FC max, si la FC seuil n'est pas connue. */
const HRMAX: Record<Intensity, Range> = {
  recovery: [50, 60],
  endurance: [60, 75],
  tempo: [76, 84],
  threshold: [85, 91],
  vo2max: [92, 97],
  anaerobic: [97, null],
};
const RPE: Record<Intensity, string> = {
  recovery: "1-2",
  endurance: "3-4",
  tempo: "5-6",
  threshold: "7-8",
  vo2max: "9",
  anaerobic: "9-10",
};

export function pace(secondsPerKm: number): string {
  const total = Math.round(secondsPerKm);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, "0")}`;
}

/** "4'24-4'15/km" : la borne lente d'abord. */
function paceRange(kmh: number, [low, high]: Range): string {
  const at = (pct: number) => pace(3600 / ((kmh * pct) / 100));
  return `${at(low)}-${at(high ?? low)}/km`;
}

const percent = ([low, high]: Range) => (high === null ? `> ${low} %` : `${low}-${high} %`);
const apply = (value: number, [low, high]: Range, unit: string) => {
  const at = (pct: number) => Math.round((value * pct) / 100);
  return high === null ? `> ${at(low)} ${unit}` : `${at(low)}-${at(high)} ${unit}`;
};

export interface Target {
  intensity: Intensity;
  rpe: string;
  pace?: string;
  power?: string;
  heart_rate?: string;
  basis: string[];
  missing: string[];
}

export function computeTarget(state: AthleteState, sport: string, intensity: Intensity): Target {
  const target: Target = { intensity, rpe: RPE[intensity], basis: [], missing: [] };
  const profile = state.sports.find((s) => s.slug === sport);

  if (sport === "running") {
    if (profile?.vma_kmh) {
      target.pace = paceRange(profile.vma_kmh, VMA[intensity]);
      target.basis.push(`VMA ${profile.vma_kmh} km/h × ${percent(VMA[intensity])}`);
    } else if (profile?.threshold_pace_per_km) {
      target.pace = paceRange(3600 / profile.threshold_pace_per_km, THRESHOLD_SPEED[intensity]);
      target.basis.push(
        `allure seuil ${pace(profile.threshold_pace_per_km)}/km, ${percent(THRESHOLD_SPEED[intensity])} de la vitesse seuil`
      );
    } else {
      target.missing.push("VMA ou allure seuil");
    }
  }
  if (sport === "cycling" || sport === "mountain-biking") {
    const ftp =
      profile?.ftp_watts ??
      state.sports.find((s) => ["cycling", "mountain-biking"].includes(s.slug) && s.ftp_watts)
        ?.ftp_watts;
    if (ftp) {
      target.power = apply(ftp, FTP[intensity], "W");
      target.basis.push(`FTP ${ftp} W × ${percent(FTP[intensity])}`);
    } else {
      target.missing.push("FTP");
    }
  }
  const { lthr, hr_max } = state.profile;
  if (sport !== "strength") {
    if (lthr) {
      target.heart_rate = apply(lthr, LTHR[intensity], "bpm");
      target.basis.push(`FC seuil ${lthr} bpm × ${percent(LTHR[intensity])}`);
    } else if (hr_max) {
      target.heart_rate = apply(hr_max, HRMAX[intensity], "bpm");
      target.basis.push(`FC max ${hr_max} bpm × ${percent(HRMAX[intensity])}`);
    } else {
      target.missing.push("FC seuil ou FC max");
    }
  }
  return target;
}

/** Bornes basses des zones FC (bpm), pour répartir le temps d'une séance. */
export function heartRateFloors(state: AthleteState): number[] | null {
  const { lthr, hr_max } = state.profile;
  const [base, table] = lthr ? [lthr, LTHR] : hr_max ? [hr_max, HRMAX] : [null, null];
  if (!base || !table) return null;
  return INTENSITIES.map((i) => Math.round((base * table[i][0]) / 100));
}

/** Tableau compact pour le dossier du coach. */
export function allTargets(state: AthleteState) {
  return state.sports
    .filter((s) => s.slug !== "strength" && s.slug !== "other")
    .map((s) => ({
      sport: s.slug,
      zones: Object.fromEntries(
        INTENSITIES.map((i) => {
          const t = computeTarget(state, s.slug, i);
          return [
            i,
            [t.pace, t.power, t.heart_rate, `RPE ${t.rpe}`].filter(Boolean).join(" · "),
          ];
        })
      ),
      seuils_manquants: computeTarget(state, s.slug, "endurance").missing,
    }));
}
