import {
  FormEvent,
  startTransition,
  useDeferredValue,
  useEffect,
  useState,
} from "react";
import type {
  BootstrapPayload,
  DuplicateSuggestionPayload,
  QueueItemRecord,
  QuestionRecord,
  SessionInput,
  SessionRecord,
} from "./types";
import { SEEDED_ACCOUNTS } from "./types";

type SessionEditorMode = "edit" | "create";

type SessionDraft = {
  title: string;
  topic: string;
  venue: string;
  startsAt: string;
  endsAt: string;
  intakeOpensAt: string;
  intakeClosesAt: string;
  stageNotes: string;
  moderatorId: string;
  speakerId: string;
  slotSeconds: number;
  maxQueueDepth: number;
  intakeLockMinutes: number;
  promoteMode: "ranked" | "manual";
  manualIntakeLocked: boolean;
};

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await response.text();
  const data = text ? (JSON.parse(text) as T | { error?: string }) : ({} as T);
  if (!response.ok) {
    const message = typeof data === "object" && data && "error" in data ? data.error : "Request failed.";
    throw new Error(message || "Request failed.");
  }
  return data as T;
}

function toLocalInputValue(value: string): string {
  const date = new Date(value);
  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function fromLocalInputValue(value: string): string {
  return new Date(value).toISOString();
}

function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function dateLabel(value: string): string {
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function countdown(ms: number): string {
  if (ms <= 0) {
    return "00:00";
  }
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function sessionCountdown(session: SessionRecord, now: number): string {
  const anchor = session.lifecycle === "scheduled" ? new Date(session.startsAt).getTime() : new Date(session.endsAt).getTime();
  return countdown(anchor - now);
}

function buildDraftFromSession(session: SessionRecord): SessionDraft {
  return {
    title: session.title,
    topic: session.topic,
    venue: session.venue,
    startsAt: toLocalInputValue(session.startsAt),
    endsAt: toLocalInputValue(session.endsAt),
    intakeOpensAt: toLocalInputValue(session.intakeOpensAt),
    intakeClosesAt: toLocalInputValue(session.intakeClosesAt),
    stageNotes: session.stageNotes,
    moderatorId: "",
    speakerId: "",
    slotSeconds: session.queueRules.slotSeconds,
    maxQueueDepth: session.queueRules.maxQueueDepth,
    intakeLockMinutes: session.queueRules.intakeLockMinutes,
    promoteMode: session.queueRules.promoteMode,
    manualIntakeLocked: session.manualIntakeLocked,
  };
}

function buildBlankDraft(moderatorId: string, speakerId: string): SessionDraft {
  const startsAt = new Date(Date.now() + 1000 * 60 * 60 * 24);
  const endsAt = new Date(startsAt.getTime() + 1000 * 60 * 90);
  const intakeOpensAt = new Date(startsAt.getTime() - 1000 * 60 * 120);
  const intakeClosesAt = new Date(endsAt.getTime() - 1000 * 60 * 20);
  return {
    title: "New MicCheck Session",
    topic: "Fresh town-hall topics",
    venue: "Main Stage",
    startsAt: toLocalInputValue(startsAt.toISOString()),
    endsAt: toLocalInputValue(endsAt.toISOString()),
    intakeOpensAt: toLocalInputValue(intakeOpensAt.toISOString()),
    intakeClosesAt: toLocalInputValue(intakeClosesAt.toISOString()),
    stageNotes: "Keep answers short. Protect the queue. Repeat the next speaker clearly.",
    moderatorId,
    speakerId,
    slotSeconds: 180,
    maxQueueDepth: 6,
    intakeLockMinutes: 20,
    promoteMode: "ranked",
    manualIntakeLocked: false,
  };
}

function toSessionInput(draft: SessionDraft): SessionInput {
  return {
    title: draft.title,
    topic: draft.topic,
    venue: draft.venue,
    startsAt: fromLocalInputValue(draft.startsAt),
    endsAt: fromLocalInputValue(draft.endsAt),
    intakeOpensAt: fromLocalInputValue(draft.intakeOpensAt),
    intakeClosesAt: fromLocalInputValue(draft.intakeClosesAt),
    stageNotes: draft.stageNotes,
    moderatorId: draft.moderatorId,
    speakerId: draft.speakerId,
    manualIntakeLocked: draft.manualIntakeLocked,
    queueRules: {
      slotSeconds: draft.slotSeconds,
      maxQueueDepth: draft.maxQueueDepth,
      intakeLockMinutes: draft.intakeLockMinutes,
      promoteMode: draft.promoteMode,
    },
  };
}

function roleLabel(role: string): string {
  return role.replace(/^\w/, (match) => match.toUpperCase());
}

function App() {
  const [boot, setBoot] = useState<BootstrapPayload | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [loginUsername, setLoginUsername] = useState(SEEDED_ACCOUNTS[0].username);
  const [loginPassword, setLoginPassword] = useState("nightshift065");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyLabel, setBusyLabel] = useState("");
  const [questionDraft, setQuestionDraft] = useState("");
  const deferredQuestionDraft = useDeferredValue(questionDraft);
  const [duplicateState, setDuplicateState] = useState<DuplicateSuggestionPayload>({
    suggestions: [],
    intakeOpen: false,
    intakeMessage: "",
  });
  const [now, setNow] = useState(Date.now());
  const [sessionEditorMode, setSessionEditorMode] = useState<SessionEditorMode>("edit");
  const [sessionDraft, setSessionDraft] = useState<SessionDraft | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const payload = await apiRequest<BootstrapPayload>("/api/bootstrap");
        startTransition(() => {
          setBoot(payload);
          setSelectedSessionId(payload.selectedSessionId);
        });
      } catch {
        startTransition(() => {
          setBoot(null);
        });
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const selectedSession =
    boot?.sessions.find((session) => session.id === selectedSessionId) ??
    boot?.sessions.find((session) => session.id === boot.selectedSessionId) ??
    boot?.sessions[0] ??
    null;

  useEffect(() => {
    if (!boot || !selectedSession) {
      return;
    }
    const defaultModerator = boot.users.find((user) => user.role === "moderator" || user.role === "organizer")?.id ?? "";
    const defaultSpeaker = boot.users.find((user) => user.role === "speaker")?.id ?? "";
    if (sessionEditorMode === "edit") {
      const nextDraft = buildDraftFromSession(selectedSession);
      nextDraft.moderatorId =
        boot.users.find((user) => user.name === selectedSession.moderatorName)?.id ?? defaultModerator;
      nextDraft.speakerId = boot.users.find((user) => user.name === selectedSession.speakerName)?.id ?? defaultSpeaker;
      setSessionDraft(nextDraft);
      return;
    }
    setSessionDraft(buildBlankDraft(defaultModerator, defaultSpeaker));
  }, [boot, selectedSession, sessionEditorMode]);

  useEffect(() => {
    if (!boot || !selectedSession || deferredQuestionDraft.trim().length < 8) {
      setDuplicateState((current) => ({
        ...current,
        suggestions: [],
        intakeOpen: selectedSession?.intakeOpen ?? false,
        intakeMessage: selectedSession?.intakeMessage ?? "",
      }));
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const payload = await apiRequest<DuplicateSuggestionPayload>(
            `/api/sessions/${selectedSession.id}/duplicate-suggestions`,
            {
              method: "POST",
              body: JSON.stringify({ body: deferredQuestionDraft }),
              signal: controller.signal,
            },
          );
          setDuplicateState(payload);
        } catch (requestError) {
          if ((requestError as Error).name !== "AbortError") {
            setDuplicateState((current) => ({
              ...current,
              suggestions: [],
            }));
          }
        }
      })();
    }, 250);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [boot, deferredQuestionDraft, selectedSession]);

  const currentUser = boot?.currentUser ?? null;
  const canManageSession = currentUser?.role === "organizer";
  const canModerate = currentUser?.role === "moderator" || currentUser?.role === "organizer";
  const isSpeaker = currentUser?.role === "speaker";

  const sessionQuestions = selectedSession
    ? boot?.questions.filter((question) => question.sessionId === selectedSession.id) ?? []
    : [];
  const boardQuestions = sessionQuestions.filter((question) => question.status !== "archived");
  const archivedQuestions = sessionQuestions.filter((question) => question.status === "archived");
  const sessionQueue = selectedSession ? boot?.queue.filter((item) => item.sessionId === selectedSession.id) ?? [] : [];
  const liveQueueItem = selectedSession
    ? sessionQueue.find((item) => item.id === selectedSession.activeQueueItemId) ?? sessionQueue.find((item) => item.state === "live") ?? null
    : null;
  const sessionEvents = selectedSession
    ? boot?.events.filter((event) => event.sessionId === selectedSession.id).slice(0, 10) ?? []
    : [];

  const moderatorOptions = boot?.users.filter((user) => user.role === "moderator" || user.role === "organizer") ?? [];
  const speakerOptions = boot?.users.filter((user) => user.role === "speaker") ?? [];

  const suggestionHeadline =
    duplicateState.suggestions.length > 0
      ? "This sounds close to an existing question. Upvoting may lift it faster."
      : duplicateState.intakeMessage;

  async function handlePayloadMutation(request: Promise<BootstrapPayload>, successMessage?: string) {
    try {
      setBusyLabel(successMessage ?? "Saving");
      setError("");
      const payload = await request;
      startTransition(() => {
        setBoot(payload);
        setSelectedSessionId((current) =>
          payload.sessions.some((session) => session.id === current) ? current : payload.selectedSessionId,
        );
      });
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setBusyLabel("");
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      setBusyLabel("Signing in");
      setError("");
      const payload = await apiRequest<BootstrapPayload>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: loginUsername,
          password: loginPassword,
        }),
      });
      startTransition(() => {
        setBoot(payload);
        setSelectedSessionId(payload.selectedSessionId);
      });
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setBusyLabel("");
      setLoading(false);
    }
  }

  async function handleLogout() {
    try {
      setBusyLabel("Signing out");
      await apiRequest<{ ok: true }>("/api/auth/logout", {
        method: "POST",
      });
      startTransition(() => {
        setBoot(null);
        setQuestionDraft("");
        setDuplicateState({
          suggestions: [],
          intakeOpen: false,
          intakeMessage: "",
        });
      });
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setBusyLabel("");
    }
  }

  async function handleSubmitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSession) {
      return;
    }
    const draft = questionDraft.trim();
    if (!draft) {
      return;
    }
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/sessions/${selectedSession.id}/questions`, {
        method: "POST",
        body: JSON.stringify({ body: draft }),
      }),
      "Posting question",
    );
    setQuestionDraft("");
    setDuplicateState((current) => ({
      ...current,
      suggestions: [],
    }));
  }

  async function handleVote(questionId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/questions/${questionId}/vote`, {
        method: "POST",
      }),
      "Updating vote",
    );
  }

  async function handleMerge(sourceQuestionId: string, targetQuestionId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/questions/${sourceQuestionId}/merge`, {
        method: "POST",
        body: JSON.stringify({ targetQuestionId }),
      }),
      "Merging duplicates",
    );
  }

  async function handlePromote(questionId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/questions/${questionId}/promote`, {
        method: "POST",
      }),
      "Promoting question",
    );
  }

  async function handleResolve(questionId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/questions/${questionId}/resolve`, {
        method: "POST",
      }),
      "Resolving question",
    );
  }

  async function handleArchive(questionId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/questions/${questionId}/archive`, {
        method: "POST",
      }),
      "Archiving question",
    );
  }

  async function handleMoveQueue(queueItemId: string, direction: "up" | "down") {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/queue/${queueItemId}/move`, {
        method: "POST",
        body: JSON.stringify({ direction }),
      }),
      "Reordering queue",
    );
  }

  async function handleStartQueueItem(queueItemId: string) {
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/queue/${queueItemId}/start`, {
        method: "POST",
      }),
      "Going live",
    );
  }

  async function handleAdvanceQueue() {
    if (!selectedSession) {
      return;
    }
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(`/api/sessions/${selectedSession.id}/queue/advance`, {
        method: "POST",
      }),
      "Advancing queue",
    );
  }

  async function handleSaveSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionDraft || !selectedSession && sessionEditorMode === "edit") {
      return;
    }

    const endpoint =
      sessionEditorMode === "create"
        ? "/api/sessions"
        : `/api/sessions/${selectedSession?.id ?? ""}`;
    const method = "POST";
    await handlePayloadMutation(
      apiRequest<BootstrapPayload>(endpoint, {
        method,
        body: JSON.stringify(toSessionInput(sessionDraft)),
      }),
      sessionEditorMode === "create" ? "Creating session" : "Saving session",
    );
  }

  if (loading) {
    return <div className="shell loading-shell">Loading MicCheck…</div>;
  }

  if (!boot || !currentUser) {
    return (
      <div className="shell login-shell">
        <div className="ambient ambient-left" />
        <div className="ambient ambient-right" />
        <section className="login-card">
          <p className="eyebrow">Nightshift 065</p>
          <h1>MicCheck</h1>
          <p className="lede">
            A live town-hall board shaped around the room itself: ranked questions, duplicate clustering, and a timed speaker queue.
          </p>
          <form className="login-form" onSubmit={handleLogin}>
            <label>
              <span>Username</span>
              <input value={loginUsername} onChange={(event) => setLoginUsername(event.target.value)} />
            </label>
            <label>
              <span>Password</span>
              <input
                type="password"
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
              />
            </label>
            <button className="primary-button" type="submit" disabled={Boolean(busyLabel)}>
              {busyLabel || "Enter the room"}
            </button>
          </form>
          <div className="account-grid">
            {SEEDED_ACCOUNTS.map((account) => (
              <button
                className="account-chip"
                key={account.username}
                type="button"
                onClick={() => setLoginUsername(account.username)}
              >
                <strong>{account.label}</strong>
                <span>{account.username}</span>
              </button>
            ))}
          </div>
          <p className="footnote">Shared password for all seeded accounts: <code>nightshift065</code></p>
          {error ? <p className="error-banner">{error}</p> : null}
        </section>
      </div>
    );
  }

  return (
    <div className="shell">
      <div className="ambient ambient-left" />
      <div className="ambient ambient-right" />
      <header className="topbar">
        <div>
          <p className="eyebrow">Nightshift 065</p>
          <h1>MicCheck</h1>
        </div>
        <div className="topbar-actions">
          <div className="user-pill" style={{ borderColor: currentUser.accentColor }}>
            <span>{currentUser.name}</span>
            <small>{roleLabel(currentUser.role)}</small>
          </div>
          <button className="ghost-button" type="button" onClick={handleLogout}>
            Leave room
          </button>
        </div>
      </header>

      {selectedSession ? (
        <>
          <nav className="session-strip">
            {boot.sessions.map((session) => (
              <button
                className={`session-pill ${session.id === selectedSession.id ? "is-active" : ""}`}
                key={session.id}
                type="button"
                onClick={() => setSelectedSessionId(session.id)}
              >
                <span>{session.title}</span>
                <small>{session.stateLabel}</small>
              </button>
            ))}
          </nav>

          <section className="hero-panel">
            <div className="hero-copy">
              <div className="status-row">
                <span className={`status-badge status-${selectedSession.lifecycle}`}>{selectedSession.stateLabel}</span>
                <span className="countdown-chip">{selectedSession.sessionCountdownLabel}: {sessionCountdown(selectedSession, now)}</span>
              </div>
              <h2>{selectedSession.title}</h2>
              <p>{selectedSession.topic}</p>
              <div className="meta-row">
                <span>{selectedSession.venue}</span>
                <span>{dateLabel(selectedSession.startsAt)} to {timeLabel(selectedSession.endsAt)}</span>
                <span>Organizer {selectedSession.organizerName}</span>
                <span>Moderator {selectedSession.moderatorName}</span>
                <span>Speaker {selectedSession.speakerName}</span>
              </div>
            </div>
            <div className="hero-side">
              <div className="stat-stack">
                <div>
                  <strong>{selectedSession.questionCount}</strong>
                  <span>questions</span>
                </div>
                <div>
                  <strong>{selectedSession.totalVotes}</strong>
                  <span>votes</span>
                </div>
                <div>
                  <strong>{selectedSession.queuedCount}</strong>
                  <span>in queue</span>
                </div>
                <div>
                  <strong>{selectedSession.audienceCount}</strong>
                  <span>voices</span>
                </div>
              </div>
              <div className="stage-note-card">
                <p className="eyebrow">Stage Notes</p>
                <p>{selectedSession.stageNotes}</p>
              </div>
            </div>
          </section>

          {error ? <p className="error-banner">{error}</p> : null}

          <main className="main-grid">
            <section className="content-column">
              <div className="panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Ask The Room</p>
                    <h3>Submit a question</h3>
                  </div>
                  <span className={`status-badge tiny ${selectedSession.intakeOpen ? "status-live" : "status-closed"}`}>
                    {selectedSession.intakeOpen ? "Intake Open" : "Intake Closed"}
                  </span>
                </div>
                <form className="composer-form" onSubmit={handleSubmitQuestion}>
                  <textarea
                    value={questionDraft}
                    onChange={(event) => setQuestionDraft(event.target.value)}
                    placeholder="What does the room need answered before the lights go down?"
                    disabled={!selectedSession.intakeOpen}
                    rows={4}
                  />
                  <div className="composer-footer">
                    <p>{suggestionHeadline}</p>
                    <button
                      className="primary-button"
                      type="submit"
                      disabled={!selectedSession.intakeOpen || questionDraft.trim().length < 12 || Boolean(busyLabel)}
                    >
                      {busyLabel || "Send to board"}
                    </button>
                  </div>
                </form>
                {duplicateState.suggestions.length > 0 ? (
                  <div className="suggestion-list">
                    {duplicateState.suggestions.map((suggestion) => (
                      <button
                        className="suggestion-card"
                        key={suggestion.questionId}
                        type="button"
                        onClick={() => handleVote(suggestion.clusterRootId)}
                      >
                        <strong>{Math.round(suggestion.similarity * 100)}% match</strong>
                        <span>{suggestion.body}</span>
                        <small>{suggestion.voteCount} votes · {suggestion.duplicateCount} duplicates</small>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Question Wall</p>
                    <h3>Ranked board</h3>
                  </div>
                </div>
                <div className="question-stack">
                  {boardQuestions.map((question) => (
                    <QuestionCard
                      key={question.id}
                      canModerate={canModerate}
                      onArchive={handleArchive}
                      onMerge={handleMerge}
                      onPromote={handlePromote}
                      onResolve={handleResolve}
                      onVote={handleVote}
                      question={question}
                    />
                  ))}
                  {boardQuestions.length === 0 ? <p className="empty-state">No questions in this session yet.</p> : null}
                </div>
              </div>

              {archivedQuestions.length > 0 ? (
                <div className="panel subtle-panel">
                  <div className="panel-header">
                    <div>
                      <p className="eyebrow">Archive</p>
                      <h3>Cleared items</h3>
                    </div>
                  </div>
                  <div className="archived-grid">
                    {archivedQuestions.map((question) => (
                      <div className="archived-card" key={question.id}>
                        <span>{question.body}</span>
                        <small>{question.clusterVoteCount} votes</small>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>

            <aside className="side-column">
              <div className="panel queue-panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Speaker Queue</p>
                    <h3>Live run-of-show</h3>
                  </div>
                  {canModerate ? (
                    <button className="ghost-button" type="button" onClick={handleAdvanceQueue}>
                      Advance
                    </button>
                  ) : null}
                </div>
                {liveQueueItem ? (
                  <div className="live-card">
                    <span className="live-dot" />
                    <div>
                      <p className="eyebrow">Live now</p>
                      <strong>{liveQueueItem.questionBody}</strong>
                      <small>{liveQueueItem.authorName} · {liveQueueItem.voteCount} votes</small>
                    </div>
                    <div className="live-clock">
                      {countdown((liveQueueItem.liveEndsAt ? new Date(liveQueueItem.liveEndsAt).getTime() : now) - now)}
                    </div>
                  </div>
                ) : (
                  <p className="empty-state">No question is live. Start the next item from the queue.</p>
                )}
                <div className="queue-list">
                  {sessionQueue.map((item) => (
                    <QueueItemCard
                      busy={Boolean(busyLabel)}
                      canModerate={canModerate}
                      item={item}
                      live={selectedSession.activeQueueItemId === item.id || item.state === "live"}
                      onMove={handleMoveQueue}
                      onStart={handleStartQueueItem}
                    />
                  ))}
                  {sessionQueue.length === 0 ? <p className="empty-state">Queue is empty.</p> : null}
                </div>
                <div className="queue-rules">
                  <span>{selectedSession.queueRules.promoteMode === "ranked" ? "Ranked insert" : "Manual order"}</span>
                  <span>{selectedSession.queueRules.slotSeconds}s slots</span>
                  <span>Depth cap {selectedSession.queueRules.maxQueueDepth}</span>
                </div>
              </div>

              {(isSpeaker || canModerate) && liveQueueItem ? (
                <div className="panel">
                  <div className="panel-header">
                    <div>
                      <p className="eyebrow">Speaker View</p>
                      <h3>On-deck brief</h3>
                    </div>
                  </div>
                  <p className="speaker-brief">{selectedSession.stageNotes}</p>
                  <div className="speaker-summary">
                    <span>Current topic</span>
                    <strong>{liveQueueItem.questionBody}</strong>
                    <small>{countdown((liveQueueItem.liveEndsAt ? new Date(liveQueueItem.liveEndsAt).getTime() : now) - now)} remaining</small>
                  </div>
                </div>
              ) : null}

              {canManageSession && sessionDraft ? (
                <div className="panel">
                  <div className="panel-header">
                    <div>
                      <p className="eyebrow">Control Booth</p>
                      <h3>Session settings</h3>
                    </div>
                    <div className="mode-toggle">
                      <button
                        className={sessionEditorMode === "edit" ? "is-active" : ""}
                        type="button"
                        onClick={() => setSessionEditorMode("edit")}
                      >
                        Edit
                      </button>
                      <button
                        className={sessionEditorMode === "create" ? "is-active" : ""}
                        type="button"
                        onClick={() => setSessionEditorMode("create")}
                      >
                        New
                      </button>
                    </div>
                  </div>
                  <form className="session-form" onSubmit={handleSaveSession}>
                    <label>
                      <span>Title</span>
                      <input
                        value={sessionDraft.title}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, title: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Topic</span>
                      <input
                        value={sessionDraft.topic}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, topic: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Venue</span>
                      <input
                        value={sessionDraft.venue}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, venue: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Start</span>
                      <input
                        type="datetime-local"
                        value={sessionDraft.startsAt}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, startsAt: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>End</span>
                      <input
                        type="datetime-local"
                        value={sessionDraft.endsAt}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, endsAt: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Intake opens</span>
                      <input
                        type="datetime-local"
                        value={sessionDraft.intakeOpensAt}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, intakeOpensAt: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Intake closes</span>
                      <input
                        type="datetime-local"
                        value={sessionDraft.intakeClosesAt}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, intakeClosesAt: event.target.value })}
                      />
                    </label>
                    <label>
                      <span>Moderator</span>
                      <select
                        value={sessionDraft.moderatorId}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, moderatorId: event.target.value })}
                      >
                        {moderatorOptions.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Speaker</span>
                      <select
                        value={sessionDraft.speakerId}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, speakerId: event.target.value })}
                      >
                        {speakerOptions.map((user) => (
                          <option key={user.id} value={user.id}>
                            {user.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Slot seconds</span>
                      <input
                        type="number"
                        min={60}
                        max={600}
                        value={sessionDraft.slotSeconds}
                        onChange={(event) =>
                          setSessionDraft({ ...sessionDraft, slotSeconds: Number(event.target.value) })
                        }
                      />
                    </label>
                    <label>
                      <span>Queue cap</span>
                      <input
                        type="number"
                        min={2}
                        max={12}
                        value={sessionDraft.maxQueueDepth}
                        onChange={(event) =>
                          setSessionDraft({ ...sessionDraft, maxQueueDepth: Number(event.target.value) })
                        }
                      />
                    </label>
                    <label>
                      <span>Auto-lock minutes</span>
                      <input
                        type="number"
                        min={0}
                        max={90}
                        value={sessionDraft.intakeLockMinutes}
                        onChange={(event) =>
                          setSessionDraft({ ...sessionDraft, intakeLockMinutes: Number(event.target.value) })
                        }
                      />
                    </label>
                    <label>
                      <span>Queue mode</span>
                      <select
                        value={sessionDraft.promoteMode}
                        onChange={(event) =>
                          setSessionDraft({
                            ...sessionDraft,
                            promoteMode: event.target.value === "manual" ? "manual" : "ranked",
                          })
                        }
                      >
                        <option value="ranked">Ranked insert</option>
                        <option value="manual">Manual order</option>
                      </select>
                    </label>
                    <label className="wide">
                      <span>Stage notes</span>
                      <textarea
                        rows={4}
                        value={sessionDraft.stageNotes}
                        onChange={(event) => setSessionDraft({ ...sessionDraft, stageNotes: event.target.value })}
                      />
                    </label>
                    <label className="toggle-row wide">
                      <input
                        checked={sessionDraft.manualIntakeLocked}
                        type="checkbox"
                        onChange={(event) =>
                          setSessionDraft({ ...sessionDraft, manualIntakeLocked: event.target.checked })
                        }
                      />
                      <span>Lock attendee intake manually</span>
                    </label>
                    <button className="primary-button wide" type="submit" disabled={Boolean(busyLabel)}>
                      {busyLabel || (sessionEditorMode === "create" ? "Create session" : "Save session")}
                    </button>
                  </form>
                </div>
              ) : null}

              <div className="panel subtle-panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Activity</p>
                    <h3>Recent room moves</h3>
                  </div>
                </div>
                <div className="timeline-list">
                  {sessionEvents.map((event) => (
                    <div className="timeline-item" key={event.id}>
                      <span>{event.message}</span>
                      <small>{dateLabel(event.createdAt)}</small>
                    </div>
                  ))}
                  {sessionEvents.length === 0 ? <p className="empty-state">No activity yet.</p> : null}
                </div>
              </div>
            </aside>
          </main>
        </>
      ) : (
        <div className="panel">
          <p className="empty-state">No sessions are available yet.</p>
        </div>
      )}
    </div>
  );
}

function QuestionCard({
  question,
  canModerate,
  onVote,
  onPromote,
  onResolve,
  onArchive,
  onMerge,
}: {
  question: QuestionRecord;
  canModerate: boolean;
  onVote: (questionId: string) => void;
  onPromote: (questionId: string) => void;
  onResolve: (questionId: string) => void;
  onArchive: (questionId: string) => void;
  onMerge: (sourceQuestionId: string, targetQuestionId: string) => void;
}) {
  return (
    <article className={`question-card status-${question.status}`}>
      <div className="question-top">
        <div className="question-score">
          <button className={`vote-button ${question.hasVoted ? "is-voted" : ""}`} type="button" onClick={() => onVote(question.id)}>
            ▲ {question.clusterVoteCount}
          </button>
          <small>score {question.sortScore.toFixed(1)}</small>
        </div>
        <div className="question-body">
          <div className="question-meta">
            <span className={`status-badge tiny status-${question.status}`}>{question.status}</span>
            {question.queuePosition ? <span className="inline-chip">queue #{question.queuePosition}</span> : null}
            {question.duplicateCount ? <span className="inline-chip">{question.duplicateCount} duplicates</span> : null}
          </div>
          <h4>{question.body}</h4>
          <p className="question-byline">
            {question.authorName} · {roleLabel(question.authorRole)} · {dateLabel(question.createdAt)}
          </p>
          {question.duplicateSnippets.length > 0 ? (
            <div className="cluster-snippets">
              {question.duplicateSnippets.map((snippet) => (
                <span className="snippet-pill" key={snippet}>
                  {snippet}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {question.clusterMembers.length > 0 ? (
        <div className="cluster-member-list">
          {question.clusterMembers.map((member) => (
            <div className="cluster-member" key={member.id}>
              <div>
                <strong>{member.body}</strong>
                <small>{member.authorName} · {member.status}</small>
              </div>
              {canModerate && member.status !== "merged" ? (
                <button className="ghost-button" type="button" onClick={() => onMerge(member.id, question.id)}>
                  Merge into main
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {canModerate || question.possibleDuplicates.length > 0 ? (
        <div className="question-actions">
          {question.status === "open" ? (
            <button className="ghost-button" type="button" onClick={() => onPromote(question.id)}>
              Promote to queue
            </button>
          ) : null}
          {question.status !== "resolved" && question.status !== "archived" ? (
            <button className="ghost-button" type="button" onClick={() => onResolve(question.id)}>
              Resolve
            </button>
          ) : null}
          {question.status !== "archived" ? (
            <button className="ghost-button" type="button" onClick={() => onArchive(question.id)}>
              Archive
            </button>
          ) : null}
        </div>
      ) : null}

      {canModerate && question.possibleDuplicates.length > 0 ? (
        <div className="merge-suggestions">
          <span>Other likely duplicates:</span>
          {question.possibleDuplicates.map((duplicate) => (
            <button
              className="inline-chip actionable"
              key={duplicate.questionId}
              type="button"
              onClick={() => onMerge(question.id, duplicate.questionId)}
            >
              Merge into {duplicate.body}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function QueueItemCard({
  item,
  live,
  canModerate,
  busy,
  onMove,
  onStart,
}: {
  item: QueueItemRecord;
  live: boolean;
  canModerate: boolean;
  busy: boolean;
  onMove: (queueItemId: string, direction: "up" | "down") => void;
  onStart: (queueItemId: string) => void;
}) {
  return (
    <div className={`queue-item ${live ? "is-live" : ""}`}>
      <div>
        <p className="queue-index">#{item.position}</p>
        <strong>{item.questionBody}</strong>
        <small>{item.authorName} · {item.voteCount} votes · {item.duplicateCount} duplicates</small>
      </div>
      {canModerate ? (
        <div className="queue-actions">
          {item.state === "queued" ? (
            <>
              <button className="ghost-button" type="button" disabled={busy} onClick={() => onStart(item.id)}>
                Start
              </button>
              <button className="ghost-button" type="button" disabled={busy} onClick={() => onMove(item.id, "up")}>
                Up
              </button>
              <button className="ghost-button" type="button" disabled={busy} onClick={() => onMove(item.id, "down")}>
                Down
              </button>
            </>
          ) : (
            <span className="inline-chip">Live</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default App;
