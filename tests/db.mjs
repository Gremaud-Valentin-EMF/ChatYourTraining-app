/**
 * Exécute les migrations et vérifie fonctions SQL et RLS dans un Postgres
 * embarqué (PGlite). Aucune connexion à la vraie base. `npm run test:db`
 */
import { openDatabase } from "../e2e/support/database.mjs";

const db = await openDatabase({ replayLast: true });
let failed = 0;
const ok = (n, c) => {
  if (!c) failed++;
  console.log(c ? "OK   " : "ÉCHEC", n);
};
const q = async (s, p) => (await db.query(s, p)).rows;
const A = "11111111-1111-1111-1111-111111111111", B = "22222222-2222-2222-2222-222222222222";
await q("insert into auth.users(id,email) values ($1,'a@test.local'),($2,'b@test.local')", [A, B]);
await db.exec(`insert into public.users(id,email) values ('${A}','a@test.local'),('${B}','b@test.local') on conflict do nothing`);
const as = async (uid, role = "authenticated") => { await db.exec(`reset role; select set_config('request.uid','${uid}',false); set role ${role}`); };
const fails = async (n, s, p, re) => { try { await q(s, p); ok(n, false); } catch (e) { ok(n + " (" + e.message.slice(0, 60) + ")", re.test(e.message)); } };
await as(A);
const [run] = await q("select id from sports where name='running'");
const [ses] = await q("insert into chat_sessions(user_id,title) values ($1,'t') returning id", [A]);
const msg = async (att) => (await q("insert into chat_messages(session_id,role,content,attachment) values ($1,'assistant','x',$2) returning id", [ses.id, att]))[0].id;
const T = "2026-06-17", D = "2026-06-18", PLAN = "33333333-3333-3333-3333-333333333333";
await q("insert into activities(user_id,sport_id,title,scheduled_date,status,source) values ($1,$2,'Manuelle',$3,'planned','manual')", [A, run.id, D]);
await q("insert into activities(user_id,sport_id,title,scheduled_date,status,source,plan_id) values ($1,$2,'Ancien plan',$3,'planned','manual',$4)", [A, run.id, D, PLAN]);
const s = [{ sport_id: run.id, title: "Seuil", description: "d", date: D, duration_minutes: 50, intensity: "threshold", tss: 63 }];
const m1 = await msg({ type: "plan", status: "pending", plan: {} });
ok("plan accepté", (await q("select accept_training_plan($1,gen_random_uuid(),$2,$3) n", [m1, T, JSON.stringify(s)]))[0].n === 1);
const titles = (await q("select title from activities order by title")).map(r => r.title);
ok("séance manuelle conservée, ancien plan remplacé: " + titles, titles.join() === "Manuelle,Seuil");
const [seuil] = await q("select id, tss, raw_data from activities where title='Seuil'");
ok("TSS prévu stocké à part", seuil.tss === null && seuil.raw_data._manual.planned_tss === 63);
await fails("double acceptation refusée", "select accept_training_plan($1,gen_random_uuid(),$2,$3)", [m1, T, JSON.stringify(s)], /not_pending/);
const m2 = await msg({ type: "plan", status: "pending", plan: {} });
await fails("plan passé refusé", "select accept_training_plan($1,gen_random_uuid(),$2,$3)", [m2, "2026-07-01", JSON.stringify(s)], /past_session/);
ok("échec = retour arrière complet", (await q("select attachment->>'status' s from chat_messages where id=$1", [m2]))[0].s === "pending" && (await q("select 1 from activities")).length === 2);
const ch = (id, o = {}) => ({ activity_id: id, action: "update", sport_id: run.id, title: "EF", description: "", date: D, duration_minutes: 45, intensity: "endurance", tss: 38, ...o });
const m3 = await msg({ type: "adaptation", status: "pending" });
ok("adaptation appliquée", (await q("select apply_plan_adaptation($1,$2,$3) n", [m3, T, JSON.stringify([ch(seuil.id)])]))[0].n === 1);
const m4 = await msg({ type: "adaptation", status: "pending" });
await fails("adaptation partielle annulée", "select apply_plan_adaptation($1,$2,$3)", [m4, T, JSON.stringify([ch(seuil.id, { title: "NON" }), ch(PLAN)])], /not_modifiable/);
ok("rien d'écrit après échec", (await q("select title from activities where id=$1", [seuil.id]))[0].title === "EF");
await q("insert into coach_memories(user_id,category,content) values ($1,'injury','genou')", [A]);
const m5 = await msg({ type: "plan", status: "pending", plan: {} });
await as(B);
for (const t of ["activities", "chat_messages", "chat_sessions", "coach_memories"]) ok("B ne voit rien de A: " + t, (await q("select 1 from " + t)).length === 0);
ok("vue dashboard: B ne voit que B", (await q("select * from user_dashboard_summary")).length <= 1);
await fails("B n'accepte pas le plan de A", "select accept_training_plan($1,gen_random_uuid(),$2,$3)", [m5, T, JSON.stringify(s)], /not_pending/);
await fails("B n'écrit pas la mémoire de A", "insert into coach_memories(user_id,category,content) values ($1,'other','x')", [A], /row-level/);
for (const t of ["login_attempts", "weather_cache"]) await fails("accès refusé: " + t, "select * from " + t, [], /permission denied/);
await fails("fonction login réservée", "select register_failed_login('h')", [], /permission denied/);
await as("", "service_role"); 
let l; const locks = []; for (let i = 0; i < 6; i++) { [l] = await q("select register_failed_login('h') u"); locks.push(!!l.u); }
ok("blocage au 5e échec: " + locks, locks.join() === "false,false,false,false,true,true");

process.exit(failed ? 1 : 0);
