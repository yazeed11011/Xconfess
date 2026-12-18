"use client";

import { useState, useEffect, useCallback } from "react";
import { AuthGuard } from "@/app/components/AuthGuard";
import apiClient from "@/app/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  HelpCircle,
  Plus,
  Lock,
  Clock,
  CheckCircle,
  Eye,
  RefreshCw,
  ChevronRight,
} from "lucide-react";
import { useGlobalToast } from "@/app/components/common/Toast";
import { formatDistanceToNow, isPast } from "date-fns";

interface QuestionSession {
  id: string;
  title: string;
  description: string | null;
  status: "open" | "closed";
  expiresAt: string;
  createdAt: string;
}

interface QuestionSubmission {
  id: number;
  sessionId: string;
  question: string;
  submittedAt: string;
}

type View = "list" | "create" | "review";

function SessionSkeleton() {
  return (
    <div className="space-y-3 animate-pulse" aria-hidden="true">
      {[1, 2].map((i) => (
        <div
          key={i}
          className="h-20 rounded-lg bg-zinc-200 dark:bg-zinc-700"
        />
      ))}
    </div>
  );
}

function SessionStatusBadge({ session }: { session: QuestionSession }) {
  const expired = isPast(new Date(session.expiresAt));
  if (session.status === "closed" || expired) {
    return (
      <Badge
        variant="secondary"
        className="text-xs gap-1"
      >
        <CheckCircle className="h-3 w-3" />
        Closed
      </Badge>
    );
  }
  return (
    <Badge className="text-xs gap-1 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300 border-0">
      <Clock className="h-3 w-3" />
      Open
    </Badge>
  );
}

function PrivacyDisclosure() {
  return (
    <div
      role="note"
      aria-label="Privacy rules for question sessions"
      className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-4 text-sm text-blue-800 dark:text-blue-200 space-y-1"
    >
      <p className="font-semibold flex items-center gap-2">
        <Lock className="h-4 w-4" aria-hidden="true" />
        Privacy & expiry rules
      </p>
      <ul className="list-disc list-inside space-y-0.5 text-xs">
        <li>Submitter identities are never recorded or shown to you.</li>
        <li>No new questions can be submitted once the session is closed or expired.</li>
        <li>You can close the session manually at any time.</li>
      </ul>
    </div>
  );
}

