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

export const SEEDED_ACCOUNTS = [
  { username: "producer@obrera.local", role: "organizer", label: "Organizer" },
  { username: "mod@obrera.local", role: "moderator", label: "Moderator" },
  { username: "speaker@obrera.local", role: "speaker", label: "Speaker" },
  { username: "attendee@obrera.local", role: "attendee", label: "Attendee" },
] as const;

