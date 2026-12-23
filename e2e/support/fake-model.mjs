/** Faux modèle : réponses fixées par mots-clés, au format OpenAI en streaming. */
const plus = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

function reply(body) {
  const { messages } = body;
  if (!body.stream) return { text: '{"alerts":[]}' };
  const question = messages.filter((m) => m.role === "user").pop().content.toLowerCase();
  const after = messages.slice(messages.map((m) => m.role).lastIndexOf("user") + 1);
  const results = after.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
  const dossier = JSON.parse(messages[0].content.split("# DOSSIER\n")[1].split("\n\n# ")[0]);

  if (question.includes("panne")) return { status: 500 };
  if (/plan|programme/.test(question)) {
    if (!results.length) return { call: ["get_plan_frame", { weeks: 3 }] };
    const frame = results[0];
    if (results.length === 1) {
      const weeks = frame.weeks.map((w) => ({
        focus: "Endurance",
        sessions: [0, 2, 4].map((d) => ({
          date: plus(w.start, d), sport: "running", title: d === 2 ? "Tempo" : "Footing",
          description: "Échauffement puis allure facile", intensity: d === 2 ? "tempo" : "endurance",
          duration_minutes: Math.min(60, Math.floor(w.max_tss / 4)),
        })),
      }));
      return { call: ["propose_plan", { summary: "Trois semaines progressives", start_date: frame.start_date, weeks }] };
    }
    return { text: results[1].accepte ? "Voici ton plan de 3 semaines." : `Refus : ${results[1].erreurs}` };
  }
  if (/à plat|adaptation/.test(question)) {
    if (!results.length) {
      const target = dossier.planning.aujourdhui.find((a) => a.statut === "planned");
      return {
        call: ["propose_adaptation", {
          summary: "On allège aujourd'hui",
          changes: [{ activity_id: target.id, action: "update", reason: "Récupération basse", title: "Endurance facile", intensity: "endurance", duration_minutes: 45 }],
        }],
      };
    }
    return { text: results[0].accepte ? "Je te propose d'alléger la séance du jour." : `Refus : ${results[0].erreurs}` };
  }
  return { text: `Ton TSB est à ${dossier.charge?.tsb} et ta récupération à ${dossier.recuperation.score?.value} %. Verdict : ${dossier.verdict_du_jour.verdict}.` };
}

export async function fakeCompletion(body, res) {
  const r = reply(body);
  if (r.status) {
    res.writeHead(r.status, { "Content-Type": "application/json" });
    return res.end('{"error":{"message":"panne simulée"}}');
  }
  if (!body.stream) {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: r.text }, finish_reason: "stop" }] }));
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const push = (delta, finish_reason = null) =>
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  if (r.call) {
    push({ tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: r.call[0], arguments: JSON.stringify(r.call[1]) } }] });
    push({}, "tool_calls");
  } else {
    for (const word of r.text.split(/(?<= )/)) {
      push({ content: word });
      await new Promise((ok) => setTimeout(ok, 15));
    }
    push({}, "stop");
  }
  res.end("data: [DONE]\n\n");
}
