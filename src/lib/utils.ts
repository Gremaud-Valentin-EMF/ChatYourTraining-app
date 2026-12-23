import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins.toString().padStart(2, "0")}m`;
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.round(km * 1000)}m`;
  return `${km.toFixed(1)} km`;
}

export function formatPace(secondsPerKm: number): string {
  const total = Math.round(secondsPerKm);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")} /km`;
}

export function getRecoveryColor(score: number): string {
  if (score >= 67) return "text-success";
  if (score >= 34) return "text-warning";
  return "text-error";
}

export function getRecoveryLabel(score: number): string {
  if (score >= 67) return "Optimal";
  if (score >= 34) return "Modéré";
  return "Faible";
}

export function getSportIcon(sport: string): string {
  const icons: Record<string, string> = {
    running: "🏃",
    cycling: "🚴",
    swimming: "🏊",
    strength: "💪",
    triathlon: "🏊‍♂️🚴🏃",
    other: "⚡",
  };
  return icons[sport] || icons.other;
}

export function getSportColor(sport: string): string {
  const colors: Record<string, string> = {
    running: "#f97316", // Orange - course
    cycling: "#2563eb", // Bleu - vélo
    swimming: "#0ea5e9",
    strength: "#8b5cf6", // Violet - force
    triathlon: "#14b8a6",
    other: "#94a3b8",
  };
  return colors[sport] || colors.other;
}

export function daysUntil(dateString: string): number {
  // Une date seule serait lue en UTC : on la prend à minuit local.
  const targetDate = new Date(
    dateString.length === 10 ? `${dateString}T00:00:00` : dateString
  );
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  targetDate.setHours(0, 0, 0, 0);
  const diffTime = targetDate.getTime() - today.getTime();
  return Math.round(diffTime / (1000 * 60 * 60 * 24));
}

export function formatDateFr(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function formatDateShort(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
  });
}

export function toLocalDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Libellé de l'origine du score de récupération. */
export function getRecoverySourceLabel(source?: string | null): string | null {
  if (!source) return null;
  if (source === "training_readiness") return "Training Readiness";
  if (source.startsWith("body_battery")) return "Body Battery";
  return source;
}
