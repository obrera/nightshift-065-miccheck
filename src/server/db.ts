import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import initSqlJs, { type BindParams, type Database, type QueryExecResult, type SqlValue } from "sql.js";

export type UserRole = "organizer" | "moderator" | "speaker" | "attendee";
export type SessionLifecycle = "scheduled" | "live" | "cooldown" | "closed";
export type QuestionStatus = "open" | "queued" | "live" | "resolved" | "archived" | "merged";
export type QueueItemState = "queued" | "live" | "done";

export interface AppUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  title: string;
  accentColor: string;
}

export interface QueueRules {
  slotSeconds: number;
  maxQueueDepth: number;
  intakeLockMinutes: number;
  promoteMode: "ranked" | "manual";
}

export interface ClusterMember {
  id: string;
  body: string;
  authorName: string;
  authorRole: UserRole;
  createdAt: string;
  status: QuestionStatus;
  mergedIntoId: string | null;
  hasVoted: boolean;
}

export interface DuplicateSuggestion {
  questionId: string;
  clusterRootId: string;
  body: string;
  similarity: number;
  voteCount: number;
  duplicateCount: number;
  authorName: string;
  status: QuestionStatus;
}

export interface QuestionRecord {
  id: string;
  sessionId: string;
  body: string;
  authorName: string;
  authorRole: UserRole;
  createdAt: string;
  updatedAt: string;
  status: QuestionStatus;
  voteCount: number;
  clusterVoteCount: number;
  duplicateCount: number;
  sortScore: number;
  clusterRootId: string;
  mergedIntoId: string | null;
  queuePosition: number | null;
  hasVoted: boolean;
  isMine: boolean;
  isClusterLead: boolean;
  moderatorNote: string;
  duplicateSnippets: string[];
  clusterMembers: ClusterMember[];
  possibleDuplicates: DuplicateSuggestion[];
}

export interface QueueItemRecord {
  id: string;
  sessionId: string;
  questionId: string;
  position: number;
  state: QueueItemState;
  slotSeconds: number;
  promotedAt: string;
  liveStartedAt: string | null;
  liveEndsAt: string | null;
  questionBody: string;
  authorName: string;
  voteCount: number;
  duplicateCount: number;
}

export interface TimelineEvent {
  id: string;
  sessionId: string;
  actorName: string;
  actorRole: UserRole;
  kind: string;
  message: string;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  slug: string;
  title: string;
  topic: string;
  venue: string;
  startsAt: string;
  endsAt: string;
  intakeOpensAt: string;
  intakeClosesAt: string;
  stageNotes: string;
  queueRules: QueueRules;
  manualIntakeLocked: boolean;
  organizerName: string;
  moderatorName: string;
  speakerName: string;
  lifecycle: SessionLifecycle;
  stateLabel: string;
  intakeOpen: boolean;
  intakeMessage: string;
  sessionCountdownLabel: string;
  timeRemainingMs: number;
  audienceCount: number;
  questionCount: number;
  queuedCount: number;
  resolvedCount: number;
  totalVotes: number;
  activeQueueItemId: string | null;
  activeQuestionId: string | null;
}

export interface BootstrapPayload {
  currentUser: AppUser;
  users: AppUser[];
  sessions: SessionRecord[];
  questions: QuestionRecord[];
  queue: QueueItemRecord[];
  events: TimelineEvent[];
  selectedSessionId: string;
}

export interface DuplicateSuggestionPayload {
  suggestions: DuplicateSuggestion[];
  intakeOpen: boolean;
  intakeMessage: string;
}

export interface AuthResult {
  sessionId: string;
  payload: BootstrapPayload;
}

export interface SessionInput {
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
  queueRules: QueueRules;
  manualIntakeLocked: boolean;
}

type UserRow = {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  title: string;
  accent_color: string;
  password_hash: string;
  password_salt: string;
  created_at: string;
};

type TownHallSessionRow = {
  id: string;
  slug: string;
  title: string;
  topic: string;
  venue: string;
  organizer_id: string;
  moderator_id: string;
  speaker_id: string;
  starts_at: string;
  ends_at: string;
  intake_opens_at: string;
  intake_closes_at: string;
  stage_notes: string;
  queue_rules_json: string;
  manual_intake_locked: number;
  active_queue_item_id: string | null;
  active_question_id: string | null;
  created_at: string;
  updated_at: string;
};

type QuestionRow = {
  id: string;
  session_id: string;
  author_id: string;
  author_name: string;
  author_role: UserRole;
  body: string;
  normalized_body: string;
  status: QuestionStatus;
  cluster_id: string;
  merged_into_id: string | null;
  moderator_note: string;
  created_at: string;
  updated_at: string;
};

type VoteRow = {
  id: string;
  question_id: string;
  user_id: string;
  created_at: string;
};

type QueueItemRow = {
  id: string;
  session_id: string;
  question_id: string;
  position: number;
  state: QueueItemState;
  promoted_by: string;
  promoted_at: string;
  live_started_at: string | null;
  live_ends_at: string | null;
  slot_seconds: number;
};

type AuditRow = {
  id: string;
  session_id: string;
  actor_name: string;
  actor_role: UserRole;
  kind: string;
  entity_type: string;
  entity_id: string;
  message: string;
  created_at: string;
  metadata_json: string;
};

type AuthSessionRow = {
  id: string;
  user_id: string;
  created_at: string;
  expires_at: string;
};

const DB_DIR = path.resolve(process.cwd(), ".miccheck-data");
const DB_FILE = path.join(DB_DIR, "miccheck.sqlite");
const SESSION_TTL_MS = hours(18);
const SEED_PASSWORD = "nightshift065";
const DEFAULT_QUEUE_RULES: QueueRules = {
  slotSeconds: 180,
  maxQueueDepth: 6,
  intakeLockMinutes: 20,
  promoteMode: "ranked",
};
const COMMON_TOKENS = new Set([
  "a",
  "an",
  "and",
  "are",
  "can",
  "for",
  "how",
  "i",
  "in",
  "is",
  "it",
  "of",
  "on",
  "our",
  "the",
  "to",
  "we",
  "what",
  "when",
  "why",
  "will",
  "with",
  "you",
]);

function minutes(value: number): number {
  return value * 60 * 1000;
}

function hours(value: number): number {
  return value * 60 * 60 * 1000;
}

function iso(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toNumber(value: SqlValue): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}

function toBoolean(value: SqlValue): boolean {
  return toNumber(value) === 1;
}

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value: string): string[] {
  return normalizeText(value)
    .split(" ")
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !COMMON_TOKENS.has(token));
}

function bigrams(value: string): string[] {
  const compact = normalizeText(value).replace(/\s/g, "");
  if (compact.length < 2) {
    return compact ? [compact] : [];
  }
  const items: string[] = [];
  for (let index = 0; index < compact.length - 1; index += 1) {
    items.push(compact.slice(index, index + 2));
  }
  return items;
}

function overlapRatio(left: string[], right: string[]): number {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  const union = new Set([...leftSet, ...rightSet]);
  if (union.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const item of leftSet) {
    if (rightSet.has(item)) {
      shared += 1;
    }
  }
  return shared / union.size;
}

function similarity(left: string, right: string): number {
  const leftNormalized = normalizeText(left);
  const rightNormalized = normalizeText(right);
  if (!leftNormalized || !rightNormalized) {
    return 0;
  }
  if (leftNormalized === rightNormalized) {
    return 1;
  }
  const tokenScore = overlapRatio(tokenize(leftNormalized), tokenize(rightNormalized));
  const bigramScore = overlapRatio(bigrams(leftNormalized), bigrams(rightNormalized));
  const includesBoost =
    leftNormalized.includes(rightNormalized) || rightNormalized.includes(leftNormalized) ? 0.16 : 0;
  return clamp(tokenScore * 0.62 + bigramScore * 0.38 + includesBoost, 0, 1);
}

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const actual = hashPassword(password, salt);
  const actualBuffer = Buffer.from(actual, "hex");
  const expectedBuffer = Buffer.from(expectedHash, "hex");
  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

function buildPasswordRecord(password: string): { salt: string; hash: string } {
  const salt = randomUUID();
  return {
    salt,
    hash: hashPassword(password, salt),
  };
}

