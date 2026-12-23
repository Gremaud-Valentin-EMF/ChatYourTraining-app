import { defineConfig, devices } from "@playwright/test";

/**
 * Tests de bout en bout sur une base locale jetable (e2e/support) : ils
 * n'utilisent ni .env.local, ni la vraie base, ni le vrai modèle d'IA.
 * À lancer sans autre `next dev` en cours (dossier .next partagé).
 */
const APP = "http://localhost:3100";
const BACKEND = "http://localhost:54399";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [["html", { outputFolder: "rapports_tests", open: "never" }], ["list"]],
  use: {
    baseURL: APP,
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    { command: "node e2e/support/local-supabase.mjs", url: `${BACKEND}/health`, reuseExistingServer: false },
    {
      command: "npx next dev -p 3100",
      url: `${APP}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Prioritaires sur .env.local : la vraie base ne peut pas être atteinte.
      env: {
        NEXT_PUBLIC_SUPABASE_URL: BACKEND,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
        SUPABASE_SERVICE_ROLE_KEY: "service-key",
        TOKENS_ENCRYPTION_KEY: "0".repeat(64),
        AI_PROVIDER: "openai",
        OPENAI_API_KEY: "test",
        OPENAI_BASE_URL: `${BACKEND}/v1`,
        OPENWEATHERMAP_API_KEY: "",
        GOOGLE_GEMINI_API_KEY: "",
      },
    },
  ],
});
