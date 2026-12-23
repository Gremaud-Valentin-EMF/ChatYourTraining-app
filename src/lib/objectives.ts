/** Règles des objectifs (US-06 à 08), partagées par la page et ses tests. */
export type Priority = "A" | "B" | "C";

export const MAX_A_PER_YEAR = 2;

export function validateObjective(
  form: { event_date: string; priority: Priority },
  others: { event_date: string | null; priority: string }[],
  today: string
): string | null {
  if (!form.event_date || form.event_date <= today) {
    return "La date de l'objectif doit être une date future";
  }
  const year = form.event_date.slice(0, 4);
  const sameYear = others.filter(
    (o) => o.priority === "A" && o.event_date?.slice(0, 4) === year
  );
  if (form.priority === "A" && sameYear.length >= MAX_A_PER_YEAR) {
    return "Vous ne pouvez avoir que 2 objectifs en priorité A par année";
  }
  return null;
}