function asUser(row: UserRow): AppUser {
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    title: row.title,
    accentColor: row.accent_color,
  };
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function parseDate(value: string, field: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${field} is not a valid date.`);
  }
  return date.toISOString();
}

function sessionOrder(lifecycle: SessionLifecycle): number {
  switch (lifecycle) {
    case "live":
      return 0;
    case "scheduled":
      return 1;
    case "cooldown":
      return 2;
    case "closed":
      return 3;
  }
}

function computeLifecycle(startsAt: string, endsAt: string): SessionLifecycle {
  const now = Date.now();
  const starts = new Date(startsAt).getTime();
  const ends = new Date(endsAt).getTime();
  if (now < starts) {
    return "scheduled";
  }
  if (now <= ends) {
    return "live";
  }
  if (now <= ends + minutes(30)) {
    return "cooldown";
  }
  return "closed";
}

function readQueueRules(raw: string): QueueRules {
  try {
    const parsed = JSON.parse(raw) as Partial<QueueRules>;
    return sanitizeQueueRules(parsed);
  } catch {
    return DEFAULT_QUEUE_RULES;
  }
}

function sanitizeQueueRules(input: Partial<QueueRules> | undefined): QueueRules {
  return {
    slotSeconds: clamp(Math.round(Number(input?.slotSeconds) || DEFAULT_QUEUE_RULES.slotSeconds), 60, 600),
    maxQueueDepth: clamp(Math.round(Number(input?.maxQueueDepth) || DEFAULT_QUEUE_RULES.maxQueueDepth), 2, 12),
    intakeLockMinutes: clamp(
      Math.round(Number(input?.intakeLockMinutes) || DEFAULT_QUEUE_RULES.intakeLockMinutes),
      0,
      90,
    ),
    promoteMode: input?.promoteMode === "manual" ? "manual" : "ranked",
  };
}

function sortScore(votes: number, duplicates: number, createdAt: string, status: QuestionStatus): number {
  const ageHours = Math.max(0, (Date.now() - new Date(createdAt).getTime()) / hours(1));
  const agePenalty = clamp(ageHours * 0.08, 0, 8);
  const liveBoost = status === "live" ? 8 : status === "queued" ? 5 : status === "resolved" ? -1.5 : status === "archived" ? -3 : 0;
  return Number((votes * 1.5 + duplicates * 0.55 + liveBoost - agePenalty).toFixed(2));
}

function relativeTimeLabel(target: string): string {
  const deltaMs = new Date(target).getTime() - Date.now();
  const absoluteMinutes = Math.round(Math.abs(deltaMs) / minutes(1));
  if (absoluteMinutes < 1) {
    return deltaMs >= 0 ? "under a minute" : "just now";
  }
  if (absoluteMinutes < 60) {
    return `${absoluteMinutes}m`;
  }
  const absoluteHours = Math.round((absoluteMinutes / 60) * 10) / 10;
  return `${absoluteHours}h`;
}

function intakeStatus(session: TownHallSessionRow): { intakeOpen: boolean; intakeMessage: string; lifecycle: SessionLifecycle } {
  const lifecycle = computeLifecycle(session.starts_at, session.ends_at);
  const rules = readQueueRules(session.queue_rules_json);
  const manualLock = toBoolean(session.manual_intake_locked);
  const intakeOpensAt = new Date(session.intake_opens_at).getTime();
  const intakeClosesAt = new Date(session.intake_closes_at).getTime();
  const endsAt = new Date(session.ends_at).getTime();
  const autoLockAt = endsAt - minutes(rules.intakeLockMinutes);
  const effectiveClose = Math.min(intakeClosesAt, autoLockAt);
  const now = Date.now();

  if (manualLock) {
    return {
      intakeOpen: false,
      intakeMessage: "Organizer locked new question intake for stage reset.",
      lifecycle,
    };
  }

  if (now < intakeOpensAt) {
    return {
      intakeOpen: false,
      intakeMessage: `Question intake opens in ${relativeTimeLabel(session.intake_opens_at)}.`,
      lifecycle,
    };
  }

  if (now > effectiveClose || lifecycle === "closed" || lifecycle === "cooldown") {
    return {
      intakeOpen: false,
      intakeMessage: "Question intake is closed for this session window.",
      lifecycle,
    };
  }

  return {
    intakeOpen: true,
    intakeMessage: `Questions stay open until ${new Date(effectiveClose).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })}.`,
    lifecycle,
  };
}

function countdownLabel(session: TownHallSessionRow, lifecycle: SessionLifecycle): string {
  if (lifecycle === "scheduled") {
    return `Doors open in ${relativeTimeLabel(session.starts_at)}`;
  }
  if (lifecycle === "live") {
    return `Session wraps in ${relativeTimeLabel(session.ends_at)}`;
  }
  if (lifecycle === "cooldown") {
    return "Live session ended. Moderation cooldown is active.";
  }
  return "Session wrapped.";
}

function lifecycleLabel(lifecycle: SessionLifecycle): string {
  switch (lifecycle) {
    case "scheduled":
      return "Check-In";
    case "live":
      return "On Air";
    case "cooldown":
      return "Cooldown";
    case "closed":
      return "Wrapped";
  }
}

export class MicCheckDb {
  private db: Database | null = null;
  private initPromise: Promise<void> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  async initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.open();
    }
    return this.initPromise;
  }

  async authenticate(username: string, password: string): Promise<AuthResult | null> {
    await this.initialize();
    const normalized = normalizeUsername(username);
    const user = this.one<UserRow>(
      `SELECT id, username, name, role, title, accent_color, password_hash, password_salt, created_at
       FROM users
       WHERE username = ?`,
      [normalized],
    );

    if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
      return null;
    }

    return this.withWrite(async () => {
      const sessionId = randomUUID();
      const createdAt = iso();
      const expiresAt = iso(SESSION_TTL_MS);
      this.run(
        `INSERT INTO auth_sessions (id, user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?)`,
        [sessionId, user.id, createdAt, expiresAt],
      );
      this.insertAudit(asUser(user), null, "auth.login", "session", sessionId, `${user.name} signed into MicCheck.`, {
        username: user.username,
      });
      return {
        sessionId,
        payload: this.composeBootstrap(user.id),
      };
    });
  }

  async getCurrentUserForSession(sessionId: string): Promise<AppUser | null> {
    await this.initialize();
    const authSession = this.one<AuthSessionRow>(
      `SELECT id, user_id, created_at, expires_at
       FROM auth_sessions
       WHERE id = ?`,
      [sessionId],
    );

    if (!authSession) {
      return null;
    }

    if (new Date(authSession.expires_at).getTime() <= Date.now()) {
      await this.withWrite(async () => {
        this.run(`DELETE FROM auth_sessions WHERE id = ?`, [sessionId]);
      });
      return null;
    }

    const user = this.requireUser(authSession.user_id);
    return asUser(user);
  }

  async logout(sessionId: string): Promise<void> {
    await this.initialize();
    await this.withWrite(async () => {
      const authSession = this.one<AuthSessionRow>(
        `SELECT id, user_id, created_at, expires_at
         FROM auth_sessions
         WHERE id = ?`,
        [sessionId],
      );
      if (!authSession) {
        return;
      }
      const user = this.requireUser(authSession.user_id);
      this.run(`DELETE FROM auth_sessions WHERE id = ?`, [sessionId]);
      this.insertAudit(asUser(user), null, "auth.logout", "session", sessionId, `${user.name} signed out of MicCheck.`, {});
    });
  }

  async getBootstrap(userId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.composeBootstrap(userId);
  }

  async createSession(actorUserId: string, input: SessionInput): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireOrganizer(actorUserId);
      const payload = this.cleanSessionInput(input);
      const sessionId = randomUUID();
      const timestamp = iso();
      const slugBase = slugify(payload.title) || "miccheck-session";
      const slug = `${slugBase}-${timestamp.slice(11, 13)}${timestamp.slice(14, 16)}`;

      this.run(
        `INSERT INTO town_hall_sessions (
           id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
           starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
           queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          slug,
          payload.title,
          payload.topic,
          payload.venue,
          actor.id,
          payload.moderatorId,
          payload.speakerId,
          payload.startsAt,
          payload.endsAt,
          payload.intakeOpensAt,
          payload.intakeClosesAt,
          payload.stageNotes,
          JSON.stringify(payload.queueRules),
          payload.manualIntakeLocked ? 1 : 0,
          null,
          null,
          timestamp,
          timestamp,
        ],
      );

      this.insertAudit(
        asUser(actor),
        sessionId,
        "session.created",
        "session",
        sessionId,
        `${actor.name} scheduled ${payload.title} at ${payload.venue}.`,
        {
          startsAt: payload.startsAt,
          endsAt: payload.endsAt,
          queueRules: payload.queueRules,
        },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async updateSession(actorUserId: string, sessionId: string, input: SessionInput): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireOrganizer(actorUserId);
      const existing = this.requireSession(sessionId);
      const payload = this.cleanSessionInput(input);
      const timestamp = iso();

      this.run(
        `UPDATE town_hall_sessions
         SET title = ?, topic = ?, venue = ?, moderator_id = ?, speaker_id = ?,
             starts_at = ?, ends_at = ?, intake_opens_at = ?, intake_closes_at = ?,
             stage_notes = ?, queue_rules_json = ?, manual_intake_locked = ?, updated_at = ?
         WHERE id = ?`,
        [
          payload.title,
          payload.topic,
          payload.venue,
          payload.moderatorId,
          payload.speakerId,
          payload.startsAt,
          payload.endsAt,
          payload.intakeOpensAt,
          payload.intakeClosesAt,
          payload.stageNotes,
          JSON.stringify(payload.queueRules),
          payload.manualIntakeLocked ? 1 : 0,
          timestamp,
          sessionId,
        ],
      );

      this.applyQueueOrdering(sessionId, payload.queueRules.promoteMode);
      this.insertAudit(
        asUser(actor),
        sessionId,
        "session.updated",
        "session",
        sessionId,
        `${actor.name} updated ${existing.title} queue rules and stage notes.`,
        {
          queueRules: payload.queueRules,
          manualIntakeLocked: payload.manualIntakeLocked,
        },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async getDuplicateSuggestions(userId: string, sessionId: string, draft: string): Promise<DuplicateSuggestionPayload> {
    await this.initialize();
    this.requireUser(userId);
    const session = this.requireSession(sessionId);
    const status = intakeStatus(session);
    return {
      suggestions: this.findSuggestions(sessionId, draft),
      intakeOpen: status.intakeOpen,
      intakeMessage: status.intakeMessage,
    };
  }

  async submitQuestion(actorUserId: string, sessionId: string, body: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireUser(actorUserId);
      const session = this.requireSession(sessionId);
      const trimmed = body.trim();
      if (trimmed.length < 12) {
        throw new Error("Questions need at least 12 characters to be useful on stage.");
      }
      if (trimmed.length > 280) {
        throw new Error("Questions must stay under 280 characters.");
      }

      const status = intakeStatus(session);
      if (!status.intakeOpen) {
        throw new Error(status.intakeMessage);
      }

      const suggestions = this.findSuggestions(sessionId, trimmed);
      const strongest = suggestions[0];
      const questionId = randomUUID();
      const timestamp = iso();
      const clusterId = strongest && strongest.similarity >= 0.56 ? strongest.clusterRootId : questionId;
      const moderatorNote =
        strongest && strongest.similarity >= 0.56 ? `Auto-clustered near ${strongest.questionId} on ingest.` : "";

      this.run(
        `INSERT INTO questions (
           id, session_id, author_id, author_name, author_role, body, normalized_body,
           status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          questionId,
          sessionId,
          actor.id,
          actor.name,
          actor.role,
          trimmed,
          normalizeText(trimmed),
          "open",
          clusterId,
          null,
          moderatorNote,
          timestamp,
          timestamp,
        ],
      );

      this.insertAudit(
        asUser(actor),
        sessionId,
        "question.submitted",
        "question",
        questionId,
        strongest && strongest.similarity >= 0.56
          ? `${actor.name} submitted a closely-related question and it landed in an existing cluster.`
          : `${actor.name} submitted a new town-hall question.`,
        {
          clusterId,
          similarity: strongest?.similarity ?? null,
        },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async toggleVote(actorUserId: string, questionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireUser(actorUserId);
      const root = this.resolveClusterRootQuestion(questionId);
      const session = this.requireSession(root.session_id);
      const lifecycle = computeLifecycle(session.starts_at, session.ends_at);
      if (lifecycle === "closed") {
        throw new Error("Voting is closed for completed sessions.");
      }

      const clusterRows = this.all<QuestionRow>(
        `SELECT
           id, session_id, author_id, author_name, author_role, body, normalized_body,
           status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
         FROM questions
         WHERE session_id = ? AND cluster_id = ?`,
        [root.session_id, root.id],
      );

      const existing = this.all<VoteRow>(
        `SELECT id, question_id, user_id, created_at
         FROM question_votes
         WHERE user_id = ? AND question_id IN (${clusterRows.map(() => "?").join(",")})`,
        [actor.id, ...clusterRows.map((row) => row.id)],
      );

      if (existing.length > 0) {
        this.run(
          `DELETE FROM question_votes
           WHERE user_id = ? AND question_id IN (${clusterRows.map(() => "?").join(",")})`,
          [actor.id, ...clusterRows.map((row) => row.id)],
        );
        this.insertAudit(
          asUser(actor),
          root.session_id,
          "question.unvoted",
          "question",
          root.id,
          `${actor.name} pulled their support from a live question cluster.`,
          { clusterId: root.id },
        );
      } else {
        this.run(
          `INSERT INTO question_votes (id, question_id, user_id, created_at)
           VALUES (?, ?, ?, ?)`,
          [randomUUID(), root.id, actor.id, iso()],
        );
        this.insertAudit(
          asUser(actor),
          root.session_id,
          "question.voted",
          "question",
          root.id,
          `${actor.name} boosted a question on the board.`,
          { clusterId: root.id },
        );
      }

      this.applyQueueOrdering(root.session_id, readQueueRules(session.queue_rules_json).promoteMode);
      return this.composeBootstrap(actor.id);
    });
  }

  async mergeQuestion(actorUserId: string, sourceQuestionId: string, targetQuestionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const source = this.requireQuestion(sourceQuestionId);
      const target = this.resolveClusterRootQuestion(targetQuestionId);
      if (source.session_id !== target.session_id) {
        throw new Error("Questions must belong to the same session to merge.");
      }
      if (source.id === target.id) {
        throw new Error("Choose a different target before merging duplicates.");
      }

      const sourceClusterRows = this.all<QuestionRow>(
        `SELECT
           id, session_id, author_id, author_name, author_role, body, normalized_body,
           status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
         FROM questions
         WHERE session_id = ? AND cluster_id = ?`,
        [source.session_id, source.cluster_id],
      );
      const timestamp = iso();

      sourceClusterRows.forEach((row) => {
        const nextStatus: QuestionStatus = row.id === target.id ? row.status : "merged";
        const nextMergedIntoId = row.id === target.id ? row.merged_into_id : target.id;
        this.run(
          `UPDATE questions
           SET cluster_id = ?, status = ?, merged_into_id = ?, updated_at = ?, moderator_note = ?
           WHERE id = ?`,
          [
            target.id,
            nextStatus,
            nextMergedIntoId,
            timestamp,
            row.id === source.id
              ? `Merged into ${target.id} by ${actor.name}.`
              : row.moderator_note,
            row.id,
          ],
        );
      });

      this.run(
        `UPDATE queue_items
         SET state = ?, live_ends_at = COALESCE(live_ends_at, ?)
         WHERE session_id = ? AND question_id = ? AND state != ?`,
        ["done", timestamp, source.session_id, source.id, "done"],
      );

      const session = this.requireSession(source.session_id);
      if (session.active_question_id === source.id) {
        this.run(
          `UPDATE town_hall_sessions
           SET active_question_id = ?, updated_at = ?
           WHERE id = ?`,
          [target.id, timestamp, source.session_id],
        );
      }

      this.applyQueueOrdering(source.session_id, readQueueRules(session.queue_rules_json).promoteMode);
      this.insertAudit(
        asUser(actor),
        source.session_id,
        "question.merged",
        "question",
        source.id,
        `${actor.name} merged duplicate traffic into a single stage question.`,
        {
          sourceQuestionId,
          targetQuestionId: target.id,
        },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async promoteQuestion(actorUserId: string, questionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const root = this.resolveClusterRootQuestion(questionId);
      const session = this.requireSession(root.session_id);
      const rules = readQueueRules(session.queue_rules_json);
      const existing = this.one<QueueItemRow>(
        `SELECT
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         FROM queue_items
         WHERE question_id = ? AND state != ?`,
        [root.id, "done"],
      );

      if (existing) {
        return this.composeBootstrap(actor.id);
      }

      const activeDepth = this.scalar(
        `SELECT COUNT(*) AS value
         FROM queue_items
         WHERE session_id = ? AND state != ?`,
        [root.session_id, "done"],
      );
      if (activeDepth >= rules.maxQueueDepth) {
        throw new Error("Queue depth cap reached. Advance the live queue before promoting more questions.");
      }
      if (root.status === "resolved" || root.status === "archived" || root.status === "merged") {
        throw new Error("Only active board questions can be promoted.");
      }

      const timestamp = iso();
      this.run(
        `INSERT INTO queue_items (
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [randomUUID(), root.session_id, root.id, 999, "queued", actor.id, timestamp, null, null, rules.slotSeconds],
      );
      this.run(
        `UPDATE questions
         SET status = ?, updated_at = ?
         WHERE id = ?`,
        ["queued", timestamp, root.id],
      );

      this.applyQueueOrdering(root.session_id, rules.promoteMode);
      this.insertAudit(
        asUser(actor),
        root.session_id,
        "queue.promoted",
        "question",
        root.id,
        `${actor.name} moved a question into the live speaker queue.`,
        { mode: rules.promoteMode },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async moveQueueItem(actorUserId: string, queueItemId: string, direction: "up" | "down"): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const item = this.requireQueueItem(queueItemId);
      if (item.state !== "queued") {
        throw new Error("Only queued questions can be reordered.");
      }
      const queued = this.all<QueueItemRow>(
        `SELECT
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         FROM queue_items
         WHERE session_id = ? AND state = ?
         ORDER BY position ASC, promoted_at ASC`,
        [item.session_id, "queued"],
      );
      const index = queued.findIndex((candidate) => candidate.id === item.id);
      if (index === -1) {
        throw new Error("Queue item not found.");
      }
      const swapIndex = direction === "up" ? index - 1 : index + 1;
      if (swapIndex < 0 || swapIndex >= queued.length) {
        return this.composeBootstrap(actor.id);
      }

      const current = queued[index];
      const other = queued[swapIndex];
      this.run(`UPDATE queue_items SET position = ? WHERE id = ?`, [other.position, current.id]);
      this.run(`UPDATE queue_items SET position = ? WHERE id = ?`, [current.position, other.id]);
      this.applyQueueOrdering(item.session_id, "manual");
      this.insertAudit(
        asUser(actor),
        item.session_id,
        "queue.reordered",
        "queue_item",
        item.id,
        `${actor.name} nudged the speaker queue ${direction}.`,
        { direction },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async startQueueItem(actorUserId: string, queueItemId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const item = this.requireQueueItem(queueItemId);
      const session = this.requireSession(item.session_id);
      const active = this.one<QueueItemRow>(
        `SELECT
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         FROM queue_items
         WHERE session_id = ? AND state = ?`,
        [item.session_id, "live"],
      );

      if (active && active.id !== item.id) {
        throw new Error("Advance the current live question before starting another.");
      }

      if (item.state === "done") {
        throw new Error("That queue item is already closed.");
      }

      const timestamp = iso();
      const liveEndsAt = iso(item.slot_seconds * 1000);
      this.run(
        `UPDATE queue_items
         SET state = ?, live_started_at = ?, live_ends_at = ?
         WHERE id = ?`,
        ["live", timestamp, liveEndsAt, item.id],
      );
      this.run(
        `UPDATE town_hall_sessions
         SET active_queue_item_id = ?, active_question_id = ?, updated_at = ?
         WHERE id = ?`,
        [item.id, item.question_id, timestamp, item.session_id],
      );
      this.run(
        `UPDATE questions
         SET status = ?, updated_at = ?
         WHERE id = ?`,
        ["live", timestamp, item.question_id],
      );

      this.applyQueueOrdering(item.session_id, readQueueRules(session.queue_rules_json).promoteMode);
      this.insertAudit(
        asUser(actor),
        item.session_id,
        "queue.started",
        "queue_item",
        item.id,
        `${actor.name} put the next question live on stage.`,
        { questionId: item.question_id },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async advanceQueue(actorUserId: string, sessionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const session = this.requireSession(sessionId);
      const active = this.one<QueueItemRow>(
        `SELECT
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         FROM queue_items
         WHERE session_id = ? AND state = ?
         ORDER BY position ASC`,
        [sessionId, "live"],
      );
      const timestamp = iso();

      if (active) {
        this.run(
          `UPDATE queue_items
           SET state = ?, live_ends_at = ?
           WHERE id = ?`,
          ["done", timestamp, active.id],
        );
        this.run(
          `UPDATE questions
           SET status = ?, updated_at = ?
           WHERE id = ?`,
          ["resolved", timestamp, active.question_id],
        );
      }

      const next = this.one<QueueItemRow>(
        `SELECT
           id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
         FROM queue_items
         WHERE session_id = ? AND state = ?
         ORDER BY position ASC`,
        [sessionId, "queued"],
      );

      if (next) {
        const liveEndsAt = iso(next.slot_seconds * 1000);
        this.run(
          `UPDATE queue_items
           SET state = ?, live_started_at = ?, live_ends_at = ?
           WHERE id = ?`,
          ["live", timestamp, liveEndsAt, next.id],
        );
        this.run(
          `UPDATE questions
           SET status = ?, updated_at = ?
           WHERE id = ?`,
          ["live", timestamp, next.question_id],
        );
        this.run(
          `UPDATE town_hall_sessions
           SET active_queue_item_id = ?, active_question_id = ?, updated_at = ?
           WHERE id = ?`,
          [next.id, next.question_id, timestamp, sessionId],
        );
      } else {
        this.run(
          `UPDATE town_hall_sessions
           SET active_queue_item_id = ?, active_question_id = ?, updated_at = ?
           WHERE id = ?`,
          [null, null, timestamp, sessionId],
        );
      }

      this.applyQueueOrdering(sessionId, readQueueRules(session.queue_rules_json).promoteMode);
      this.insertAudit(
        asUser(actor),
        sessionId,
        "queue.advanced",
        "session",
        sessionId,
        next ? `${actor.name} advanced the queue to the next question.` : `${actor.name} cleared the queue for now.`,
        {
          fromQuestionId: active?.question_id ?? null,
          toQuestionId: next?.question_id ?? null,
        },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  async resolveQuestion(actorUserId: string, questionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.finishQuestion(actorUserId, questionId, "resolved");
  }

  async archiveQuestion(actorUserId: string, questionId: string): Promise<BootstrapPayload> {
    await this.initialize();
    return this.finishQuestion(actorUserId, questionId, "archived");
  }

  private async finishQuestion(
    actorUserId: string,
    questionId: string,
    nextStatus: "resolved" | "archived",
  ): Promise<BootstrapPayload> {
    return this.withWrite(async () => {
      const actor = this.requireModeratorAccess(actorUserId);
      const root = this.resolveClusterRootQuestion(questionId);
      const session = this.requireSession(root.session_id);
      const timestamp = iso();

      this.run(
        `UPDATE questions
         SET status = ?, updated_at = ?
         WHERE session_id = ? AND cluster_id = ? AND merged_into_id IS NULL`,
        [nextStatus, timestamp, root.session_id, root.id],
      );
      this.run(
        `UPDATE queue_items
         SET state = ?, live_ends_at = COALESCE(live_ends_at, ?)
         WHERE session_id = ? AND question_id = ? AND state != ?`,
        ["done", timestamp, root.session_id, root.id, "done"],
      );

      if (session.active_question_id === root.id) {
        this.run(
          `UPDATE town_hall_sessions
           SET active_queue_item_id = ?, active_question_id = ?, updated_at = ?
           WHERE id = ?`,
          [null, null, timestamp, root.session_id],
        );
      }

      this.applyQueueOrdering(root.session_id, readQueueRules(session.queue_rules_json).promoteMode);
      this.insertAudit(
        asUser(actor),
        root.session_id,
        `question.${nextStatus}`,
        "question",
        root.id,
        nextStatus === "resolved"
          ? `${actor.name} marked a question cluster as answered on stage.`
          : `${actor.name} archived a question cluster from the live board.`,
        { status: nextStatus },
      );

      return this.composeBootstrap(actor.id);
    });
  }

  private async open(): Promise<void> {
    await fs.mkdir(DB_DIR, { recursive: true });

    const wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    let bytes: Uint8Array | undefined;
    try {
      bytes = await fs.readFile(DB_FILE);
    } catch {
      bytes = undefined;
    }

    this.db = new SQL.Database(bytes);
    this.run("PRAGMA foreign_keys = ON");
    this.run("PRAGMA journal_mode = MEMORY");
    this.run("PRAGMA synchronous = NORMAL");
    this.createSchema();

    if (this.scalar(`SELECT COUNT(*) AS value FROM users`, []) === 0) {
      this.seedDatabase();
      await this.persist();
    } else {
      await this.cleanupExpiredSessions();
    }
  }

  private createSchema(): void {
    this.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL,
        accent_color TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS town_hall_sessions (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        venue TEXT NOT NULL,
        organizer_id TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        speaker_id TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        ends_at TEXT NOT NULL,
        intake_opens_at TEXT NOT NULL,
        intake_closes_at TEXT NOT NULL,
        stage_notes TEXT NOT NULL,
        queue_rules_json TEXT NOT NULL,
        manual_intake_locked INTEGER NOT NULL DEFAULT 0,
        active_queue_item_id TEXT,
        active_question_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(organizer_id) REFERENCES users(id),
        FOREIGN KEY(moderator_id) REFERENCES users(id),
        FOREIGN KEY(speaker_id) REFERENCES users(id)
      );

      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_role TEXT NOT NULL,
        body TEXT NOT NULL,
        normalized_body TEXT NOT NULL,
        status TEXT NOT NULL,
        cluster_id TEXT NOT NULL,
        merged_into_id TEXT,
        moderator_note TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(session_id) REFERENCES town_hall_sessions(id) ON DELETE CASCADE,
        FOREIGN KEY(author_id) REFERENCES users(id)
      );

      CREATE TABLE IF NOT EXISTS question_votes (
        id TEXT PRIMARY KEY,
        question_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(question_id) REFERENCES questions(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE UNIQUE INDEX IF NOT EXISTS question_votes_unique_vote
      ON question_votes(question_id, user_id);

      CREATE TABLE IF NOT EXISTS queue_items (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        question_id TEXT NOT NULL UNIQUE,
        position INTEGER NOT NULL,
        state TEXT NOT NULL,
        promoted_by TEXT NOT NULL,
        promoted_at TEXT NOT NULL,
        live_started_at TEXT,
        live_ends_at TEXT,
        slot_seconds INTEGER NOT NULL,
        FOREIGN KEY(session_id) REFERENCES town_hall_sessions(id) ON DELETE CASCADE,
        FOREIGN KEY(question_id) REFERENCES questions(id) ON DELETE CASCADE,
        FOREIGN KEY(promoted_by) REFERENCES users(id)
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        kind TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS questions_session_idx ON questions(session_id, cluster_id, status);
      CREATE INDEX IF NOT EXISTS queue_items_session_idx ON queue_items(session_id, state, position);
      CREATE INDEX IF NOT EXISTS audit_events_session_idx ON audit_events(session_id, created_at);
    `);
  }

  private seedDatabase(): void {
    const createdAt = iso(hours(-36));
    const producer = this.seedUser("producer@obrera.local", "Asha Lin", "organizer", "Town Hall Producer", "#ff8c6b", createdAt);
    const moderator = this.seedUser("mod@obrera.local", "Jules Ortega", "moderator", "Community Moderator", "#59d8ff", createdAt);
    const speaker = this.seedUser("speaker@obrera.local", "Naima Cole", "speaker", "Platform GM", "#ffd36b", createdAt);
    const attendee = this.seedUser("attendee@obrera.local", "Devon Park", "attendee", "Member", "#b4ff80", createdAt);
    const attendeeTwo = this.seedUser("guest1@obrera.local", "Emi Salazar", "attendee", "Member", "#f499ff", createdAt);
    const attendeeThree = this.seedUser("guest2@obrera.local", "Theo Briggs", "attendee", "Member", "#ff9dd8", createdAt);

    const liveSessionId = randomUUID();
    const pastSessionId = randomUUID();
    const futureSessionId = randomUUID();
    const liveQueueRules: QueueRules = {
      slotSeconds: 240,
      maxQueueDepth: 6,
      intakeLockMinutes: 18,
      promoteMode: "ranked",
    };

    this.run(
      `INSERT INTO town_hall_sessions (
         id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
         starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
         queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        liveSessionId,
        "obrera-community-town-hall-065",
        "Obrera Community Town Hall",
        "Shipping week, billing durability, and speaker tooling",
        "Stage A / Colmena Stream",
        producer.id,
        moderator.id,
        speaker.id,
        iso(minutes(-42)),
        iso(minutes(108)),
        iso(hours(-6)),
        iso(minutes(74)),
        "Open with billing. Keep mic-drop postmortem tight. Speaker handoff gets a visual timer at 60 seconds.",
        JSON.stringify(liveQueueRules),
        0,
        null,
        null,
        createdAt,
        iso(minutes(-8)),
      ],
    );

    this.run(
      `INSERT INTO town_hall_sessions (
         id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
         starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
         queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pastSessionId,
        "obrera-office-hours-apr-22",
        "Obrera Office Hours",
        "Audio incident review and moderator load balancing",
        "Backstage Room",
        producer.id,
        moderator.id,
        speaker.id,
        iso(hours(-28)),
        iso(hours(-26)),
        iso(hours(-34)),
        iso(hours(-27)),
        "Past session archive for context and audit history.",
        JSON.stringify({
          slotSeconds: 180,
          maxQueueDepth: 5,
          intakeLockMinutes: 15,
          promoteMode: "manual",
        }),
        0,
        null,
        null,
        createdAt,
        iso(hours(-25)),
      ],
    );

    this.run(
      `INSERT INTO town_hall_sessions (
         id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
         starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
         queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        futureSessionId,
        "miccheck-speaker-rehearsal",
        "MicCheck Speaker Rehearsal",
        "Queue rehearsal and live-timer dry run",
        "Green Room B",
        producer.id,
        moderator.id,
        speaker.id,
        iso(hours(18)),
        iso(hours(20)),
        iso(hours(8)),
        iso(hours(19.5)),
        "Test the standby chime and keep the queue manual for rehearsal.",
        JSON.stringify({
          slotSeconds: 120,
          maxQueueDepth: 4,
          intakeLockMinutes: 10,
          promoteMode: "manual",
        }),
        0,
        null,
        null,
        createdAt,
        createdAt,
      ],
    );

    const qBilling = this.seedQuestion(
      liveSessionId,
      attendee,
      "Can we get a firm date for invoice exports in the new billing panel?",
      "queued",
      null,
      null,
      iso(minutes(-34)),
    );
    const qBillingDup = this.seedQuestion(
      liveSessionId,
      attendeeTwo,
      "Will invoice export include tax lines and CSV columns for finance ops?",
      "merged",
      qBilling.id,
      qBilling.id,
      iso(minutes(-31)),
      "Merged under billing export thread during moderator prep.",
    );
    const qAudio = this.seedQuestion(
      liveSessionId,
      attendeeThree,
      "What changed after the audio drop during Obrera Office Hours last Thursday?",
      "live",
      null,
      null,
      iso(minutes(-27)),
    );
    const qAudioDup = this.seedQuestion(
      liveSessionId,
      attendee,
      "Why did the mic cut out in office hours last week and what is fixed now?",
      "merged",
      qAudio.id,
      qAudio.id,
      iso(minutes(-24)),
      "Merged into audio incident cluster.",
    );
    const qBurnout = this.seedQuestion(
      liveSessionId,
      attendee,
      "How are you preventing moderator burnout during the nightly launches?",
      "open",
      null,
      null,
      iso(minutes(-22)),
    );
    const qTimer = this.seedQuestion(
      liveSessionId,
      attendeeTwo,
      "Can speakers see a private timer before they go live on stage?",
      "queued",
      null,
      null,
      iso(minutes(-19)),
    );
    const qMeetup = this.seedQuestion(
      liveSessionId,
      attendeeThree,
      "Can we flag local meetup questions without burying remote attendees?",
      "open",
      null,
      null,
      iso(minutes(-16)),
    );
    const qMeetupDup = this.seedQuestion(
      liveSessionId,
      attendeeTwo,
      "Could SF meetup questions get a separate marker so remote viewers still see the main queue?",
      "open",
      qMeetup.id,
      null,
      iso(minutes(-13)),
      "Auto-clustered with local meetup tagging question.",
    );
    const qTranscript = this.seedQuestion(
      liveSessionId,
      attendee,
      "Will there be a replay transcript after every town hall?",
      "resolved",
      null,
      null,
      iso(minutes(-55)),
    );

    const qPast = this.seedQuestion(
      pastSessionId,
      attendeeTwo,
      "Can office hours publish audio checks before the stream opens?",
      "resolved",
      null,
      null,
      iso(hours(-27.5)),
    );
    const qPastArchive = this.seedQuestion(
      pastSessionId,
      attendeeThree,
      "Could there be a separate backstage thread for moderator-only notes?",
      "archived",
      null,
      null,
      iso(hours(-27.2)),
    );
    void qPastArchive;

    this.seedVote(qBilling.id, attendeeTwo.id, iso(minutes(-29)));
    this.seedVote(qBilling.id, attendeeThree.id, iso(minutes(-28)));
    this.seedVote(qBillingDup.id, attendee.id, iso(minutes(-27.5)));
    this.seedVote(qAudio.id, attendee.id, iso(minutes(-25)));
    this.seedVote(qAudio.id, attendeeTwo.id, iso(minutes(-24.5)));
    this.seedVote(qBurnout.id, attendeeTwo.id, iso(minutes(-20)));
    this.seedVote(qTimer.id, attendeeThree.id, iso(minutes(-18)));
    this.seedVote(qMeetup.id, attendee.id, iso(minutes(-14)));
    this.seedVote(qMeetupDup.id, attendeeThree.id, iso(minutes(-12)));
    this.seedVote(qTranscript.id, attendeeTwo.id, iso(minutes(-50)));
    this.seedVote(qPast.id, attendee.id, iso(hours(-27.4)));

    const liveQueueItem = this.seedQueueItem(
      liveSessionId,
      qAudio.id,
      1,
      "live",
      moderator.id,
      iso(minutes(-2)),
      iso(minutes(2)),
      240,
    );
    const queuedBilling = this.seedQueueItem(
      liveSessionId,
      qBilling.id,
      2,
      "queued",
      moderator.id,
      iso(minutes(-17)),
      null,
      240,
    );
    const queuedTimer = this.seedQueueItem(
      liveSessionId,
      qTimer.id,
      3,
      "queued",
      moderator.id,
      iso(minutes(-11)),
      null,
      240,
    );

    this.run(
      `UPDATE town_hall_sessions
       SET active_queue_item_id = ?, active_question_id = ?
       WHERE id = ?`,
      [liveQueueItem.id, qAudio.id, liveSessionId],
    );

    this.seedAudit(asUser(producer), liveSessionId, "session.seeded", "session", liveSessionId, "Asha staged the live Obrera town hall with ranked queue rules.", {});
    this.seedAudit(asUser(moderator), liveSessionId, "question.merged", "question", qBillingDup.id, "Jules merged billing duplicates before the session opened.", {
      targetQuestionId: qBilling.id,
    });
    this.seedAudit(asUser(moderator), liveSessionId, "queue.promoted", "question", qAudio.id, "Jules promoted the audio incident question into the opening slot.", {});
    this.seedAudit(asUser(moderator), liveSessionId, "queue.started", "queue_item", liveQueueItem.id, "The audio incident question is currently live on stage.", {});
    this.seedAudit(asUser(speaker), liveSessionId, "speaker.note", "session", liveSessionId, "Naima confirmed the billing answer can land inside a three-minute slot.", {});
    this.seedAudit(asUser(attendee), liveSessionId, "question.submitted", "question", qBurnout.id, "Devon added a moderator wellness question to the board.", {});
    this.seedAudit(asUser(attendeeTwo), liveSessionId, "question.submitted", "question", qTimer.id, "Emi asked for a private speaker timer preview.", {});
    this.seedAudit(asUser(moderator), pastSessionId, "question.resolved", "question", qPast.id, "Past office-hours audio checklist question was resolved on stream.", {});

    void queuedBilling;
    void queuedTimer;
  }

  private seedUser(
    username: string,
    name: string,
    role: UserRole,
    title: string,
    accentColor: string,
    createdAt: string,
  ): UserRow {
    const password = buildPasswordRecord(SEED_PASSWORD);
    const row: UserRow = {
      id: randomUUID(),
      username,
      name,
      role,
      title,
      accent_color: accentColor,
      password_hash: password.hash,
      password_salt: password.salt,
      created_at: createdAt,
    };
    this.run(
      `INSERT INTO users (
         id, username, name, role, title, accent_color, password_hash, password_salt, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.username,
        row.name,
        row.role,
        row.title,
        row.accent_color,
        row.password_hash,
        row.password_salt,
        row.created_at,
      ],
    );
    return row;
  }

  private seedQuestion(
    sessionId: string,
    actor: UserRow,
    body: string,
    status: QuestionStatus,
    clusterId: string | null,
    mergedIntoId: string | null,
    createdAt: string,
    moderatorNote = "",
  ): QuestionRow {
    const id = randomUUID();
    const row: QuestionRow = {
      id,
      session_id: sessionId,
      author_id: actor.id,
      author_name: actor.name,
      author_role: actor.role,
      body,
      normalized_body: normalizeText(body),
      status,
      cluster_id: clusterId ?? id,
      merged_into_id: mergedIntoId,
      moderator_note: moderatorNote,
      created_at: createdAt,
      updated_at: createdAt,
    };
    this.run(
      `INSERT INTO questions (
         id, session_id, author_id, author_name, author_role, body, normalized_body,
         status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.session_id,
        row.author_id,
        row.author_name,
        row.author_role,
        row.body,
        row.normalized_body,
        row.status,
        row.cluster_id,
        row.merged_into_id,
        row.moderator_note,
        row.created_at,
        row.updated_at,
      ],
    );
    return row;
  }

  private seedVote(questionId: string, userId: string, createdAt: string): void {
    this.run(
      `INSERT INTO question_votes (id, question_id, user_id, created_at)
       VALUES (?, ?, ?, ?)`,
      [randomUUID(), questionId, userId, createdAt],
    );
  }

  private seedQueueItem(
    sessionId: string,
    questionId: string,
    position: number,
    state: QueueItemState,
    promotedBy: string,
    promotedAt: string,
    liveEndsAt: string | null,
    slotSeconds: number,
  ): QueueItemRow {
    const row: QueueItemRow = {
      id: randomUUID(),
      session_id: sessionId,
      question_id: questionId,
      position,
      state,
      promoted_by: promotedBy,
      promoted_at: promotedAt,
      live_started_at: state === "live" ? promotedAt : null,
      live_ends_at: liveEndsAt,
      slot_seconds: slotSeconds,
    };
    this.run(
      `INSERT INTO queue_items (
         id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.session_id,
        row.question_id,
        row.position,
        row.state,
        row.promoted_by,
        row.promoted_at,
        row.live_started_at,
        row.live_ends_at,
        row.slot_seconds,
      ],
    );
    return row;
  }

  private seedAudit(
    actor: AppUser,
    sessionId: string | null,
    kind: string,
    entityType: string,
    entityId: string,
    message: string,
    metadata: Record<string, unknown>,
  ): void {
    this.run(
      `INSERT INTO audit_events (
         id, session_id, actor_name, actor_role, kind, entity_type, entity_id, message, created_at, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), sessionId, actor.name, actor.role, kind, entityType, entityId, message, iso(), JSON.stringify(metadata)],
    );
  }

  private cleanSessionInput(input: SessionInput) {
    const title = input.title.trim();
    if (!title) {
      throw new Error("Session title is required.");
    }
    const topic = input.topic.trim() || "Town hall priorities";
    const venue = input.venue.trim() || "Main stage";
    const startsAt = parseDate(input.startsAt, "Session start");
    const endsAt = parseDate(input.endsAt, "Session end");
    const intakeOpensAt = parseDate(input.intakeOpensAt, "Intake open");
    const intakeClosesAt = parseDate(input.intakeClosesAt, "Intake close");
    if (new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
      throw new Error("Session end must be after the start time.");
    }
    if (new Date(intakeClosesAt).getTime() > new Date(endsAt).getTime()) {
      throw new Error("Intake close must be inside the session window.");
    }
    if (new Date(intakeOpensAt).getTime() > new Date(intakeClosesAt).getTime()) {
      throw new Error("Intake open must be before intake close.");
    }
    const moderator = this.requireUser(input.moderatorId);
    const speaker = this.requireUser(input.speakerId);
    if (!(moderator.role === "moderator" || moderator.role === "organizer")) {
      throw new Error("Choose a moderator account for the session.");
    }
    if (speaker.role !== "speaker") {
      throw new Error("Choose a speaker account for the session.");
    }
    return {
      title,
      topic,
      venue,
      startsAt,
      endsAt,
      intakeOpensAt,
      intakeClosesAt,
      stageNotes: input.stageNotes.trim(),
      moderatorId: moderator.id,
      speakerId: speaker.id,
      queueRules: sanitizeQueueRules(input.queueRules),
      manualIntakeLocked: Boolean(input.manualIntakeLocked),
    };
  }

  private composeBootstrap(userId: string): BootstrapPayload {
    const currentUserRow = this.requireUser(userId);
    const users = this.all<UserRow>(
      `SELECT id, username, name, role, title, accent_color, password_hash, password_salt, created_at
       FROM users
       ORDER BY CASE role
         WHEN 'organizer' THEN 0
         WHEN 'moderator' THEN 1
         WHEN 'speaker' THEN 2
         ELSE 3
       END, name ASC`,
    ).map(asUser);

    const sessionRows = this.all<TownHallSessionRow>(
      `SELECT
         id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
         starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
         queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id, created_at, updated_at
       FROM town_hall_sessions`,
    );
    const questionRows = this.all<QuestionRow>(
      `SELECT
         id, session_id, author_id, author_name, author_role, body, normalized_body,
         status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
       FROM questions`,
    );
    const voteRows = this.all<VoteRow>(
      `SELECT id, question_id, user_id, created_at
       FROM question_votes`,
    );
    const queueRows = this.all<QueueItemRow>(
      `SELECT
         id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
       FROM queue_items
       WHERE state != ?
       ORDER BY session_id ASC, position ASC`,
      ["done"],
    );
    const auditRows = this.all<AuditRow>(
      `SELECT
         id, session_id, actor_name, actor_role, kind, entity_type, entity_id, message, created_at, metadata_json
       FROM audit_events
       ORDER BY created_at DESC
       LIMIT 40`,
    );

    const usersById = new Map(
      this.all<UserRow>(
        `SELECT id, username, name, role, title, accent_color, password_hash, password_salt, created_at
         FROM users`,
      ).map((row) => [row.id, row]),
    );
    const questionsById = new Map(questionRows.map((row) => [row.id, row]));
    const votesByQuestion = new Map<string, VoteRow[]>();
    voteRows.forEach((vote) => {
      const list = votesByQuestion.get(vote.question_id) ?? [];
      list.push(vote);
      votesByQuestion.set(vote.question_id, list);
    });

    const clustersByRoot = new Map<string, QuestionRow[]>();
    questionRows.forEach((row) => {
      const list = clustersByRoot.get(row.cluster_id) ?? [];
      list.push(row);
      clustersByRoot.set(row.cluster_id, list);
    });

    const queueByQuestionId = new Map<string, QueueItemRow>();
    queueRows.forEach((row) => {
      queueByQuestionId.set(row.question_id, row);
    });

    const rootQuestions = questionRows.filter((row) => row.id === row.cluster_id && row.merged_into_id === null);
    const rootMetrics = new Map<
      string,
      {
        voteCount: number;
        duplicateCount: number;
        sortScore: number;
      }
    >();

    rootQuestions.forEach((row) => {
      const clusterRows = clustersByRoot.get(row.id) ?? [row];
      const clusterVoteCount = clusterRows.reduce((sum, member) => sum + (votesByQuestion.get(member.id)?.length ?? 0), 0);
      const duplicateCount = Math.max(0, clusterRows.length - 1);
      rootMetrics.set(row.id, {
        voteCount: clusterVoteCount,
        duplicateCount,
        sortScore: sortScore(clusterVoteCount, duplicateCount, row.created_at, row.status),
      });
    });

    const questionRecords = rootQuestions
      .map<QuestionRecord>((row) => {
        const clusterRows = (clustersByRoot.get(row.id) ?? [row]).sort(
          (left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime(),
        );
        const queueItem = queueByQuestionId.get(row.id);
        const clusterVoteCount = clusterRows.reduce((sum, member) => sum + (votesByQuestion.get(member.id)?.length ?? 0), 0);
        const hasVoted = clusterRows.some((member) =>
          (votesByQuestion.get(member.id) ?? []).some((vote) => vote.user_id === currentUserRow.id),
        );
        const duplicateCount = Math.max(0, clusterRows.length - 1);
        const duplicateSnippets = clusterRows
          .filter((member) => member.id !== row.id)
          .slice(0, 3)
          .map((member) => member.body);
        const clusterMembers = clusterRows
          .filter((member) => member.id !== row.id)
          .map<ClusterMember>((member) => ({
            id: member.id,
            body: member.body,
            authorName: member.author_name,
            authorRole: member.author_role,
            createdAt: member.created_at,
            status: member.status,
            mergedIntoId: member.merged_into_id,
            hasVoted: (votesByQuestion.get(member.id) ?? []).some((vote) => vote.user_id === currentUserRow.id),
          }));
        const possibleDuplicates = rootQuestions
          .filter((candidate) => candidate.session_id === row.session_id && candidate.id !== row.id)
          .map((candidate) => ({
            candidate,
            score: this.maxClusterSimilarity(row.body, clustersByRoot.get(candidate.id) ?? [candidate]),
          }))
          .filter((entry) => entry.score >= 0.38)
          .sort((left, right) => right.score - left.score)
          .slice(0, 3)
          .map<DuplicateSuggestion>((entry) => ({
            questionId: entry.candidate.id,
            clusterRootId: entry.candidate.id,
            body: entry.candidate.body,
            similarity: Number(entry.score.toFixed(2)),
            voteCount: rootMetrics.get(entry.candidate.id)?.voteCount ?? 0,
            duplicateCount: rootMetrics.get(entry.candidate.id)?.duplicateCount ?? 0,
            authorName: entry.candidate.author_name,
            status: entry.candidate.status,
          }));

        return {
          id: row.id,
          sessionId: row.session_id,
          body: row.body,
          authorName: row.author_name,
          authorRole: row.author_role,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          status: row.status,
          voteCount: votesByQuestion.get(row.id)?.length ?? 0,
          clusterVoteCount,
          duplicateCount,
          sortScore: rootMetrics.get(row.id)?.sortScore ?? 0,
          clusterRootId: row.id,
          mergedIntoId: row.merged_into_id,
          queuePosition: queueItem?.position ?? null,
          hasVoted,
          isMine: row.author_id === currentUserRow.id,
          isClusterLead: true,
          moderatorNote: row.moderator_note,
          duplicateSnippets,
          clusterMembers,
          possibleDuplicates,
        };
      })
      .sort((left, right) => {
        if (left.sessionId !== right.sessionId) {
          return left.sessionId.localeCompare(right.sessionId);
        }
        if (left.status !== right.status) {
          const statusRank: Record<QuestionStatus, number> = {
            live: 0,
            queued: 1,
            open: 2,
            resolved: 3,
            archived: 4,
            merged: 5,
          };
          return statusRank[left.status] - statusRank[right.status];
        }
        if (right.sortScore !== left.sortScore) {
          return right.sortScore - left.sortScore;
        }
        return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
      });

    const queue = queueRows
      .map<QueueItemRecord>((row) => {
        const question = questionsById.get(row.question_id);
        if (!question) {
          throw new Error("Queue item references a missing question.");
        }
        const metrics = rootMetrics.get(question.cluster_id === question.id ? question.id : question.cluster_id);
        return {
          id: row.id,
          sessionId: row.session_id,
          questionId: row.question_id,
          position: row.position,
          state: row.state,
          slotSeconds: row.slot_seconds,
          promotedAt: row.promoted_at,
          liveStartedAt: row.live_started_at,
          liveEndsAt: row.live_ends_at,
          questionBody: question.body,
          authorName: question.author_name,
          voteCount: metrics?.voteCount ?? 0,
          duplicateCount: metrics?.duplicateCount ?? 0,
        };
      })
      .sort((left, right) => left.position - right.position);

    const sessions = sessionRows
      .map<SessionRecord>((row) => {
        const status = intakeStatus(row);
        const lifecycle = status.lifecycle;
        const clusterRoots = rootQuestions.filter((question) => question.session_id === row.id);
        const clusterRows = questionRows.filter((question) => question.session_id === row.id);
        const sessionVoteCount = clusterRows.reduce((sum, question) => sum + (votesByQuestion.get(question.id)?.length ?? 0), 0);
        const participants = new Set<string>();
        clusterRows.forEach((question) => {
          participants.add(question.author_id);
          (votesByQuestion.get(question.id) ?? []).forEach((vote) => participants.add(vote.user_id));
        });
        const organizerName = usersById.get(row.organizer_id)?.name ?? "Organizer";
        const moderatorName = usersById.get(row.moderator_id)?.name ?? "Moderator";
        const speakerName = usersById.get(row.speaker_id)?.name ?? "Speaker";
        return {
          id: row.id,
          slug: row.slug,
          title: row.title,
          topic: row.topic,
          venue: row.venue,
          startsAt: row.starts_at,
          endsAt: row.ends_at,
          intakeOpensAt: row.intake_opens_at,
          intakeClosesAt: row.intake_closes_at,
          stageNotes: row.stage_notes,
          queueRules: readQueueRules(row.queue_rules_json),
          manualIntakeLocked: toBoolean(row.manual_intake_locked),
          organizerName,
          moderatorName,
          speakerName,
          lifecycle,
          stateLabel: lifecycleLabel(lifecycle),
          intakeOpen: status.intakeOpen,
          intakeMessage: status.intakeMessage,
          sessionCountdownLabel: countdownLabel(row, lifecycle),
          timeRemainingMs:
            lifecycle === "scheduled"
              ? Math.max(0, new Date(row.starts_at).getTime() - Date.now())
              : Math.max(0, new Date(row.ends_at).getTime() - Date.now()),
          audienceCount: participants.size,
          questionCount: clusterRows.length,
          queuedCount: queueRows.filter((item) => item.session_id === row.id && item.state !== "done").length,
          resolvedCount: clusterRoots.filter((question) => question.status === "resolved").length,
          totalVotes: sessionVoteCount,
          activeQueueItemId: row.active_queue_item_id,
          activeQuestionId: row.active_question_id,
        };
      })
      .sort((left, right) => {
        const lifecycleDelta = sessionOrder(left.lifecycle) - sessionOrder(right.lifecycle);
        if (lifecycleDelta !== 0) {
          return lifecycleDelta;
        }
        return new Date(left.startsAt).getTime() - new Date(right.startsAt).getTime();
      });

    const selectedSessionId =
      sessions.find((session) => session.lifecycle === "live")?.id ??
      sessions.find((session) => session.lifecycle === "scheduled")?.id ??
      sessions[0]?.id ??
      "";

    const events = auditRows.map<TimelineEvent>((row) => ({
      id: row.id,
      sessionId: row.session_id ?? "",
      actorName: row.actor_name,
      actorRole: row.actor_role,
      kind: row.kind,
      message: row.message,
      createdAt: row.created_at,
    }));

    return {
      currentUser: asUser(currentUserRow),
      users,
      sessions,
      questions: questionRecords,
      queue,
      events,
      selectedSessionId,
    };
  }

  private findSuggestions(sessionId: string, draft: string): DuplicateSuggestion[] {
    const normalized = normalizeText(draft);
    if (normalized.length < 8) {
      return [];
    }
    const questionRows = this.all<QuestionRow>(
      `SELECT
         id, session_id, author_id, author_name, author_role, body, normalized_body,
         status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
       FROM questions
       WHERE session_id = ?`,
      [sessionId],
    );
    const rootQuestions = questionRows.filter(
      (row) => row.id === row.cluster_id && row.merged_into_id === null && row.status !== "archived",
    );
    const clusterRows = new Map<string, QuestionRow[]>();
    questionRows.forEach((row) => {
      const list = clusterRows.get(row.cluster_id) ?? [];
      list.push(row);
      clusterRows.set(row.cluster_id, list);
    });

    return rootQuestions
      .map((root) => {
        const score = this.maxClusterSimilarity(draft, clusterRows.get(root.id) ?? [root]);
        const duplicateCount = Math.max(0, (clusterRows.get(root.id)?.length ?? 1) - 1);
        const voteCount = this.scalar(
          `SELECT COUNT(*) AS value
           FROM question_votes
           WHERE question_id IN (${(clusterRows.get(root.id) ?? [root]).map(() => "?").join(",")})`,
          (clusterRows.get(root.id) ?? [root]).map((row) => row.id),
        );
        return {
          questionId: root.id,
          clusterRootId: root.id,
          body: root.body,
          similarity: Number(score.toFixed(2)),
          voteCount,
          duplicateCount,
          authorName: root.author_name,
          status: root.status,
        };
      })
      .filter((entry) => entry.similarity >= 0.28)
      .sort((left, right) => right.similarity - left.similarity || right.voteCount - left.voteCount)
      .slice(0, 3);
  }

  private maxClusterSimilarity(draft: string, clusterRows: QuestionRow[]): number {
    return clusterRows.reduce((best, row) => Math.max(best, similarity(draft, row.body)), 0);
  }

  private applyQueueOrdering(sessionId: string, mode: QueueRules["promoteMode"]): void {
    const live = this.one<QueueItemRow>(
      `SELECT
         id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
       FROM queue_items
       WHERE session_id = ? AND state = ?
       ORDER BY position ASC`,
      [sessionId, "live"],
    );

    const queued = this.all<QueueItemRow>(
      `SELECT
         id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
       FROM queue_items
       WHERE session_id = ? AND state = ?
       ORDER BY position ASC, promoted_at ASC`,
      [sessionId, "queued"],
    );

    let orderedQueued = [...queued];
    if (mode === "ranked") {
      const scoreMap = this.queueScoreMap(sessionId);
      orderedQueued = orderedQueued.sort((left, right) => {
        const rightScore = scoreMap.get(right.question_id) ?? 0;
        const leftScore = scoreMap.get(left.question_id) ?? 0;
        if (rightScore !== leftScore) {
          return rightScore - leftScore;
        }
        return new Date(left.promoted_at).getTime() - new Date(right.promoted_at).getTime();
      });
    }

    let position = 1;
    if (live) {
      this.run(`UPDATE queue_items SET position = ? WHERE id = ?`, [position, live.id]);
      position += 1;
    }
    orderedQueued.forEach((row) => {
      this.run(`UPDATE queue_items SET position = ? WHERE id = ?`, [position, row.id]);
      position += 1;
    });
  }

  private queueScoreMap(sessionId: string): Map<string, number> {
    const questionRows = this.all<QuestionRow>(
      `SELECT
         id, session_id, author_id, author_name, author_role, body, normalized_body,
         status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
       FROM questions
       WHERE session_id = ?`,
      [sessionId],
    );
    const rootQuestions = questionRows.filter((row) => row.id === row.cluster_id && row.merged_into_id === null);
    const clusters = new Map<string, QuestionRow[]>();
    questionRows.forEach((row) => {
      const list = clusters.get(row.cluster_id) ?? [];
      list.push(row);
      clusters.set(row.cluster_id, list);
    });
    const map = new Map<string, number>();
    rootQuestions.forEach((root) => {
      const votes = (clusters.get(root.id) ?? [root]).reduce(
        (sum, row) =>
          sum +
          this.scalar(
            `SELECT COUNT(*) AS value
             FROM question_votes
             WHERE question_id = ?`,
            [row.id],
          ),
        0,
      );
      const duplicates = Math.max(0, (clusters.get(root.id)?.length ?? 1) - 1);
      map.set(root.id, sortScore(votes, duplicates, root.created_at, root.status));
    });
    return map;
  }

  private requireUser(userId: string): UserRow {
    const user = this.one<UserRow>(
      `SELECT id, username, name, role, title, accent_color, password_hash, password_salt, created_at
       FROM users
       WHERE id = ?`,
      [userId],
    );
    if (!user) {
      throw new Error("User not found.");
    }
    return user;
  }

  private requireOrganizer(userId: string): UserRow {
    const user = this.requireUser(userId);
    if (user.role !== "organizer") {
      throw new Error("Organizer access is required for session controls.");
    }
    return user;
  }

  private requireModeratorAccess(userId: string): UserRow {
    const user = this.requireUser(userId);
    if (!(user.role === "moderator" || user.role === "organizer")) {
      throw new Error("Moderator access is required for queue and moderation actions.");
    }
    return user;
  }

  private requireSession(sessionId: string): TownHallSessionRow {
    const session = this.one<TownHallSessionRow>(
      `SELECT
         id, slug, title, topic, venue, organizer_id, moderator_id, speaker_id,
         starts_at, ends_at, intake_opens_at, intake_closes_at, stage_notes,
         queue_rules_json, manual_intake_locked, active_queue_item_id, active_question_id, created_at, updated_at
       FROM town_hall_sessions
       WHERE id = ?`,
      [sessionId],
    );
    if (!session) {
      throw new Error("Session not found.");
    }
    return session;
  }

  private requireQuestion(questionId: string): QuestionRow {
    const question = this.one<QuestionRow>(
      `SELECT
         id, session_id, author_id, author_name, author_role, body, normalized_body,
         status, cluster_id, merged_into_id, moderator_note, created_at, updated_at
       FROM questions
       WHERE id = ?`,
      [questionId],
    );
    if (!question) {
      throw new Error("Question not found.");
    }
    return question;
  }

  private resolveClusterRootQuestion(questionId: string): QuestionRow {
    const question = this.requireQuestion(questionId);
    const rootId = question.cluster_id;
    return this.requireQuestion(rootId);
  }

  private requireQueueItem(queueItemId: string): QueueItemRow {
    const item = this.one<QueueItemRow>(
      `SELECT
         id, session_id, question_id, position, state, promoted_by, promoted_at, live_started_at, live_ends_at, slot_seconds
       FROM queue_items
       WHERE id = ?`,
      [queueItemId],
    );
    if (!item) {
      throw new Error("Queue item not found.");
    }
    return item;
  }

  private insertAudit(
    actor: AppUser,
    sessionId: string | null,
    kind: string,
    entityType: string,
    entityId: string,
    message: string,
    metadata: Record<string, unknown>,
  ): void {
    this.run(
      `INSERT INTO audit_events (
         id, session_id, actor_name, actor_role, kind, entity_type, entity_id, message, created_at, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), sessionId, actor.name, actor.role, kind, entityType, entityId, message, iso(), JSON.stringify(metadata)],
    );
  }

  private async cleanupExpiredSessions(): Promise<void> {
    await this.withWrite(async () => {
      this.run(`DELETE FROM auth_sessions WHERE expires_at <= ?`, [iso()]);
    });
  }

  private exec(sql: string): QueryExecResult[] {
    return this.database.exec(sql);
  }

  private run(sql: string, params?: BindParams): void {
    this.database.run(sql, params);
  }

  private all<T>(sql: string, params?: BindParams): T[] {
    const statement = this.database.prepare(sql, params);
    const rows: T[] = [];
    try {
      while (statement.step()) {
        rows.push(statement.getAsObject() as T);
      }
    } finally {
      statement.free();
    }
    return rows;
  }

  private one<T>(sql: string, params?: BindParams): T | null {
    return this.all<T>(sql, params)[0] ?? null;
  }

  private scalar(sql: string, params?: BindParams): number {
    const row = this.one<Record<string, SqlValue>>(sql, params);
    if (!row) {
      return 0;
    }
    const first = Object.values(row)[0];
    return toNumber(first);
  }

  private get database(): Database {
    if (!this.db) {
      throw new Error("Database not initialized.");
    }
    return this.db;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(DB_DIR, { recursive: true });
    await fs.writeFile(DB_FILE, this.database.export());
  }

  private async withWrite<T>(action: () => T | Promise<T>): Promise<T> {
    let result!: T;
    let caught: unknown;

    const pending = this.writeQueue.then(async () => {
      try {
        result = await action();
        await this.persist();
      } catch (error) {
        caught = error;
      }
    });

    this.writeQueue = pending.then(
      () => undefined,
      () => undefined,
    );

    await pending;

    if (caught) {
      throw caught;
    }

    return result;
  }
}
