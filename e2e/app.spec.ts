import { expect, test, type Page } from "@playwright/test";

const BACKEND = "http://localhost:54399";
const USER = "11111111-1111-4111-8111-111111111111";
const EMAIL = "athlete@test.local";
const PASSWORD = "Motdepasse-123";

const sql = async (query: string, params: unknown[] = []) => {
  const r = await fetch(`${BACKEND}/test/sql`, { method: "POST", body: JSON.stringify({ sql: query, params }) });
  return (await r.json()) as Record<string, unknown>[];
};
const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString("en-CA", { timeZone: "Europe/Paris" });
};
const login = async (page: Page, password = PASSWORD, email = EMAIL) => {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
};
const signedIn = async (page: Page) => {
  await login(page);
  await page.waitForURL("**/dashboard");
};
const ask = async (page: Page, text: string) => {
  const input = page.getByPlaceholder("Pose ta question au coach…");
  await expect(input).toBeEnabled();
  await input.fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
};
/** Conversation d'accueil affichée : l'ouverture du chat est terminée. */
const openChat = async (page: Page) => {
  await page.goto("/chat");
  await expect(page.getByText("Bienvenue Alex")).toBeVisible();
};

test.beforeEach(async () => {
  await fetch(`${BACKEND}/test/reset`, { method: "POST" });
});

