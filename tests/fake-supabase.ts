/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "crypto";

/** Mini base en mémoire : juste ce que l'application utilise de PostgREST. */
export function fakeSupabase(tables: Record<string, any[]>) {
  const log: { table: string; op: string; payload?: any }[] = [];
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    const filters: ((r: any) => boolean)[] = [];
    let op = "select";
    let payload: any;
    let conflict: string[] = [];
    let max = Infinity;
    let skip = 0;
    let sort: { key: string; asc: boolean }[] = [];
    let mode: "many" | "single" | "maybe" = "many";
    const run = () => {
      const match = (r: any) => filters.every((f) => f(r));
      let out: any[] = [];
      if (op === "insert" || op === "upsert") {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          const hit =
            op === "upsert" ? rows.find((r) => conflict.every((c) => r[c] === item[c])) : null;
          if (hit) out.push(Object.assign(hit, item));
          else {
            const row = { id: randomUUID(), created_at: new Date().toISOString(), ...item };
            rows.push(row);
            out.push(row);
          }
        }
        log.push({ table, op, payload });
      } else if (op === "update") {
        out = rows.filter(match);
        out.forEach((r) => Object.assign(r, payload));
        log.push({ table, op, payload });
      } else if (op === "delete") {
        out = rows.filter(match);
        out.forEach((r) => rows.splice(rows.indexOf(r), 1));
        log.push({ table, op });
      } else {
        out = rows.filter(match);
        for (const { key, asc } of [...sort].reverse())
          out = [...out].sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0) * (asc ? 1 : -1));
        out = out.slice(skip, skip + max);
      }
      if (mode === "many") return { data: out, error: null };
      if (out.length === 0)
        return { data: null, error: mode === "single" ? { code: "PGRST116" } : null };
      return { data: out[0], error: null };
    };
    const get = (r: any, k: string) => k.split(".").reduce((o, p) => o?.[p], r);
    const q: any = {
      select: () => q,
      insert: (p: any) => ((op = "insert"), (payload = p), q),
      upsert: (p: any, o?: any) => (
        (op = "upsert"), (payload = p), (conflict = (o?.onConflict ?? "id").split(",")), q
      ),
      update: (p: any) => ((op = "update"), (payload = p), q),
      delete: () => ((op = "delete"), q),
      eq: (k: string, v: any) => (filters.push((r) => get(r, k) === v), q),
      neq: (k: string, v: any) => (filters.push((r) => get(r, k) !== v), q),
      in: (k: string, v: any[]) => (filters.push((r) => v.includes(get(r, k))), q),
      is: (k: string, v: any) => (filters.push((r) => (get(r, k) ?? null) === v), q),
      not: (k: string, _o: string, v: any) => (filters.push((r) => (get(r, k) ?? null) !== v), q),
      gte: (k: string, v: any) => (filters.push((r) => get(r, k) >= v), q),
      gt: (k: string, v: any) => (filters.push((r) => get(r, k) > v), q),
      lte: (k: string, v: any) => (filters.push((r) => get(r, k) <= v), q),
      lt: (k: string, v: any) => (filters.push((r) => get(r, k) < v), q),
      ilike: (k: string, v: string) => (
        filters.push((r) => String(get(r, k)).toLowerCase().includes(v.replace(/%/g, "").toLowerCase())), q
      ),
      order: (key: string, o?: any) => (sort.push({ key, asc: o?.ascending !== false }), q),
      range: (a: number, b: number) => ((skip = a), (max = b - a + 1), q),
      limit: (n: number) => ((max = n), q),
      single: () => ((mode = "single"), q),
      maybeSingle: () => ((mode = "maybe"), q),
      then: (ok: any, ko: any) => Promise.resolve().then(run).then(ok, ko),
    };
    return q;
  };
  return { client: { from } as any, tables, log };
}
