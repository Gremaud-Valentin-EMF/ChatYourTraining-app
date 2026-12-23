"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";
import {
  Card,
  Button,
  Input,
  Spinner,
  DeleteConfirmationModal,
  Toast,
  type ToastData,
} from "@/components/ui";
import {
  Send,
  Plus,
  MessageSquare,
  Activity,
  Zap,
  Calendar,
  ChevronRight,
  Bot,
  User,
  MoreHorizontal,
  Pencil,
  Trash2,
  Archive,
  ArchiveRestore,
  Search,
  ArrowLeft,
  X,
} from "lucide-react";
import { ProposalCard } from "@/components/chat/proposal-card";
import { readAttachment } from "@/lib/coach/proposals";
import type { CoachAlert } from "@/lib/coach/dossier";
import type { Json } from "@/types/database";
import { cn } from "@/lib/utils";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  attachment?: Json | null;
}

interface ChatSession {
  id: string;
  title: string;
  updated_at: string;
  is_archived?: boolean;
}

const quickActions = [
  {
    icon: Activity,
    label: "Analyser ma forme",
    prompt:
      "Peux-tu analyser ma forme actuelle et me dire si je suis prêt pour une séance intense ?",
  },
  {
    icon: Zap,
    label: "Séance du jour",
    prompt:
      "Que penses-tu de ma séance prévue aujourd'hui par rapport à ma récupération ?",
  },
  {
    icon: Calendar,
    label: "Adapter le planning",
    prompt:
      "Je me sens fatigué, peux-tu me proposer une adaptation de mon planning pour les prochains jours ?",
  },
];

const timezone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "Europe/Paris";
  }
};

const ALERT_STYLE: Record<CoachAlert["level"], string> = {
  info: "border-accent/30 bg-accent/10",
  warning: "border-warning/30 bg-warning/10",
  danger: "border-error/30 bg-error/10",
};

export default function ChatPage() {
  return (
    <Suspense fallback={<Spinner size="lg" />}>
      <Chat />
    </Suspense>
  );
}