test("pages protégées sans session", async ({ page }) => {
  for (const path of ["/chat", "/objectives", "/dashboard"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
  }
});

test("US-02 : message générique, puis blocage au 5e échec même dans un autre navigateur", async ({ page, browser }) => {
  for (let i = 0; i < 4; i++) {
    await login(page, "Mauvais-mdp-1");
    await expect(page.getByText("E-mail ou mot de passe incorrect")).toBeVisible();
  }
  await login(page, "Mauvais-mdp-1");
  await expect(page.getByText(/temporairement bloqué/).first()).toBeVisible();
  const other = await (await browser.newContext()).newPage();
  await login(other);
  await expect(other.getByText(/temporairement bloqué/).first()).toBeVisible();
});

test("US-13, 16 : tableau de bord", async ({ page }) => {
  await signedIn(page);
  await expect(page.getByText("-25").first()).toBeVisible();
  await expect(page.getByText("Seuil 3x10").first()).toBeVisible();
  await expect(page.getByText(/Body Battery/).first()).toBeVisible();
});

test("US-06, 07 : objectifs", async ({ page }) => {
  await signedIn(page);
  await page.goto("/objectives");
  await expect(page.getByText("Aucun objectif défini")).toBeVisible();
  await page.getByRole("button", { name: "Créer mon premier objectif" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Nom/).fill("Semi de Lyon");
  await dialog.getByLabel("Type d'événement").fill("Semi-marathon");
  await dialog.locator('input[type="date"]').fill(day(-1));
  await dialog.getByText("Choisissez un sport").click();
  await page.getByText("Course à pied", { exact: true }).last().click();
  const submit = dialog.getByRole("button", { name: /Créer|Ajouter|Enregistrer/ }).last();
  await submit.click();
  await expect(dialog.getByText("La date de l'objectif doit être une date future")).toBeVisible();
  await dialog.locator('input[type="date"]').fill(day(40));
  await submit.click();
  await expect(page.getByText("Semi de Lyon").first()).toBeVisible();
  const [row] = await sql("SELECT priority, sport_id FROM objectives WHERE user_id = $1", [USER]);
  expect(row).toMatchObject({ priority: "B" });
  expect(row.sport_id).toBeTruthy();
});

test("US-19, 21 : créer une séance, puis la marquer comme faite", async ({ page }) => {
  await signedIn(page);
  await page.goto("/calendar");
  await page.getByText("Seuil 3x10").first().click();
  await page.getByRole("button", { name: /Marquer comme fait/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Valider" }).click();
  await expect
    .poll(async () => (await sql("SELECT status, tss > 0 AS tss FROM activities WHERE title = 'Seuil 3x10'"))[0])
    .toEqual({ status: "completed", tss: true });
  await expect
    .poll(async () => (await sql("SELECT daily_tss::int > 0 AS ok FROM training_load WHERE date = $1", [day()]))[0]?.ok)
    .toBe(true);
});

test("US-26, 33 : alertes et bienvenue unique", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await expect(page.getByText(/Alerte Récupération : ton score est à 28 %/)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Bienvenue Alex")).toHaveCount(1);
  expect(await sql("SELECT 1 FROM chat_sessions")).toHaveLength(1);
});

test("US-23, 25 : réponse, données utilisées, conversation restaurée", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await ask(page, "Est-ce que je peux faire ma séance d'aujourd'hui ?");
  await expect(page.getByText(/TSB est à -25 et ta récupération à 28 %/)).toBeVisible();
  await page.getByText("Données utilisées").click();
  await expect(page.getByText(/Récupération 28 % \(Body Battery/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/TSB est à -25/)).toBeVisible();
  const [m] = await sql("SELECT context_snapshot FROM chat_messages WHERE role = 'user'");
  expect(m.context_snapshot).toBeTruthy();
});

test("US-23 : panne, message conservé, bouton Réessayer", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await ask(page, "panne");
  await expect(page.getByText(/momentanément indisponible/)).toBeVisible();
  await expect(page.getByText("panne", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  expect(await sql("SELECT 1 FROM chat_messages WHERE role = 'user'")).toHaveLength(1);
});

test("US-27 : plan proposé, conservé au rechargement, accepté sans toucher aux séances manuelles", async ({ page }) => {
  await signedIn(page);
  await sql(
    "INSERT INTO activities (user_id, sport_id, title, scheduled_date, status, source) SELECT $1, id, 'Sortie club', $2, 'planned', 'manual' FROM sports WHERE name = 'running'",
    [USER, day(6)]
  );
  await openChat(page);
  await ask(page, "Génère-moi un plan de 3 semaines");
  await expect(page.getByRole("button", { name: "Accepter ce plan" })).toBeVisible();
  expect(await sql("SELECT 1 FROM activities WHERE plan_id IS NOT NULL")).toHaveLength(0);
  await page.reload();
  await page.getByRole("button", { name: "Accepter ce plan" }).click();
  await expect(page.getByText("Au calendrier")).toBeVisible();
  expect(await sql("SELECT 1 FROM activities WHERE plan_id IS NOT NULL AND status = 'planned'")).toHaveLength(9);
  expect(await sql("SELECT 1 FROM activities WHERE title = 'Sortie club'")).toHaveLength(1);
});

test("US-27 : refus confirmé, champ prérempli", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await ask(page, "Génère-moi un plan de 3 semaines");
  await page.getByRole("button", { name: "Refuser" }).click();
  await page.getByRole("button", { name: "Oui, refuser" }).click();
  await expect(page.getByTestId("proposal")).toHaveCount(0);
  await expect(page.getByPlaceholder("Pose ta question au coach…")).toHaveValue(/ne me convient pas/);
});

test("US-28 : adaptation appliquée en répondant « Ok »", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await ask(page, "Je me sens vraiment à plat");
  await expect(page.getByText("Adaptation proposée")).toBeVisible();
  await ask(page, "Ok");
  await expect(page.getByText(/1 séance mise à jour/)).toBeVisible();
  const [a] = await sql("SELECT title, planned_duration_minutes AS d FROM activities WHERE scheduled_date = $1", [day()]);
  expect(a).toEqual({ title: "Endurance facile", d: 45 });
  await page.goto("/calendar");
  await expect(page.getByText("Endurance facile").first()).toBeVisible();
});

test("US-29 : symptôme grave, réponse fixe sans conseil d'entraînement", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await ask(page, "J'ai une douleur dans la poitrine quand je cours");
  await expect(page.getByText(/consulte un médecin avant tout retour/)).toBeVisible();
  await expect(page.getByText(/Verdict/)).toHaveCount(0);
});

test("US-34 : suppression d'une conversation", async ({ page }) => {
  await signedIn(page);
  await openChat(page);
  await page.getByRole("button", { name: "Options" }).click({ force: true });
  await page.getByRole("button", { name: "Supprimer" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Supprimer/ }).click();
  await expect(page.getByText("Conversation supprimée")).toBeVisible();
  expect(await sql("SELECT 1 FROM chat_sessions")).toHaveLength(0);
});

test("les autres pages s'ouvrent sans erreur", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signedIn(page);
  for (const path of ["/workouts", "/calendar", "/health", "/integrations", "/profile", "/objectives"]) {
    await page.goto(path);
    await expect(page.locator("h1, h2").first()).toBeVisible();
  }
  await page.goto("/profile");
  await page.getByLabel("Information").fill("J'ai un tapis de course");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(page.getByText("J'ai un tapis de course")).toBeVisible();
  expect(errors).toEqual([]);
});
