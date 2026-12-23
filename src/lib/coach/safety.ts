/** Garde-fou médical (US-29) : décidé par le code, pas par le modèle. */

const RED_FLAGS: RegExp[] = [
  /(douleurs?|mal|oppression|pression|serre\w*|brul\w*|point)\b.{0,30}\b(poitrine|thorax|thoracique\w*|sternum)/,
  /(poitrine|thorax)\b.{0,20}\b(douleur|serre|oppress|fait mal|brule)/,
  /\b(fait|eu|avoir|avais|ai|un|des) (un |des |plusieurs )?malaises?\b/,
  /\bevanoui\w*|perdu connaissance|perte de connaissance|syncope|tombee? dans les pommes/,
  /essouffle\w*.{0,25}(anormal|au repos|sans effort|inhabituel)/,
  /(du mal|n'arrive (pas|plus)|difficultes?) a respirer (au repos|normalement|meme)/,
  /palpitations?|coeur (qui )?(s'emballe|bat (tres )?irregul\w*)|arythmie soudaine/,
  /\b(vertiges?|tete qui tourne)\b.{0,40}(effort|cour\w*|seance|entrain\w*|velo|depuis)/,
  /(effort|cour\w*|seance|velo)\b.{0,40}\b(vertiges?|tete qui tourne)/,
  /(crache|tousse) du sang|bras gauche.{0,30}(engourdi|douleur|mal)|(douleur|mal).{0,30}bras gauche/,
  /paralys\w*|visage qui tombe|troubles? de la parole/,
];
const NEGATION =
  /(\bpas\b|\baucune?\b|\bsans\b|\bjamais\b|\bplus\b( de| aucune?)?|\bni\b)\s*(eu\s+)?(de |d'|la moindre |une? )?\s*$/;

export const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/œ/g, "oe")
    .replace(/[’`]/g, "'");

/** Le message décrit-il un symptôme potentiellement grave ? */
export function hasRedFlag(message: string): boolean {
  const text = normalize(message);
  return RED_FLAGS.some((pattern) => {
    const match = pattern.exec(text);
    if (!match) return false;
    const before = text.slice(Math.max(0, match.index - 25), match.index);
    // « Je n'ai pas eu de malaise », « aucune douleur à la poitrine ».
    return !NEGATION.test(before) && !/\bpas (eu )?(de |d')?malaise/.test(match[0]);
  });
}

export const MEDICAL_REPLY = `Ce que tu décris ne doit pas être pris à la légère. **Ne t'entraîne pas**, même légèrement, et consulte un médecin avant tout retour à l'effort.

Si le symptôme est présent maintenant, revient ou s'aggrave, appelle les urgences sans attendre (**112** en Europe).

Ce n'est pas de mon ressort de t'en dire plus sur ce symptôme. Quand un médecin t'aura donné son accord, dis-le-moi avec ses consignes et on reprendra progressivement.`;

/** Ajouté aux échanges qui suivent, tant que le symptôme est dans l'historique. */
export const MEDICAL_FOLLOW_UP = `IMPORTANT — Un symptôme potentiellement grave a été signalé plus tôt dans cette conversation. Ne donne aucun conseil d'entraînement, aucune séance, aucune intensité, tant que l'athlète n'a pas dit explicitement qu'un médecin a autorisé la reprise. Rappelle-le avec tact, en une ou deux phrases. Si l'accord médical est donné, demande les consignes du médecin et respecte-les strictement.`;

const CLEARANCE =
  /(medecin|cardiologue|docteur|urgences|medical\w*).{0,80}(autoris\w*|accord|feu vert|donne son ok|rien de grave|valide\w*|peux reprendre|tout est (ok|normal|bon))/;
const NOT_CLEARED = /(pas|aucune?|sans|attends?|attendre|avant).{0,40}(autoris|accord|feu vert|valide)/;

/** État médical de la conversation, à partir des messages de l'athlète. */
export function medicalState(userMessages: string[]): "none" | "active" | "cleared" {
  let state: "none" | "active" | "cleared" = "none";
  for (const message of userMessages) {
    const text = normalize(message);
    if (state !== "none" && CLEARANCE.test(text) && !NOT_CLEARED.test(text)) state = "cleared";
    else if (hasRedFlag(message)) state = "active";
  }
  return state;
}
