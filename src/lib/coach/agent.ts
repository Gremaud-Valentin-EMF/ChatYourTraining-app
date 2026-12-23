/** Boucle de conversation : le modèle demande des outils, le code les exécute. */
import type OpenAI from "openai";
import { llmOptions, type LLM } from "./llm";
import { TOOL_DEFINITIONS, toolStatus, type Toolkit } from "./tools";

type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;
interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /** Gemini y place la signature de réflexion, à renvoyer telle quelle. */
  extra_content?: unknown;
}

export const MAX_TOOL_ROUNDS = 5;
const TRUNCATED = "\n\n_Réponse interrompue car trop longue. Demande-moi la suite._";
const PROPOSAL_FAILED =
  "\n\nJe n'ai pas réussi à construire une proposition qui respecte toutes tes contraintes. Rien n'a été ajouté à ton calendrier. Précise ta demande (durée, jours, sport) et je réessaie.";
export const EMPTY_REPLY =
  "Désolé, je n'ai pas pu générer de réponse pour le moment. Réessaie dans une minute.";

/** Assemble les fragments d'appels d'outils reçus en streaming. */
export function mergeToolCall(
  calls: ToolCall[],
  delta: {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
    extra_content?: unknown;
  }
) {
  const position = delta.index ?? calls.length - 1;
  let call: ToolCall | undefined = calls[position];
  // Certains fournisseurs réutilisent le même index pour deux appels distincts.
  if (call && delta.id && call.id && delta.id !== call.id) {
    call = calls.find((c) => c.id === delta.id);
  } else if (call && !delta.id && delta.function?.name && call.function.name) {
    call = undefined;
  }
  if (!call) {
    call = { id: delta.id ?? "", type: "function", function: { name: "", arguments: "" } };
    calls.push(call);
  }
  if (delta.id) call.id = delta.id;
  if (delta.function?.name) call.function.name = delta.function.name;
  if (delta.function?.arguments) call.function.arguments += delta.function.arguments;
  if (delta.extra_content) call.extra_content = delta.extra_content;
}

export async function runCoach(options: {
  llm: LLM;
  messages: Message[];
  toolkit: Toolkit;
  useTools?: boolean;
  onText: (text: string) => void;
  onStatus?: (status: string) => void;
  signal?: AbortSignal;
}): Promise<{ text: string; tools: string[]; tokens: { input: number; output: number } }> {
  const { llm, toolkit, signal } = options;
  const messages = [...options.messages];
  const used: string[] = [];
  const tokens = { input: 0, output: 0 };
  let text = "";
  const emit = (chunk: string) => {
    text += chunk;
    options.onText(chunk);
  };

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const canUseTools = options.useTools !== false;
    const stream = await llm.client.chat.completions.create(
      {
        model: llm.model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        ...llmOptions(llm),
        ...(canUseTools
          ? {
              tools: TOOL_DEFINITIONS,
              // Dernier tour : le modèle doit conclure avec ce qu'il a.
              tool_choice: round === MAX_TOOL_ROUNDS ? ("none" as const) : ("auto" as const),
            }
          : {}),
      },
      { signal }
    );

    const calls: ToolCall[] = [];
    let roundText = "";
    let finish: string | null = null;
    for await (const chunk of stream) {
      if (chunk.usage) {
        tokens.input += chunk.usage.prompt_tokens ?? 0;
        tokens.output += chunk.usage.completion_tokens ?? 0;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.delta?.content) {
        // Sépare le texte d'annonce de la réponse qui suit les outils.
        if (!roundText && text && !/\s$/.test(text)) emit("\n\n");
        roundText += choice.delta.content;
        emit(choice.delta.content);
      }
      for (const delta of choice.delta?.tool_calls ?? []) mergeToolCall(calls, delta);
      if (choice.finish_reason) finish = choice.finish_reason;
    }

    if (calls.length === 0 || round === MAX_TOOL_ROUNDS) {
      if (finish === "length" && text.trim()) emit(TRUNCATED);
      break;
    }
    calls.forEach((c, i) => {
      if (!c.id) c.id = `call_${round}_${i}`;
    });
    messages.push({
      role: "assistant",
      content: roundText || null,
      tool_calls: calls as OpenAI.Chat.Completions.ChatCompletionMessageToolCall[],
    });
    for (const call of calls) {
      options.onStatus?.(toolStatus(call.function.name));
      used.push(call.function.name);
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: await toolkit.execute(call.function.name, call.function.arguments),
      });
    }
  }

  if (toolkit.proposalFailed) emit(PROPOSAL_FAILED);
  else if (!text.trim())
    emit(
      toolkit.proposal
        ? "Voici ma proposition. Dis-moi si elle te convient ou ce que tu veux changer."
        : EMPTY_REPLY
    );
  return { text, tools: used, tokens };
}
