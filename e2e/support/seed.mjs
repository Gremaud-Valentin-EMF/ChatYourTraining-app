/** Athlète fictif. Aucune donnée réelle. */
export const USER = { id: "11111111-1111-4111-8111-111111111111", email: "athlete@test.local", password: "Motdepasse-123" };
export const OTHER = { id: "22222222-2222-4222-8222-222222222222", email: "autre@test.local", password: "Motdepasse-123" };

const pad = (n) => String(n).padStart(2, "0");
export const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export async function seed(db) {
  await db.exec("RESET ROLE; TRUNCATE auth.users, public.users, public.login_attempts CASCADE;");
  for (const u of [USER, OTHER]) {
    await db.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [u.id, u.email]);
    await db.query(
      `INSERT INTO public.users (id, email, full_name, onboarding_completed) VALUES ($1, $2, 'Alex Test', true)
       ON CONFLICT (id) DO UPDATE SET full_name = 'Alex Test', onboarding_completed = true`,
      [u.id, u.email]
    );
  }
  const id = USER.id;
  const { rows } = await db.query("SELECT id FROM sports WHERE name = 'running'");
  const run = rows[0].id;
  await db.query(
    "INSERT INTO physiological_data (user_id, hr_max, hr_rest, lthr, weight_kg) VALUES ($1, 190, 50, 170, 70)",
    [id]
  );
  await db.query(
    "INSERT INTO user_sports (user_id, sport_id, level, vma_kmh, target_hours_per_week) VALUES ($1, $2, 'intermediate', 16, 5)",
    [id, run]
  );
  for (let i = 1; i <= 42; i++) {
    if (i % 7 >= 4) continue;
    await db.query(
      `INSERT INTO activities (user_id, sport_id, title, scheduled_date, completed_date, status, actual_duration_minutes, actual_distance_km, avg_hr, tss, tss_type, intensity, source)
       VALUES ($1, $2, 'Footing', $3, $4, 'completed', 60, 10, 140, 50, 'rtss', 'endurance', 'manual')`,
      [id, run, day(-i), `${day(-i)}T08:00:00Z`]
    );
  }
  for (let i = 60; i >= 0; i--)
    await db.query(
      "INSERT INTO training_load (user_id, date, daily_tss, ctl, atl, tsb) VALUES ($1, $2, 50, 28, 50, $3)",
      [id, day(-i), i === 0 ? -25 : -5]
    );
  for (let i = 28; i >= 0; i--)
    await db.query(
      `INSERT INTO daily_metrics (user_id, date, source, recovery_score, recovery_source, hrv_ms, resting_hr, sleep_duration_minutes, avg_stress)
       VALUES ($1, $2, 'garmin', $3, 'body_battery_wake', $4, $5, 440, 30)`,
      [id, day(-i), i === 0 ? 28 : 70, i === 0 ? 48 : 60 + (i % 3), i === 0 ? 56 : 50]
    );
  await db.query(
    `INSERT INTO activities (user_id, sport_id, title, scheduled_date, status, planned_duration_minutes, intensity, source, raw_data)
     VALUES ($1, $2, 'Seuil 3x10', $3, 'planned', 60, 'threshold', 'manual', '{"_manual":{"planned_tss":75}}')`,
    [id, run, day(0)]
  );
}
