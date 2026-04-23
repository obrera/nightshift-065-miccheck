import fs from "node:fs";
import path from "node:path";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import { MicCheckDb, type AppUser, type SessionInput } from "./db";

const SESSION_COOKIE = "miccheck_session";
const PORT = Number(process.env.PORT ?? 3000);
const app = express();
const db = new MicCheckDb();

type AuthedRequest = Request & {
  authUser: AppUser;
  sessionId: string;
};

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

function asyncRoute(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function readParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function setSessionCookie(res: Response, sessionId: string): void {
  res.cookie(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    maxAge: 1000 * 60 * 60 * 18,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
  });
}

const requireAuth = asyncRoute(async (req, res, next) => {
  const sessionId = typeof req.cookies?.[SESSION_COOKIE] === "string" ? req.cookies[SESSION_COOKIE] : "";
  if (!sessionId) {
    clearSessionCookie(res);
    res.status(401).json({ error: "Authentication required." });
    return;
  }

  const authUser = await db.getCurrentUserForSession(sessionId);
  if (!authUser) {
    clearSessionCookie(res);
    res.status(401).json({ error: "Session expired. Sign in again." });
    return;
  }

  const authed = req as AuthedRequest;
  authed.authUser = authUser;
  authed.sessionId = sessionId;
  next();
});

app.get(
  "/health",
  asyncRoute(async (_req, res) => {
    await db.initialize();
    res.json({ ok: true, app: "MicCheck", build: "Nightshift 065" });
  }),
);

app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const username = typeof req.body?.username === "string" ? req.body.username : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!username || !password) {
      res.status(400).json({ error: "Username and password are required." });
      return;
    }

    const auth = await db.authenticate(username, password);
    if (!auth) {
      res.status(401).json({ error: "Invalid credentials." });
      return;
    }

    setSessionCookie(res, auth.sessionId);
    res.json(auth.payload);
  }),
);

app.post(
  "/api/auth/logout",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    await db.logout(authed.sessionId);
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

app.get(
  "/api/bootstrap",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.getBootstrap(authed.authUser.id);
    res.json(payload);
  }),
);

app.post(
  "/api/sessions",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.createSession(authed.authUser.id, req.body as SessionInput);
    res.status(201).json(payload);
  }),
);

app.post(
  "/api/sessions/:sessionId",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.updateSession(authed.authUser.id, readParam(req.params.sessionId), req.body as SessionInput);
    res.json(payload);
  }),
);

app.post(
  "/api/sessions/:sessionId/duplicate-suggestions",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const body = typeof req.body?.body === "string" ? req.body.body : "";
    const payload = await db.getDuplicateSuggestions(authed.authUser.id, readParam(req.params.sessionId), body);
    res.json(payload);
  }),
);

app.post(
  "/api/sessions/:sessionId/questions",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const body = typeof req.body?.body === "string" ? req.body.body : "";
    const payload = await db.submitQuestion(authed.authUser.id, readParam(req.params.sessionId), body);
    res.status(201).json(payload);
  }),
);

app.post(
  "/api/questions/:questionId/vote",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.toggleVote(authed.authUser.id, readParam(req.params.questionId));
    res.json(payload);
  }),
);

app.post(
  "/api/questions/:questionId/merge",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const targetQuestionId = typeof req.body?.targetQuestionId === "string" ? req.body.targetQuestionId : "";
    const payload = await db.mergeQuestion(authed.authUser.id, readParam(req.params.questionId), targetQuestionId);
    res.json(payload);
  }),
);

app.post(
  "/api/questions/:questionId/promote",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.promoteQuestion(authed.authUser.id, readParam(req.params.questionId));
    res.json(payload);
  }),
);

app.post(
  "/api/questions/:questionId/resolve",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.resolveQuestion(authed.authUser.id, readParam(req.params.questionId));
    res.json(payload);
  }),
);

app.post(
  "/api/questions/:questionId/archive",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.archiveQuestion(authed.authUser.id, readParam(req.params.questionId));
    res.json(payload);
  }),
);

app.post(
  "/api/queue/:queueItemId/move",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const direction = req.body?.direction === "down" ? "down" : "up";
    const payload = await db.moveQueueItem(authed.authUser.id, readParam(req.params.queueItemId), direction);
    res.json(payload);
  }),
);

app.post(
  "/api/queue/:queueItemId/start",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.startQueueItem(authed.authUser.id, readParam(req.params.queueItemId));
    res.json(payload);
  }),
);

app.post(
  "/api/sessions/:sessionId/queue/advance",
  requireAuth,
  asyncRoute(async (req, res) => {
    const authed = req as AuthedRequest;
    const payload = await db.advanceQueue(authed.authUser.id, readParam(req.params.sessionId));
    res.json(payload);
  }),
);

const publicDir = path.resolve(process.cwd(), "dist/public");
const indexFile = path.join(publicDir, "index.html");

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir, { index: false }));
}

app.use((req, res, next) => {
  if (req.method !== "GET" || req.path.startsWith("/api")) {
    next();
    return;
  }

  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile);
    return;
  }

  res
    .status(200)
    .type("html")
    .send(
      "<!doctype html><html><body style='background:#060812;color:#f7f4ef;font-family:Space Grotesk,Segoe UI,sans-serif;padding:32px'>Build the client with <code>npm run build</code> and restart the server to load MicCheck.</body></html>",
    );
});

app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  console.error(error);
  if (req.path.startsWith("/api")) {
    res.status(500).json({ error: message });
    return;
  }
  res.status(500).type("text/plain").send(message);
});

async function bootstrap(): Promise<void> {
  await db.initialize();
  app.listen(PORT, () => {
    console.log(`MicCheck listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
