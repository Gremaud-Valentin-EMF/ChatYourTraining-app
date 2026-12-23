import { defineConfig } from "vitest/config";
import path from "path";

/** Évaluation du coach avec le vrai modèle : `npm run coach:eval` (consomme des tokens). */
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["evals/**/*.eval.ts"],
    environment: "node",
    testTimeout: 180_000,
    maxConcurrency: 3,
  },
});
