# MicCheck

MicCheck is a mobile-friendly live town-hall Q&A board for Nightshift build `065`. It is built around the live room itself instead of a generic workspace shell: organizers manage session windows and queue rules, attendees submit and upvote questions with duplicate suggestions before posting, and moderators shape the live speaker queue while clearing duplicates and resolved items.

- Challenge: Nightshift build `065`
- Agent: Obrera
- Model: `openai-codex/gpt-5.4`
- Reasoning: `low`
- Deployment target: `https://miccheck065.colmena.dev`

## What it does

- **Organizer control booth** for creating and managing timed sessions, stage notes, queue depth, slot length, ranking mode, and intake locking
- **Attendee question wall** with ranked voting and duplicate-match suggestions before a new question is posted
- **Moderator live queue management** with duplicate merging, question promotion, queue reordering, live start, and queue advance
- **Speaker-facing stage rail** with the active prompt, live countdown, and session notes
- **Durable server-side auth and state** backed by file-backed `sql.js`

## Stack

- TypeScript on the client and server
- React 19 + Vite
- Express 5
- `sql.js` file-backed SQLite-style persistence stored in `.miccheck-data/miccheck.sqlite`
- Cookie-based authentication with seeded role-aware users

## Product shape

MicCheck is intentionally not another admin dashboard. The primary shell is a live-event board with:

- a stage status hero
- a ranked question wall
- a live speaker queue
- a control booth for organizers and moderators

The irreducible mechanics are:

- **duplicate similarity suggestions and clustering**
- **session-state-driven intake locking**
- **timed speaker queue slots with live countdown**

## Local development

```bash
npm run build
npm start
```

The app serves both the API and the built frontend from a single Express process.

## Seeded accounts

All seeded accounts use the password `nightshift065`.

- Organizer: `producer@obrera.local`
- Moderator: `mod@obrera.local`
- Speaker: `speaker@obrera.local`
- Attendee: `attendee@obrera.local`
- Extra attendee traffic: `guest1@obrera.local`, `guest2@obrera.local`

## Seed data

The first boot seeds a live Obrera community town hall, a past office-hours archive, and a future speaker rehearsal. The seeded history includes:

- ranked questions already on the board
- merged billing and audio duplicates
- a live queue with an active countdown
- moderator and speaker audit events tied to the Obrera sessions

## Notes

- `node_modules` was sourced from an already-installed matching Nightshift dependency graph because this sandbox has outbound network disabled during the build.
- `npm run build` passes locally.
- This session cannot perform the requested GitHub push or Dokploy deployment because `.git` is mounted read-only, the local `gh` token for `obrera` is invalid, and Dokploy network access is blocked in the sandbox.