export default function QuestionSessionsPage() {
  const toast = useGlobalToast();

  const [view, setView] = useState<View>("list");
  const [sessions, setSessions] = useState<QuestionSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);

  const [reviewSession, setReviewSession] = useState<QuestionSession | null>(null);
  const [submissions, setSubmissions] = useState<QuestionSubmission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);

  // Create form state
  const [createTitle, setCreateTitle] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createExpiresAt, setCreateExpiresAt] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchSessions = useCallback(async () => {
    try {
      setSessionsLoading(true);
      setSessionsError(null);
      const res = await apiClient.get<QuestionSession[]>("/question-sessions/mine");
      setSessions(res.data ?? []);
    } catch {
      setSessionsError("Could not load your sessions. Please try again.");
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const fetchSubmissions = useCallback(
    async (session: QuestionSession) => {
      try {
        setSubmissionsLoading(true);
        const res = await apiClient.get<QuestionSubmission[]>(
          `/question-sessions/${session.id}/submissions`,
        );
        setSubmissions(res.data ?? []);
      } catch {
        toast.error("Could not load questions for this session.");
        setSubmissions([]);
      } finally {
        setSubmissionsLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createTitle.trim() || !createExpiresAt) return;
    try {
      setIsSubmitting(true);
      const res = await apiClient.post<QuestionSession>("/question-sessions", {
        title: createTitle.trim(),
        description: createDescription.trim() || undefined,
        expiresAt: new Date(createExpiresAt).toISOString(),
      });
      setSessions((prev) => [res.data, ...prev]);
      setCreateTitle("");
      setCreateDescription("");
      setCreateExpiresAt("");
      setView("list");
      toast.success("Session opened. Share the link with your audience.");
    } catch {
      toast.error("Failed to create session. Check the expiry time and try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = async (session: QuestionSession) => {
    try {
      const res = await apiClient.patch<QuestionSession>(
        `/question-sessions/${session.id}/close`,
      );
      setSessions((prev) =>
        prev.map((s) => (s.id === session.id ? res.data : s)),
      );
      if (reviewSession?.id === session.id) {
        setReviewSession(res.data);
      }
      toast.success("Session closed. No further questions can be submitted.");
    } catch {
      toast.error("Failed to close session.");
    }
  };

  const openReview = async (session: QuestionSession) => {
    setReviewSession(session);
    setView("review");
    await fetchSubmissions(session);
  };

  // Minimum datetime for expiry: now + 1 minute, truncated to minutes
  const minExpiresAt = (() => {
    const d = new Date(Date.now() + 60_000);
    d.setSeconds(0, 0);
    return d.toISOString().slice(0, 16);
  })();

  return (
    <AuthGuard>
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <HelpCircle
              className="h-5 w-5 text-zinc-500"
              aria-hidden="true"
            />
            <h1 className="text-2xl font-bold text-zinc-950 dark:text-white">
              Question Sessions
            </h1>
          </div>
          {view === "list" && (
            <Button
              onClick={() => setView("create")}
              size="sm"
              className="gap-2"
            >
              <Plus className="h-4 w-4" />
              New session
            </Button>
          )}
          {(view === "create" || view === "review") && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setView("list");
                setReviewSession(null);
              }}
            >
              ← Back
            </Button>
          )}
        </div>

        {/* ── Create form ───────────────────────────────────────────────── */}
        {view === "create" && (
          <div className="space-y-6">
            <PrivacyDisclosure />

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Open a new session</CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreate} className="space-y-4">
                  <div className="space-y-1">
                    <label
                      htmlFor="session-title"
                      className="text-sm font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Title
                    </label>
                    <Input
                      id="session-title"
                      placeholder="e.g. Ask me anything about my confession"
                      value={createTitle}
                      onChange={(e) => setCreateTitle(e.target.value)}
                      maxLength={255}
                      required
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="session-description"
                      className="text-sm font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Description{" "}
                      <span className="text-zinc-400 font-normal">(optional)</span>
                    </label>
                    <Textarea
                      id="session-description"
                      placeholder="Provide context for your audience…"
                      value={createDescription}
                      onChange={(e) => setCreateDescription(e.target.value)}
                      maxLength={1000}
                      rows={3}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="session-expires"
                      className="text-sm font-medium text-zinc-700 dark:text-zinc-300"
                    >
                      Closes at
                    </label>
                    <Input
                      id="session-expires"
                      type="datetime-local"
                      value={createExpiresAt}
                      min={minExpiresAt}
                      onChange={(e) => setCreateExpiresAt(e.target.value)}
                      required
                    />
                    <p className="text-xs text-zinc-400">
                      No questions can be submitted after this time.
                    </p>
                  </div>

                  <Button
                    type="submit"
                    disabled={isSubmitting || !createTitle.trim() || !createExpiresAt}
                    className="w-full"
                  >
                    {isSubmitting ? "Opening…" : "Open session"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ── Review view ───────────────────────────────────────────────── */}
        {view === "review" && reviewSession && (
          <div className="space-y-6">
            <PrivacyDisclosure />

            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div>
                  <CardTitle className="text-base">{reviewSession.title}</CardTitle>
                  {reviewSession.description && (
                    <p className="mt-1 text-sm text-zinc-500">
                      {reviewSession.description}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-2">
                    <SessionStatusBadge session={reviewSession} />
                    <span className="text-xs text-zinc-400">
                      Closes{" "}
                      {formatDistanceToNow(new Date(reviewSession.expiresAt), {
                        addSuffix: true,
                      })}
                    </span>
                  </div>
                </div>
                {reviewSession.status === "open" &&
                  !isPast(new Date(reviewSession.expiresAt)) && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleClose(reviewSession)}
                      className="flex-shrink-0"
                    >
                      Close session
                    </Button>
                  )}
              </CardHeader>
              <CardContent>
                {submissionsLoading ? (
                  <SessionSkeleton />
                ) : submissions.length === 0 ? (
                  <p className="text-sm text-zinc-400 py-4 text-center">
                    No questions submitted yet.
                  </p>
                ) : (
                  <ul
                    className="space-y-3"
                    role="list"
                    aria-label="Submitted questions"
                  >
                    {submissions.map((s) => (
                      <li
                        key={s.id}
                        className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4"
                      >
                        <p className="text-sm text-zinc-800 dark:text-zinc-200">
                          {s.question}
                        </p>
                        <p className="mt-1 text-xs text-zinc-400">
                          {formatDistanceToNow(new Date(s.submittedAt), {
                            addSuffix: true,
                          })}
                          {" · "}
                          <span className="text-zinc-300 dark:text-zinc-600">
                            anonymous
                          </span>
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* ── Session list ──────────────────────────────────────────────── */}
        {view === "list" && (
          <div className="space-y-4">
            {sessionsError && (
              <div
                role="alert"
                className="flex items-center gap-2 text-sm text-red-600"
              >
                <span>{sessionsError}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={fetchSessions}
                  className="h-auto p-0 text-sm gap-1"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </Button>
              </div>
            )}

            {sessionsLoading ? (
              <SessionSkeleton />
            ) : sessions.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center">
                  <HelpCircle
                    className="mx-auto mb-3 h-10 w-10 text-zinc-300"
                    aria-hidden="true"
                  />
                  <p className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
                    No sessions yet
                  </p>
                  <p className="mt-1 text-xs text-zinc-400">
                    Open a session to let your audience submit anonymous
                    questions.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <ul className="space-y-3" role="list">
                {sessions.map((session) => (
                  <li key={session.id}>
                    <button
                      type="button"
                      onClick={() => openReview(session)}
                      className="w-full text-left rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors flex items-start gap-4"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {session.title}
                          </span>
                          <SessionStatusBadge session={session} />
                        </div>
                        <p className="mt-0.5 text-xs text-zinc-400">
                          Closes{" "}
                          {formatDistanceToNow(new Date(session.expiresAt), {
                            addSuffix: true,
                          })}
                        </p>
                        {session.description && (
                          <p className="mt-1 text-xs text-zinc-500 line-clamp-1">
                            {session.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Eye
                          className="h-4 w-4 text-zinc-400"
                          aria-hidden="true"
                        />
                        <ChevronRight
                          className="h-4 w-4 text-zinc-400"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </AuthGuard>
  );
}