function Chat() {
  const router = useRouter();
  const adaptId = useSearchParams().get("adapt");
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [currentSession, setCurrentSession] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [alerts, setAlerts] = useState<CoachAlert[]>([]);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [busyProposal, setBusyProposal] = useState<string | null>(null);
  const [proposalErrors, setProposalErrors] = useState<Record<string, string>>({});
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [contextMenu, setContextMenu] = useState<string | null>(null);
  const [renamingSession, setRenamingSession] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);
  // US-23 : message à renvoyer si le coach est indisponible.
  const [failedMessage, setFailedMessage] = useState<string | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(min-width: 1024px)");
    const applyMatches = (matches: boolean) => {
      setIsDesktop(matches);
      setSidebarOpen(matches);
    };

    applyMatches(media.matches);
    const listener = (event: MediaQueryListEvent) =>
      applyMatches(event.matches);
    media.addEventListener("change", listener);
    return () => media.removeEventListener("change", listener);
  }, []);

  // Close context menu when clicking outside
  useEffect(() => {
    if (!contextMenu) return;

    const handleClickOutside = () => {
      setContextMenu(null);
    };

    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [contextMenu]);

  const loadSessions = async (): Promise<ChatSession[]> => {
    try {
      const url = showArchived ? "/api/chat?showArchived=true" : "/api/chat";
      const response = await fetch(url);
      const data = await response.json();
      if (!response.ok || !data.sessions) throw new Error();
      setSessions(data.sessions);
      return data.sessions;
    } catch {
      setToast({ message: "Impossible de charger tes conversations", type: "error" });
      return [];
    }
  };

  const loadMessages = async (sessionId: string) => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/chat?sessionId=${sessionId}`);
      const data = await response.json();
      if (!response.ok || !data.messages) throw new Error();
      setMessages(data.messages);
      setCurrentSession(sessionId);
      setFailedMessage(null);
      setProposalErrors({});
    } catch {
      setToast({ message: "Impossible d'ouvrir cette conversation", type: "error" });
    } finally {
      setIsLoading(false);
    }
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  const setProposalStatus = (messageId: string, next: string) =>
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.attachment && typeof m.attachment === "object"
          ? { ...m, attachment: { ...(m.attachment as object), status: next } as Json }
          : m
      )
    );

  const handleSend = async (message?: string) => {
    const text = (message ?? inputValue).trim();
    if (!text || isStreaming) return;
    const retry = failedMessage === text;
    const replyId = `temp-assistant-${Date.now()}`;
    const now = new Date().toISOString();

    setInputValue("");
    setIsStreaming(true);
    setStatus("Le coach réfléchit…");
    setFailedMessage(null);
    setMessages((prev) => [
      ...prev,
      // En cas de nouvel essai, la question est déjà affichée.
      ...(retry ? [] : [{ id: `temp-${Date.now()}`, role: "user" as const, content: text, created_at: now }]),
      { id: replyId, role: "assistant" as const, content: "", created_at: now },
    ]);

    let saved = false;
    let failed = false;
    const handleEvent = (data: Record<string, unknown>) => {
      if (typeof data.session === "string") setCurrentSession(data.session);
      if (typeof data.status === "string") setStatus(data.status);
      if (typeof data.content === "string") {
        const chunk = data.content;
        setMessages((prev) =>
          prev.map((m) => (m.id === replyId ? { ...m, content: m.content + chunk } : m))
        );
      }
      if (data.message) {
        saved = true;
        const reply = data.message as Message;
        setMessages((prev) => prev.map((m) => (m.id === replyId ? reply : m)));
      }
      if (data.proposal) {
        const p = data.proposal as { id: string; status: string };
        setProposalStatus(p.id, p.status);
      }
      if (data.error) failed = true;
    };

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, sessionId: currentSession, timezone: timezone() }),
      });
      if (!response.ok || !response.body) throw new Error("Chat request failed");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        // Un événement peut arriver en plusieurs morceaux : on attend sa fin.
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const event of events) {
          if (event.startsWith("data: ")) handleEvent(JSON.parse(event.slice(6)));
        }
        if (done) break;
      }
      if (!saved) failed = true;
    } catch {
      failed = !saved;
    } finally {
      if (failed) {
        setMessages((prev) => prev.filter((m) => m.id !== replyId));
        setFailedMessage(text);
      }
      setIsStreaming(false);
      if (!showArchived) loadSessions();
      inputRef.current?.focus();
    }
  };

  const handleNewChat = () => {
    setCurrentSession(null);
    setMessages([]);
    setFailedMessage(null);
    setProposalErrors({});
  };

  const patchSession = async (body: Record<string, unknown>) => {
    const response = await fetch("/api/chat", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("Session update failed");
  };

  const handleRenameStart = (session: ChatSession) => {
    setRenamingSession(session.id);
    setRenameValue(session.title || "");
    setContextMenu(null);
  };

  const handleRenameSave = async () => {
    if (!renamingSession || !renameValue.trim()) return;
    try {
      await patchSession({ sessionId: renamingSession, title: renameValue.trim() });
      setSessions((prev) =>
        prev.map((s) =>
          s.id === renamingSession ? { ...s, title: renameValue.trim() } : s
        )
      );
    } catch {
      setToast({ message: "Le renommage a échoué", type: "error" });
    }
    setRenamingSession(null);
    setRenameValue("");
  };

  const handleDeleteSession = async () => {
    if (!deleteTarget) return;
    try {
      const response = await fetch(`/api/chat?sessionId=${deleteTarget.id}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error();
      if (currentSession === deleteTarget.id) handleNewChat();
      setSessions((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      setToast({ message: "Conversation supprimée", type: "success" });
    } catch {
      setToast({ message: "La suppression a échoué", type: "error" });
    }
    setDeleteTarget(null);
  };

  const handleArchiveSession = async (sessionId: string) => {
    try {
      await patchSession({ sessionId, is_archived: true });
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (currentSession === sessionId) handleNewChat();
    } catch {
      setToast({ message: "L'archivage a échoué", type: "error" });
    }
    setContextMenu(null);
  };

  const handleUnarchiveSession = async (sessionId: string) => {
    try {
      await patchSession({ sessionId, is_archived: false });
      // It leaves the trash view (which only lists archived sessions).
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch {
      setToast({ message: "La restauration a échoué", type: "error" });
    }
    setContextMenu(null);
  };

  useEffect(() => {
    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  // Ouverture : alertes du jour, accueil unique, puis dernière conversation.
  const openedRef = useRef(false);
  useEffect(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    const open = async () => {
      const opening = fetch("/api/chat/opening", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: timezone() }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);

      if (adaptId) {
        // Arrivée depuis « Demander une adaptation » : nouvelle conversation.
        router.replace("/chat");
        handleSend(
          "Propose-moi une adaptation de ma séance d'aujourd'hui selon mon état du jour."
        );
        setAlerts((await opening)?.alerts ?? []);
        return;
      }
      const list = await loadSessions();
      if (list[0]) await loadMessages(list[0].id);
      const data = await opening;
      setAlerts(data?.alerts ?? []);
      if (data?.welcomeSessionId) {
        await loadSessions();
        await loadMessages(data.welcomeSessionId);
      }
    };
    open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const days = Math.floor(diff / (24 * 60 * 60 * 1000));

    if (days === 0) return "Aujourd'hui";
    if (days === 1) return "Hier";
    if (days < 7) return `Il y a ${days} jours`;
    return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  };

  const renderMessage = (message: Message) => {
    const isUser = message.role === "user";
    if (!isUser && !message.content) return null; // réponse en cours d'écriture
    const attachment = readAttachment(message.attachment);

    return (
      <div key={message.id}>
      <div className={cn("flex gap-3 mb-4", isUser && "flex-row-reverse")}>
        <div
          className={cn(
            "h-8 w-8 rounded-full flex items-center justify-center flex-shrink-0",
            isUser ? "bg-accent" : "bg-secondary"
          )}
        >
          {isUser ? (
            <User className="h-4 w-4 text-dark" />
          ) : (
            <Bot className="h-4 w-4 text-white" />
          )}
        </div>

        <div
          className={cn(
            "max-w-[80%] rounded-2xl px-4 py-3",
            isUser
              ? "bg-accent text-dark rounded-br-sm"
              : "bg-dark-100 rounded-bl-sm"
          )}
        >
          <div
            className={cn(
              "max-w-none space-y-3 break-words text-sm leading-relaxed",
              "[&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5",
              "[&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_a]:underline",
              "[&_table]:block [&_table]:overflow-x-auto [&_td]:pr-3 [&_th]:pr-3 [&_th]:text-left",
            )}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              rehypePlugins={[rehypeSanitize]}
            >
              {message.content}
            </ReactMarkdown>
          </div>
          {attachment?.sources && attachment.sources.length > 0 && (
            <details className="mt-3 border-t border-dark-200 pt-2 text-xs text-muted">
              <summary className="cursor-pointer">Données utilisées</summary>
              <ul className="mt-2 list-disc space-y-1 pl-4">
                {attachment.sources.map((source) => (
                  <li key={source}>{source}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
      {attachment && attachment.type !== "sources" && (
        <ProposalCard
          proposal={attachment}
          busy={busyProposal === message.id}
          disabled={isStreaming}
          error={proposalErrors[message.id]}
          onAccept={() => handleProposal(message.id, "accept")}
          onRefuse={() => handleProposal(message.id, "refuse", attachment.type)}
          onAdapt={() => prefill(
            attachment.type === "plan"
              ? "Adapte ce plan avec ces contraintes : "
              : "Modifie cette adaptation : "
          )}
        />
      )}
      </div>
    );
  };

  const prefill = (text: string) => {
    setInputValue(text);
    inputRef.current?.focus();
  };

  const handleProposal = async (
    messageId: string,
    action: "accept" | "refuse",
    type?: "plan" | "adaptation"
  ) => {
    if (busyProposal) return;
    setBusyProposal(messageId);
    setProposalErrors((prev) => ({ ...prev, [messageId]: "" }));
    try {
      const response = await fetch("/api/coach/proposals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, action, timezone: timezone() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error);
      setProposalStatus(messageId, action === "accept" ? "accepted" : "refused");
      if (action === "accept") {
        setToast({ message: data.message, type: "success" });
        router.refresh(); // calendrier et tableau de bord relisent leurs données
      } else {
        prefill(
          type === "plan"
            ? "Ce plan ne me convient pas. Voici ce que je souhaite à la place : "
            : "Cette adaptation ne me convient pas. Je préfère : "
        );
      }
    } catch (error) {
      setProposalErrors((prev) => ({
        ...prev,
        [messageId]:
          (error instanceof Error && error.message) || "L'action a échoué. Réessaie.",
      }));
    } finally {
      setBusyProposal(null);
    }
  };

  const visibleSessions = sessions.filter((s) =>
    (s.title ?? "").toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="relative flex flex-col lg:flex-row h-[calc(100vh-8rem)] gap-4">
      {sidebarOpen && !isDesktop && (
        <div
          className="fixed inset-0 bg-black/60 z-40"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      {/* Sidebar */}
      <div className={cn("flex-shrink-0", isDesktop ? "w-64" : "w-0")}>
        <div
          className={cn(
            "fixed inset-y-0 left-0 z-50 w-64 border-r border-dark-200 flex flex-col bg-dark-50 transform transition-transform duration-200 lg:static lg:translate-x-0 lg:h-full",
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <div className="p-4 border-b border-dark-200 space-y-3">
            <Button
              variant="primary"
              className="w-full"
              onClick={handleNewChat}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Nouvelle conversation
            </Button>
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher"
              leftIcon={<Search className="h-4 w-4" />}
            />
          </div>

          <div className="flex-1 min-h-0 p-2 flex flex-col">
            {/* Scope header: conversations ↔ archives — stays fixed */}
            <div className="flex items-center justify-between px-2 py-1 mb-1 flex-shrink-0">
              {showArchived ? (
                <button
                  onClick={() => setShowArchived(false)}
                  className="flex items-center gap-1 text-xs text-muted hover:text-foreground transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Conversations
                </button>
              ) : (
                <span className="text-xs uppercase tracking-wide text-muted">
                  Conversations
                </span>
              )}
              {showArchived ? (
                <span className="flex items-center gap-1 text-xs uppercase tracking-wide text-muted">
                  <Archive className="h-3.5 w-3.5" />
                  Archives
                </span>
              ) : (
                <button
                  onClick={() => setShowArchived(true)}
                  aria-label="Archives"
                  title="Sessions archivées"
                  className="p-1 rounded-lg text-muted hover:text-foreground hover:bg-dark-100 transition-colors"
                >
                  <Archive className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Scrollable list; the spacer below makes it stop at the chat-input level */}
            <div className="flex-1 min-h-0 overflow-y-auto">
            {visibleSessions.length === 0 ? (
              <p className="text-sm text-muted text-center py-8">
                {searchQuery.trim()
                  ? "Aucun résultat"
                  : showArchived
                    ? "Aucune session archivée"
                    : "Aucune conversation"}
              </p>
            ) : (
              <div className="space-y-1">
                {visibleSessions.map((session) => (
                  <div
                    key={session.id}
                    className={cn(
                      "relative group flex items-start rounded-xl transition-colors",
                      currentSession === session.id
                        ? "bg-accent/20 text-accent"
                        : "hover:bg-dark-100 text-foreground"
                    )}
                  >
                    {renamingSession === session.id ? (
                      <div className="w-full px-2 py-1">
                        <input
                          autoFocus
                          name="session-title"
                          aria-label="Renommer la conversation"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleRenameSave();
                            if (e.key === "Escape") {
                              setRenamingSession(null);
                              setRenameValue("");
                            }
                          }}
                          onBlur={() => {
                            setRenamingSession(null);
                            setRenameValue("");
                          }}
                          className="w-full bg-dark-100 border border-dark-200 rounded-lg px-2 py-1 text-sm text-foreground focus:outline-none focus:border-accent"
                        />
                      </div>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            loadMessages(session.id);
                            if (!isDesktop) {
                              setSidebarOpen(false);
                            }
                          }}
                          className="flex-1 text-left px-3 py-2 min-w-0"
                        >
                          <div className="flex items-center gap-2">
                            <MessageSquare className="h-4 w-4 flex-shrink-0" />
                            <span className="text-sm truncate">{session.title}</span>
                          </div>
                          <p className="text-xs text-muted mt-1 ml-6">
                            {formatDate(session.updated_at)}
                          </p>
                        </button>

                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setContextMenu(contextMenu === session.id ? null : session.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1.5 mt-1 mr-1 rounded-lg hover:bg-dark-200 transition-opacity"
                          aria-label="Options"
                        >
                          <MoreHorizontal className="h-4 w-4 text-muted" />
                        </button>

                        {contextMenu === session.id && (
                          <div className="absolute right-0 top-8 z-50 w-44 bg-dark-50 border border-dark-200 rounded-xl shadow-lg p-1">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRenameStart(session);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm text-muted hover:text-foreground hover:bg-dark-100"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Renommer
                            </button>
                            {showArchived ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleUnarchiveSession(session.id);
                                }}
                                className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm text-muted hover:text-foreground hover:bg-dark-100"
                              >
                                <ArchiveRestore className="h-3.5 w-3.5" />
                                Restaurer
                              </button>
                            ) : (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleArchiveSession(session.id);
                                }}
                                className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm text-muted hover:text-foreground hover:bg-dark-100"
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Archiver
                              </button>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget({ id: session.id, title: session.title || "cette conversation" });
                                setContextMenu(null);
                              }}
                              className="w-full flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm text-error hover:bg-error/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Supprimer
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      </div>

      {/* Main chat area */}
      <div className="flex-1 flex flex-col">
        {/* Chat header */}
        <div className="h-14 border-b border-dark-200 flex items-center justify-between px-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen((prev) => !prev)}
              className="p-2 hover:bg-dark-100 rounded-lg lg:hidden"
            >
              <MessageSquare className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 bg-gradient-to-br from-accent to-secondary rounded-full flex items-center justify-center">
                <Bot className="h-4 w-4 text-white" />
              </div>
              <div>
                <h2 className="font-semibold text-sm">Coach IA</h2>
                <p className="text-xs text-muted">
                  Basé sur tes données réelles
                </p>
              </div>
            </div>
          </div>
        </div>

        {alerts.length > 0 && (
          <div className="max-h-48 space-y-2 overflow-y-auto px-4 pt-3" aria-label="Alertes du jour">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                role="status"
                className={cn(
                  "flex flex-col gap-2 rounded-xl border p-3 text-sm sm:flex-row sm:items-start sm:justify-between",
                  ALERT_STYLE[alert.level]
                )}
              >
                <p>{alert.message}</p>
                <div className="flex flex-shrink-0 items-center justify-between gap-1">
                  {alert.action && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isStreaming}
                      onClick={() => {
                        setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
                        handleSend(alert.action!.prompt);
                      }}
                    >
                      {alert.action.label}
                    </Button>
                  )}
                  <button
                    type="button"
                    aria-label="Masquer l'alerte"
                    className="rounded-lg p-1 text-muted hover:text-foreground"
                    onClick={() => setAlerts((prev) => prev.filter((a) => a.id !== alert.id))}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Messages area */}
        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <div className="flex items-center justify-center h-full">
              <Spinner size="lg" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full">
              <div className="h-16 w-16 bg-gradient-to-br from-accent/20 to-secondary/20 rounded-2xl flex items-center justify-center mb-6">
                <Bot className="h-8 w-8 text-accent" />
              </div>
              <h3 className="text-xl font-semibold mb-2">Coach IA</h3>
              <p className="text-muted text-center max-w-md mb-8">
                Pose-moi tes questions sur ton entraînement, ta récupération ou
                ton planning. J&apos;analyse tes données réelles pour te conseiller.
              </p>

              {/* Quick actions */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 w-full max-w-2xl">
                {quickActions.map((action) => (
                  <Card
                    key={action.label}
                    variant="interactive"
                    padding="sm"
                    className="cursor-pointer"
                    onClick={() => handleSend(action.prompt)}
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 bg-accent/20 rounded-xl flex items-center justify-center flex-shrink-0">
                        <action.icon className="h-5 w-5 text-accent" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm break-words">{action.label}</p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted" />
                    </div>
                  </Card>
                ))}
              </div>
            </div>
          ) : (
            <>
              {messages.map(renderMessage)}
              {isStreaming && (
                <div role="status" className="flex items-center gap-2 text-muted text-sm">
                  <Spinner size="sm" />
                  <span>{status}</span>
                </div>
              )}
              {failedMessage && !isStreaming && (
                <div className="flex flex-col gap-3 rounded-2xl border border-error/30 bg-error/10 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-error">
                    Le Coach IA est momentanément indisponible. Réessaie dans un
                    instant.
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleSend(failedMessage)}
                    className="flex-shrink-0"
                  >
                    Réessayer
                  </Button>
                </div>
              )}
              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Input area */}
        <div className="border-t border-dark-200 p-4">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex-1 min-w-0">
              <Input
                ref={inputRef}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Pose ta question au coach…"
                className="pr-12"
                maxLength={4000}
                disabled={isStreaming}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="icon"
                onClick={() => handleSend()}
                disabled={!inputValue.trim() || isStreaming}
                aria-label="Envoyer"
                leftIcon={<Send className="h-4 w-4 text-dark" />}
              />
            </div>
          </div>
          <p className="text-xs text-muted text-center mt-2">
            Coach sportif, pas médecin : en cas de symptôme inquiétant, consulte.
          </p>
        </div>
      </div>

      <DeleteConfirmationModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSession}
        isLoading={false}
        description={
          deleteTarget
            ? `Supprimer "${deleteTarget.title}" et tous ses messages est irrémédiable.`
            : undefined
        }
      />
      <Toast toast={toast} onClose={closeToast} />
    </div>
  );
}
