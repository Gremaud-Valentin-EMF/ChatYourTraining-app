/**
 * Supabase minimal pour les tests : authentification factice, sous-ensemble de
 * PostgREST sur le schéma réel (RLS active) et faux modèle d'IA.
 * Ne sert qu'aux tests, jamais à héberger des données.
 */
import http from "http";
import { fakeCompletion } from "./fake-model.mjs";
import { openDatabase } from "./database.mjs";
import { OTHER, seed, USER } from "./seed.mjs";

const PORT = Number(process.env.LOCAL_SUPABASE_PORT || 54399);
const db = await openDatabase();
await seed(db);
const users = [USER, OTHER];

const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
const ident = (v) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(v)) throw new Error(`Identifiant refusé : ${v}`);
  return `"${v}"`;
};
const split = (text) => {
  const out = [];
  let depth = 0;
  let current = "";
  for (const c of text) {
    if (c === "(") depth++;
    if (c === ")") depth--;
    if (c === "," && depth === 0) out.push(current), (current = "");
    else current += c;
  }
  if (current) out.push(current);
  return out.map((s) => s.trim());
};
const SPORT = "(SELECT s FROM sports s WHERE s.id = t.sport_id)";

/** `*, alias:col->path, sports!inner(name)` → objet JSON */
function projection(select) {
  const parts = split(select || "*").map((item) => {
    if (item === "*") return "to_jsonb(t.*)";
    const embed = item.match(/^sports(!inner)?\((.*)\)$/s);
    if (embed) {
      const cols = split(embed[2]);
      const body = cols.includes("*")
        ? "to_jsonb(s.*)"
        : `jsonb_build_object(${cols.map((c) => `${quote(c)}, s.${ident(c)}`).join(", ")})`;
      return `jsonb_build_object('sports', (SELECT ${body} FROM sports s WHERE s.id = t.sport_id))`;
    }
    const [, alias, col] = item.match(/^(?:([a-z_]+):)?(.*)$/i);
    const [base, ...path] = col.split(/->>?/);
    return `jsonb_build_object(${quote(alias || base)}, t.${ident(base)}${path.map((p) => `->${quote(p)}`).join("")})`;
  });
  return parts.join(" || ");
}

const OPS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "LIKE", ilike: "ILIKE" };
function condition(column, expression) {
  let [, not, op, value] = expression.match(/^(not\.)?([a-z]+)\.(.*)$/s);
  const col = column.startsWith("sports.")
    ? `(${SPORT}).${ident(column.slice(7))}`
    : `t.${ident(column)}`;
  let sql;
  if (op === "is") sql = `${col} IS ${/^(null|true|false)$/.test(value) ? value : "NULL"}`;
  else if (op === "in")
    sql = `${col} IN (${split(value.slice(1, -1)).map((v) => quote(v.replace(/^"|"$/g, ""))).join(",") || "NULL"})`;
  else if (OPS[op]) sql = `${col} ${OPS[op]} ${quote(value.replace(/^"|"$/g, "").replace(op.endsWith("like") ? /\*/g : /$^/, "%"))}`;
  else throw new Error(`Opérateur non géré : ${op}`);
  return not ? `NOT (${sql})` : sql;
}
const RESERVED = ["select", "order", "limit", "offset", "on_conflict", "columns", "or"];
function where(params) {
  const list = [];
  for (const [k, v] of params) {
    if (k === "or")
      list.push(`(${split(v.slice(1, -1)).map((c) => condition(c.slice(0, c.indexOf(".")), c.slice(c.indexOf(".") + 1))).join(" OR ")})`);
    else if (!RESERVED.includes(k)) list.push(condition(k, v));
  }
  return list.length ? `WHERE ${list.join(" AND ")}` : "";
}
const order = (params) => {
  const o = params.get("order");
  if (!o) return "";
  return `ORDER BY ${o.split(",").map((p) => {
    const [c, dir, nulls] = p.split(".");
    return `t.${ident(c)} ${dir === "desc" ? "DESC" : "ASC"} ${nulls === "nullslast" ? "NULLS LAST" : nulls === "nullsfirst" ? "NULLS FIRST" : ""}`;
  }).join(", ")}`;
};

async function rest(method, table, params, body, headers) {
  const t = ident(table);
  const prefer = headers.prefer || "";
  const page = `${params.get("limit") ? `LIMIT ${Number(params.get("limit"))}` : ""} ${params.get("offset") ? `OFFSET ${Number(params.get("offset"))}` : ""}`;
  return asUser(headers, async (tx) => {
    if (method === "GET" || method === "HEAD") {
      const { rows } = await tx.query(`SELECT ${projection(params.get("select"))} AS r FROM ${t} t ${where(params)} ${order(params)} ${page}`);
      const count = prefer.includes("count=exact")
        ? (await tx.query(`SELECT count(*)::int n FROM ${t} t ${where(params)}`)).rows[0].n
        : null;
      return { rows: rows.map((r) => r.r), count };
    }
    let sql;
    const args = [];
    if (method === "POST") {
      const items = Array.isArray(body) ? body : [body];
      const cols = [...new Set(items.flatMap((i) => Object.keys(i)))].map(ident).join(", ");
      const keys = params.get("on_conflict")?.split(",").map(ident).join(", ") || '"id"';
      const updates = [...new Set(items.flatMap((i) => Object.keys(i)))].map((c) => `${ident(c)} = EXCLUDED.${ident(c)}`).join(", ");
      const conflict = prefer.includes("merge-duplicates") ? `ON CONFLICT (${keys}) DO UPDATE SET ${updates}` : "";
      sql = `INSERT INTO ${t} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb) ${conflict}`;
      args.push(JSON.stringify(items));
    } else if (method === "PATCH") {
      sql = `UPDATE ${t} t SET ${Object.keys(body).map((c) => `${ident(c)} = p.${ident(c)}`).join(", ")} FROM jsonb_populate_record(NULL::${t}, $1::jsonb) p ${where(params)}`;
      args.push(JSON.stringify(body));
    } else sql = `DELETE FROM ${t} t ${where(params)}`;
    if (!prefer.includes("return=representation")) {
      await tx.query(sql, args);
      return { rows: null };
    }
    const { rows } = await tx.query(
      `WITH m AS (${sql} RETURNING ${method === "POST" ? "*" : "t.*"}) SELECT ${projection(params.get("select"))} AS r FROM m t`,
      args
    );
    return { rows: rows.map((r) => r.r) };
  });
}

const subject = (headers) => {
  try {
    return JSON.parse(Buffer.from(headers.authorization.split(".")[1], "base64url")).sub ?? null;
  } catch {
    return null;
  }
};
const asUser = (headers, run) =>
  db.transaction(async (tx) => {
    const uid = subject(headers);
    const service = headers.authorization === "Bearer service-key";
    await tx.query("SELECT set_config('request.uid', $1, true)", [uid ?? ""]);
    await tx.exec(`SET LOCAL ROLE ${service ? "service_role" : uid ? "authenticated" : "anon"}`);
    return run(tx);
  });

const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const publicUser = (u) => ({ id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
const session = (u) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: u.id, exp, role: "authenticated" })}.${Buffer.from("test").toString("base64url")}`,
    token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: u.id, user: publicUser(u),
  };
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const cors = {
    "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "*",
  };
  // « * » ne couvre pas Authorization dans une pré-requête.
  if (req.headers["access-control-request-headers"])
    cors["Access-Control-Allow-Headers"] = req.headers["access-control-request-headers"];
  if (req.headers["access-control-request-method"])
    cors["Access-Control-Allow-Methods"] = "GET,HEAD,POST,PATCH,PUT,DELETE";
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "application/json", ...cors, ...headers });
    res.end(body === undefined || req.method === "HEAD" ? undefined : JSON.stringify(body));
  };
  if (req.method === "OPTIONS") return send(200);
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : null;
  try {
    if (url.pathname === "/health") return send(200, { ok: true });
    if (url.pathname === "/test/reset") return await seed(db), send(200, {});
    if (url.pathname === "/test/sql") {
      await db.exec("RESET ROLE");
      return send(200, (await db.query(body.sql, body.params ?? [])).rows);
    }
    if (url.pathname === "/v1/chat/completions") return await fakeCompletion(body, res);
    if (url.pathname === "/auth/v1/token") {
      const u = users.find((x) =>
        url.searchParams.get("grant_type") === "password"
          ? x.email === body.email && x.password === body.password
          : x.id === body.refresh_token
      );
      return u
        ? send(200, session(u))
        : send(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
    }
    if (url.pathname === "/auth/v1/user") {
      const u = users.find((x) => x.id === subject(req.headers));
      return u ? send(200, publicUser(u)) : send(401, { msg: "invalid token" });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(200, {});
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const name = ident(url.pathname.split("/").pop());
      const keys = Object.keys(body ?? {});
      const values = keys.map((k) => (body[k] && typeof body[k] === "object" ? JSON.stringify(body[k]) : body[k]));
      const { rows } = await asUser(req.headers, (tx) =>
        tx.query(`SELECT ${name}(${keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ")}) AS r`, values)
      );
      return send(200, rows[0].r);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const { rows, count } = await rest(req.method, url.pathname.split("/").pop(), url.searchParams, body, req.headers);
      if (rows === null) return send(204);
      if (req.headers.accept?.includes("vnd.pgrst.object")) {
        return rows.length === 1
          ? send(200, rows[0])
          : send(406, { code: "PGRST116", message: `${rows.length} rows`, details: null, hint: null });
      }
      return send(200, rows, count != null ? { "Content-Range": `0-${Math.max(0, rows.length - 1)}/${count}` } : {});
    }
    send(404, { message: "inconnu" });
  } catch (e) {
    console.error(req.method, url.pathname, url.search, e.message);
    send(e.code === "42501" ? 403 : 400, { code: e.code ?? "TEST", message: e.message, details: null, hint: null });
  }
}).listen(PORT, () => console.log(`Supabase de test sur ${PORT}`));
