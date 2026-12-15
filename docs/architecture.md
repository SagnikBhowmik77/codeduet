# CodeDuet architecture

## System

```mermaid
flowchart LR
  subgraph Browser["Browser (mentor or student)"]
    UI["Next.js app<br/>Tailwind · shadcn/ui"]
    ED["Monaco editor<br/>+ Yjs binding"]
    RTC["WebRTC peer<br/>camera · mic · screen"]
  end

  subgraph API["Express API (Render)"]
    REST["REST /api/*<br/>sessions · messages · snapshots"]
    SIO["Socket.IO<br/>presence · editor sync · chat · signalling"]
    HUB["Editor hub<br/>one Y.Doc per open session"]
  end

  SB[("Supabase<br/>Auth + Postgres")]
  STUN["Public STUN<br/>(Google)"]
  GEM["Google Gemini API<br/>(free tier)"]

  UI -- "sign up / log in" --> SB
  UI -- "JWT in Authorization header" --> REST
  UI -- "JWT in handshake" --> SIO
  ED -- "Yjs updates + cursors" --> SIO
  SIO --> HUB
  REST -- "service-role key" --> SB
  SIO -- "save messages" --> SB
  HUB -- "save code + snapshots + replay frames" --> SB
  REST -- "session recap (chat + code)" --> GEM
  RTC -- "offer / answer / ICE via" --> SIO
  RTC -. "find public address" .-> STUN
  RTC <-. "audio + video, peer to peer" .-> RTC
```

- **Supabase Auth** signs people in; the browser gets a JWT. The API checks that JWT on every REST
  call and every socket connection, then looks up the person's role in `profiles`.
- **REST** handles things that happen once: create, join, start and end a session, load history.
- **Socket.IO** handles things that happen all the time: chat, "who is here", hand-raise, and the
  WebRTC signalling messages (SDP offer/answer and ICE candidates).
- **Yjs** keeps the shared editor consistent. Each session is one Yjs document (code in a Y.Text,
  language in a Y.Map); both people's edits merge without conflicts (a CRDT), and cursors come from
  Yjs "awareness". The updates travel as binary messages on the same Socket.IO connection
  (`editor:join / update / awareness / leave`). The server keeps each open document in memory,
  saves it to `session_docs` about 2 s after typing stops (at most every 10 s while typing), only
  accepts edits while the session is live, and checks that every cursor belongs to its sender.
  When a session ends, the code is kept as a "final" snapshot.
- **Chat** messages go out with `chat:send` (the server answers with the saved message or an error
  code) and reach both people as `chat:message`; `chat:typing` drives the "is typing…" line. Every
  message is saved in `messages` before it is broadcast, so a reload or reconnect simply reloads
  the history over REST (`GET /api/sessions/:id/messages?before=`, 100 per page). The server adds
  system messages itself (joined, started, ended, time up, cancelled, language switched, snapshot
  saved), limits each person to 20 messages per 10 s, and refuses new messages once the session is
  over (the chat stays readable). Code snippets keep their indentation and a language; the editor's
  "Share selection" button sends the selected code as one.
- **Video and audio go peer to peer.** The server only passes the signalling messages; free public
  STUN servers help the two browsers find each other. A TURN relay can be added for strict networks.
  The server keeps who is in each session's call in memory (`call:join / signal / media / leave`),
  one connection per person (joining from a second tab takes the call over), relays offers,
  answers and ICE candidates only to the other person, and closes the call when the session ends.
  Whoever joins second makes the offer with one audio and one video channel; after that nothing is
  renegotiated: mute, camera off and screen share just swap what is sent on those channels
  (`replaceTrack`). If both sides ever offer at once, the student's side gives way ("perfect
  negotiation"). A reload rejoins the call on its own; a blocked camera or microphone still lets
  the person join to see and hear the other side.
- **Running code happens in the browser, never on the server.** JavaScript runs in a Web Worker
  (`public/runners/js.worker.js`), Python in Pyodide 314 (CPython in WebAssembly) in a module
  worker (`public/runners/py.worker.js`). Pyodide is served by the app itself: `scripts/copy-pyodide.mjs`
  copies its core files (about 13 MB, standard library only) from the npm package into `public/pyodide`.
  Workers have no DOM and no network (fetch, XHR, WebSocket are switched off before the program runs),
  and the page ends them after 5 s (JavaScript) or 10 s (Python), so an endless loop cannot freeze
  the tab; output is capped at 1000 lines. `input()` / `prompt()` read from an Input box. When a run
  ends, its output is shared over the socket (`run:start`, `run:result`, `run:state`; the other
  person sees "… is running" first), and the server keeps the latest run per session in memory
  (500 lines / 20,000 characters) so a refresh still shows it.
- **Disconnects and leaving.** The server tracks who has each session room open. Someone whose
  last tab leaves and who is not back within `PRESENCE_GRACE_MS` (15 s) gets a "left the room" line
  in the chat, and "is back in the room" on return; a page refresh is shorter than that and says
  nothing. A live session nobody has had open for `SESSION_IDLE_MINUTES` (10; 0 turns it off) is
  ended as abandoned. Five minutes before the time limit the chat warns once. In the browser, a
  banner appears after 1.5 s without a connection; the editor stays writable ("Offline · changes
  will sync") and sends what was typed, as a Yjs diff, when it rejoins; the session is refetched on
  reconnect.
- **Replay.** Each time the editor hub saves the code and it differs from the last save, it also
  appends a row to `code_frames` (at most 3,000 per session). After a session ends,
  `GET /api/sessions/:id/replay` returns every frame, each sent as a small change from the one
  before (keep the first `p` and last `s` characters, put `t` between them), plus the whole chat.
  The browser rebuilds the code at every moment and plays it back beside the chat: play, speed
  (1×–60×), "skip quiet parts", jump to the previous or next change, and the lines each change
  touched highlighted.
- **AI recap.** After a session ends, either person can have it written
  (`POST /api/sessions/:id/recap`); only the mentor can have it rewritten, at most twice.
  The server sends the chat (with timestamps), a few code checkpoints and the final code to the
  Gemini API (free tier), asking for JSON in a fixed shape (summary, topics, done, struggles,
  next steps, code feedback), which it checks before saving one row in `session_recaps`. The chat
  is marked as material to summarise, not instructions. Models are tried in order
  (`GEMINI_MODELS`) when one is busy; two requests at once share one AI call; when it is ready
  `recap:ready` tells the other person's screen to reload it.
- **Live room toolkit.** Who may type, the raised hand / "I'm stuck" signal, the timer and the
  break reminders live in server memory per session (`createLiveRooms`) and go to both screens as
  `room:state`; they are gone when the session ends. Editor control is enforced by the server: an
  `editor:update` from someone who may not type is refused with `locked`, and the browser rejoins
  read-only. Only the mentor can change control, the timer, the breaks and use the laser;
  reactions (`room:reaction`) and the laser (`room:laser`, to the other person only) are rate
  limited and never stored. The agenda and bookmarks are stored (`session_agenda`,
  `session_bookmarks`) and changed over REST; the server then sends `agenda:changed` /
  `bookmarks:changed` to the room. A bookmark stores the server's time, and the replay shows it as
  a marker and a link (`?view=replay&t=`) that opens the replay at that moment.
- **Before the session.** A template (`server/src/templates.ts`) is a fixed starting kit: when a
  session is created from one, the server writes its agenda and goals and saves its starter code
  as the editor's first document. Goals share the agenda table (`kind = 'goal'`); after the
  session they can still be ticked but not changed. A session password is stored as a salted
  scrypt hash and checked in constant time, with at most 5 wrong tries per person per session in
  10 minutes. With the waiting room on, joining adds a row to `session_join_requests` and answers
  202; the mentor's screen hears `waiting:changed` (sent to the mentor's own socket room), and
  letting someone in takes the seat the same conditional way a direct join does, then tells the
  student's tabs with `waiting:decided` (the invite page also re-checks every 4 s). Guests are
  Supabase anonymous sign-ins; the sign-up trigger makes them students with `is_guest`. Saving
  the account (`POST /api/me/save-account`) gives the same user an email and password through the
  admin API, so it keeps its id and sessions. The lobby is browser-only: a camera preview and
  microphone level (WebAudio), device choices that the call then uses, the API round trip, the
  socket, and an ICE-gathering test that shows whether STUN answers on this network.
- **Code tools.** Format, lint and test runs happen in the browser: Prettier and ESLint are
  bundled, and Ruff's WebAssembly build is copied to `public/ruff` at install time and loaded on
  first use. A format is applied as one minimal edit, so Yjs sends it like typing. Test cases are
  stored (`session_test_cases`, REST, `tests:changed`); "Run all" runs each case in the runner one
  after another, and the results go over the socket (`tests:result`, rate limited; `tests:state`
  for someone who opens the room later) and are kept in memory only. Review threads
  (`session_code_comments`) anchor to a Yjs relative position, so a thread follows its line as code
  is added above it; only the mentor starts threads, both reply, and a reply reopens a resolved
  thread (`comments:changed`). History lists the replay frames and snapshots
  (`GET /:id/versions`) and fetches one on demand. A restore (`POST /:id/restore`, mentor, live
  only) replaces only the changed middle of the server's Y.Doc and sends that update to the room
  as `editor:update`, then posts a chat line.
- **Several files (9D).** The first file stays the Y.Text `code` (so older sessions are unchanged);
  every other file is a Y.Text `file:<id>`, a Y.Map `files` holds `id → {name}`, and `meta.entry`
  names the file Run starts. Each file is its own Monaco model, and the binding follows the open
  file; awareness carries `file` for the presence dots. Anything stored as text (saves, replay
  frames, snapshots, versions) is a *bundle*: the plain text while there is one file, otherwise
  `\u0001` + JSON `{entry, files:[{id,name,content}]}` (`server/src/workspace.ts`, mirrored in
  `client/lib/workspace.ts`); replay deltas, diffs and the recap work on that string. The runners
  get every file: the JavaScript worker has a small CommonJS `require` over them, and Python writes
  them to `/home/pyodide/ws` and runs the entry from there. Review threads have a `file_id`;
  the laser sends `file`. Limits: 20 files, 200,000 characters live, 450,000 stored.
- **AI help and captions (9E).** `server/src/assist.ts`. The hint switch is live room state
  (`room:hints`, mentor only, off by default); REST reads it through a `hintsOn` relay. Hints
  (`POST /:id/ai/hint`, live only; the student needs hints on, the mentor can always ask) get the
  code, the last 30 chat messages and earlier hints; explain and Big-O (`/ai/explain`,
  `/ai/complexity`) take the selection or the file, once the session has started. Answers are
  stored in `session_ai_notes` and sent to the room as `ai:changed`. Limits: 40 answers a
  session, one question every 4 s and one at a time per person. Practice problems
  (`/:id/practice`) work like the recap: ended sessions only, written once, the mentor may have
  them rewritten twice (`session_practice`, `practice:ready`). Captions run in each browser
  (`webkitSpeechRecognition`, restarted after each pause); `caption:line` carries words in
  progress to the other person only, and finished lines (≤ 500 characters, one per 300 ms,
  3000 a session) to both, stored in `session_transcript`; the recap and practice prompts get
  them as a SPOKEN section.
- **Step-through (9F).** Recorded in the browser, in the same workers as Run. Python: the worker
  runs `public/runners/pytracer.py` under `sys.settrace` in Pyodide. JavaScript: `lib/jsTrace.ts`
  instruments each file with the bundled ESLint (scope analysis gives each statement its visible
  variables; only inserts, no new lines, so line numbers stay), and `public/runners/js.tracer.js`
  records the calls in the worker. Both produce trace format v1 (`server/src/trace.ts`): steps of
  file, line, event, output length, frames with variables, and a heap of objects by id; capped at
  1000 steps, 120 objects and 60 items an object. While the session is live the trace is gzipped
  (CompressionStream) and sent as binary on `trace:share` (≤ 900 KB, one every 2 s); the server
  unzips it (8 MB cap) and checks it with zod, keeps only the latest one per session in memory
  (`trace:state` after a reload) and relays it. `trace:step` (one every 40 ms) moves the other
  person's view while both follow. Nothing is stored in the database.
- **Mock interviews (9G).** `server/src/interviews.ts`, routes in `routes/interviews.ts`
  (`/api/questions` for the bank, `/api/sessions/:id/interview` for one session). Picking a
  question copies it into `session_interviews`, so editing or deleting it in the bank later
  changes no finished interview. Each person gets their own view of the row: until `revealed_at`
  the student gets no title, problem, difficulty or topics; never the interviewer notes; and the
  scores only once the session has ended. A change is announced as `interview:changed` with no
  data, and each browser asks again. Revealing needs a live session, writes a chat line, and puts
  the problem (as a comment) and the starter code in the entry file if it still holds only its
  first text. Scores (1 to 5 on four criteria, a note each) can be saved as drafts and edited
  after the session; scoring also stops the clock. The report's radar chart is plain SVG.
- **Learning and progress (9H).** `server/src/progress.ts`, `exporting.ts`, routes in
  `routes/progress.ts`. Progress is worked out on each request from what is already stored:
  finished sessions give the heatmap and weekly streak (in the reader's time zone, sent as `tz`),
  and recaps, revealed interviews and practice problems give the topics. A problem that was never
  revealed adds nothing. A mentor sees a student's sessions with them and their own ratings only.
  Badge rules are in code and checked when someone opens their own progress; a badge is stored
  once, with the moment its rule was first met. Snippet search uses a generated `tsvector`
  column with prefix matching (`word:*`). Calendar apps cannot sign in, so each person gets a
  random 256-bit token for `/api/calendar/feeds/<token>.ics`; making a new one turns the old one
  off. The export is Markdown built on the server (people's text escaped, code in fences longer
  than any backticks inside it); the web app renders it with its own small reader into React
  elements and prints it for PDF.
- **Content in and out (9I).** `server/src/content.ts`, routes in `routes/content.ts`. Files in
  chat are uploaded as raw bytes to `POST /api/sessions/:id/files`; the server decides the kind
  from the first bytes (PNG, JPEG, GIF, WebP, PDF, zip) or, for text and code, from the extension
  after checking the bytes are UTF-8 with no NULs. HTML and SVG are refused because they could run
  scripts when opened. The file goes to the private `chat-files` bucket (no storage policies, so
  only the server's key reaches it) under `<session>/<random>/<name>`, and only then is the
  'file' message written; if that fails the file is removed. Reading a file means asking the
  server for a signed link that lasts 10 minutes, after the usual session membership check.
  Storage objects are not removed by database cascades: deleting users or sessions by hand in
  Supabase leaves their files behind (the app itself never deletes sessions).
  GitHub import parses the address strictly (only github.com, raw.githubusercontent.com and
  gist.github.com, every part checked) so the server cannot be pointed anywhere else, then reads
  the git tree and raw files, skipping non-code files, build folders and anything that would not
  fit the editor. The browser adds the files to the shared Yjs document, so both people get them.
  Push to Gist uses an OAuth app with the `gist` scope only. The OAuth state is HMAC-signed with
  the person's id, an expiry (10 minutes) and a return path inside the app, because the callback
  arrives without a sign-in header. Tokens are stored encrypted with AES-256-GCM. A session's Gist
  is remembered per person; pushing again patches it, removing files that are gone, and a Gist
  deleted on GitHub is simply made again.
- **Mentors and booking (9J).** `server/src/platform.ts`, routes in `routes/platform.ts`
  (`/api/mentors`, `/api/bookings`, `/api/sessions/:id/rating`). The new profile columns
  (headline, languages, time zone, listed, suspended) change only through the API: browsers may
  still update only their name, bio, skills and picture (005). Weekly hours are stored as
  weekday + minutes in the mentor's IANA time zone; free start times are worked out on the server
  with `Intl` (no time zone library, summer time handled by converting twice), every 30 minutes,
  2 hours to 30 days ahead, minus requests, bookings and sessions not yet over. A unique index on
  `(mentor_id, starts_at)` for live requests stops two people taking one time. Accepting claims
  the request first (status check in the same update), then makes the session with the student
  seated; if that fails the request goes back to pending. Ratings are one per session, keyed by
  the session; the leaderboard's score is `(sum + 3 × 4) / (count + 3)`.
- **Notifications (9J).** `server/src/notifications.ts`, routes in `routes/notifications.ts`.
  Booking and rating events from the platform module become rows in `notifications`, pushed to
  the person's `user:<id>` socket room, and emailed through Brevo's HTTP API when the person has
  email on and an address (guests have none). Email runs after the response and its failure is
  only logged; `emailed_at` records success. Text from people is escaped in the HTML email.
- **Trust and safety (9J).** `server/src/trust.ts`, routes in `routes/trust.ts` (`/api/reports`,
  `/api/blocks`, `/api/admin`). Admin rights come only from the `admins` table, checked on
  every admin call. `authenticate()` refuses suspended accounts with 403 `suspended`. Blocks are
  read by discovery, profiles, slots, booking, accepting and joining a session. The audit log is
  insert-only for the API's key (no update or delete grant); a failed audit write is logged and
  does not undo the action.
- **Rate limits (9K).** `server/src/limits.ts`: token buckets in memory. The API is limited per
  address (all requests, and a smaller bucket for writes; `/api/health` is exempt) and answers
  429 with `Retry-After`. Each socket event is limited per person by class (editor and cursor
  stream, call signalling, joining, everything else) through `socket.use`: the event is dropped,
  its ack gets `rate_limited` with `retryAfterMs`, and `lib/collab.ts` rejoins after that wait so
  nothing is lost. One server process: the buckets would move to Redis with more than one.
- **Voice-only fallback (9K).** `client/lib/call.ts` reads `RTCPeerConnection.getStats()` every
  2 s (round trip and available bitrate from the candidate pair, loss from inbound and
  remote-inbound RTP). Fair caps video at 250 kbps with `setParameters`; 3 poor samples in a row
  stop sending video (the track is replaced with none, the camera stays open) and announce
  `voiceOnly` in the media state; 15 good samples turn it back on, waiting longer each time it
  drops back within 2 minutes.
- **Health (9K).** `server/src/health.ts`: live numbers come from Socket.IO rooms and the call
  hub; every 30 s the server pings each tab (`health:ping`) for latency; once a minute a row goes
  to `health_samples` and the counters restart. Browsers in a call send `call:quality` every 30 s
  (accepted only from someone in that call) into `call_quality`. Rows older than 30 days are
  deleted hourly. `GET /api/admin/health?hours=` (admins) merges long periods to about 360 points.
- **End-to-end tests (9K).** `client/e2e`, Playwright with the installed Edge and a fake camera;
  two browser contexts, users made and deleted with the service role.
- **Themes (9L).** Every Tailwind colour is a CSS variable (`rgb(var(--ink-900) / <alpha-value>)`);
  `app/globals.css` sets them for `<html data-theme="dark|light|contrast">`, and with no attribute
  follows `prefers-color-scheme` and `prefers-contrast`. The choice is the `cd_theme` cookie, read
  by the root layout so the first paint is already right. Monaco gets a matching theme each.
- **Languages (9L).** The English text is the key: `useT()` gives `tr('Waiting for {0}', name)`,
  and `lib/hi.ts` holds the Hindi (about 1,500 entries, server error messages included). A
  missing entry shows the English. The `cd_lang` cookie (or the browser's Accept-Language) picks
  the language; server pages and page titles use `serverT()` from `lib/server-i18n.ts`.
- **Phones (9L).** Below 1024px the live room shows one of Code, Call and Chat (an ARIA tablist);
  hidden panels stay mounted, so the call is not dropped. The editor is read-only there and
  follows the other person's file and cursor (`bindMonaco`'s `follow`) until "Type here".
- **Homework (9M).** `server/src/homework.ts` and `routes/homework.ts` (`/api/homework`). Code
  runs only in browsers, as everywhere else: to hand in, the student's browser fetches the input
  of every test (`GET /:id/inputs`, never the expected output), runs the code with `runQuietly`
  and posts what it printed; the server grades with the same `normalizeOutput` rule as the room's
  tests and stores the results. The student's view of a homework leaves out hidden tests (only
  their count) and hides what their code printed for them. "Run it myself" lets the mentor run a
  hand-in on their own machine; that result is stored next to the student's. Status:
  assigned → submitted → changes_requested → submitted … → done. Tests lock once something is
  handed in. Only a mentor and student with a non-cancelled session together, and not blocked,
  can have homework; each event is a `homework` notification.
- **Whiteboard (9N).** Excalidraw (MIT), inside the session's Yjs document as the Y.Map `board`
  (element id → element JSON), so it syncs over the editor's connection, saves with the code in
  `session_docs.yjs_state` and freezes when the session ends: no table of its own. Every
  Excalidraw element has a version; a browser writes the elements whose version went up, and
  merges what arrives with Excalidraw's `reconcileElements` (newer copy wins; an element being
  edited is left alone). Deletes are tombstones (`isDeleted`), cleared out from 2,500 entries;
  the server refuses updates past 3,000 (`server/src/board.ts`). Pointers ride in the awareness
  state (`board: {x, y, down}`). `GET /api/sessions/:id/board` lists the shapes for the replay
  (a read-only board) and the export (Excalidraw's `exportToSvg`, drawn in the browser).
  Pictures are not shared (their data would not fit). `scripts/copy-excalidraw.mjs` serves the
  fonts from `public/excalidraw`.
- **Search (9O).** `server/src/search.ts`, `GET /api/search?q=`. When a session ends (8 s later,
  for the last captions) and when its recap is written, it is cut into pieces: the recap, and
  the captions and chat in windows of at most 3 minutes / 1,500 characters, each with its time
  from the start. Each piece, with the session title, is embedded by Gemini (`gemini-embedding-2`,
  768 dimensions, `batchEmbedContents`, task RETRIEVAL_DOCUMENT) into `session_chunks`; the
  question is embedded as RETRIEVAL_QUERY and `search_session_chunks` (SQL, service role only)
  returns the nearest pieces by cosine distance over an HNSW index, joined to `sessions` so only
  that person's sessions count (iterative scans keep the result full). At most 3 results per
  session, 20 in all. `session_search_index` records what is indexed with which model: a new
  model, or a failure over 10 minutes old, means indexing again; each search indexes up to 3 of
  the person's sessions that are not yet indexed and says how many remain.
- **Installable app and push (9P).** `client/app/manifest.ts` and the icons drawn in
  `client/app/icons/[name]` make the app installable; `client/public/sw.js` is the service worker
  (it caches nothing: an offline copy of a live room would mislead). A browser that turns push on
  subscribes with the server's public VAPID key and sends the subscription to
  `POST /api/notifications/push/subscriptions`; only real push service hosts are accepted, since the
  server will send to that URL. `server/src/push.ts` encrypts and signs each message with
  `web-push`, sends to every device of the person (10 at most), and forgets a subscription its push
  service says is gone (404/410). Every notification is pushed unless push is off or the kind is
  muted; "your mentor let you in" is push only. Each minute the server looks for sessions that
  start in the next 10 minutes (booked at least 15 minutes ahead) and reminds both people once
  (`session_reminders`, so two servers do not both send). The service worker skips showing a push
  while a CodeDuet tab is in front (the bell already shows it), except a test; a tap opens the
  linked page. Signing out drops this device's subscription.
- **Two-step sign-in (9Q).** Supabase Auth MFA with TOTP factors: the browser enrolls
  (`mfa.enroll` gives a QR code and secret) and verifies with `mfa.challengeAndVerify`, which
  upgrades the session to `aal2`. The API reads `aal` from the token; for anyone with a verified
  factor (asked of the admin API, cached 20 s per person) an `aal1` token is refused with
  `mfa_required`, on HTTP and on the socket alike. Admin actions need `aal2` whether or not the
  admin has a factor yet (`mfa_setup_required`). `proxy.ts` sends a signed-in `aal1` person
  whose session lists a verified factor to `/mfa`, and the API helper does the same on
  `mfa_required`. `POST /api/admin/users/:id/two-step/reset` deletes someone's factors (lost
  phone), audited and notified. No table of ours: factors live in Supabase's `auth` schema.
- **Practice interviews with the AI (9R).** `server/src/practice.ts`, under
  `/api/practice-interviews`, one row per attempt in `practice_interviews` (`db/017_practice.sql`,
  service role only). Starting asks Gemini (JSON schema) for a title, a Markdown prompt, a starter
  program, three hints and private interviewer notes; the API sends back only the hints taken so
  far and the notes only after scoring. The code runs in the browser like in the room. Handing in
  saves the work first, then asks Gemini to score the four 9G criteria 1–5 with notes, a
  recommendation and feedback; the prompt tells it hints taken and time used, fences the code
  (backtick runs are shortened so it cannot close the fence) and says the candidate's text is
  material, not instructions. Updates only apply while `submitted_at` is null, so a scored attempt
  cannot change. `PRACTICE_PER_DAY` (5) attempts per person per UTC day; guests cannot start one.

## Data model

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "has"
  PROFILES ||--o{ SESSIONS : "mentors"
  PROFILES |o--o{ SESSIONS : "attends"
  SESSIONS ||--o{ MESSAGES : "contains"
  PROFILES |o--o{ MESSAGES : "sends"
  SESSIONS ||--o{ CODE_SNAPSHOTS : "saves"
  SESSIONS ||--o| SESSION_DOCS : "live code"
  SESSIONS ||--o{ CODE_FRAMES : "replay"
  SESSIONS ||--o| SESSION_RECAPS : "AI recap"
  PROFILES |o--o{ SESSION_RECAPS : "asked for"
  SESSIONS ||--o{ SESSION_AGENDA : "agenda and goals"
  SESSIONS ||--o{ SESSION_JOIN_REQUESTS : "waiting room"
  PROFILES ||--o{ SESSION_JOIN_REQUESTS : "knocks"
  SESSIONS ||--o{ SESSION_BOOKMARKS : "bookmarks"
  PROFILES |o--o{ SESSION_BOOKMARKS : "marks"
  SESSIONS ||--o{ SESSION_TEST_CASES : "test cases"
  SESSIONS ||--o{ SESSION_CODE_COMMENTS : "review threads"
  PROFILES ||--o{ SESSION_CODE_COMMENTS : "writes"
  SESSION_CODE_COMMENTS |o--o{ SESSION_CODE_COMMENTS : "replies"
  SESSIONS ||--o{ SESSION_AI_NOTES : "AI answers"
  PROFILES |o--o{ SESSION_AI_NOTES : "asked for"
  SESSIONS ||--o| SESSION_PRACTICE : "practice problems"
  SESSIONS ||--o{ SESSION_TRANSCRIPT : "captions"
  PROFILES |o--o{ SESSION_TRANSCRIPT : "spoke"
  PROFILES ||--o{ INTERVIEW_QUESTIONS : "question bank"
  SESSIONS ||--o| SESSION_INTERVIEWS : "mock interview"
  INTERVIEW_QUESTIONS |o--o{ SESSION_INTERVIEWS : "copied from"
  PROFILES ||--o{ SKILL_RATINGS : "rated / rates"
  PROFILES ||--o{ SNIPPETS : "owns"
  PROFILES ||--o{ STUDENT_RESOURCES : "pins / reads"
  PROFILES ||--o{ BADGES : "earned"
  PROFILES ||--o| CALENDAR_FEEDS : "calendar address"
  PROFILES ||--o| GITHUB_ACCOUNTS : "linked GitHub"
  SESSIONS ||--o{ SESSION_GISTS : "pushed to"
  PROFILES ||--o{ SESSION_GISTS : "owns"
  PROFILES ||--o{ MENTOR_AVAILABILITY : "weekly hours"
  PROFILES ||--o{ BOOKINGS : "mentor / student"
  BOOKINGS |o--o| SESSIONS : "becomes"
  SESSIONS ||--o| SESSION_RATINGS : "rated"
  PROFILES ||--o{ NOTIFICATIONS : "receives"
  PROFILES ||--o| NOTIFICATION_PREFS : "settings"
  PROFILES ||--o{ PUSH_SUBSCRIPTIONS : "devices"
  SESSIONS ||--o{ SESSION_REMINDERS : "reminded"
  PROFILES ||--o{ REPORTS : "reports / reported"
  PROFILES ||--o{ BLOCKS : "blocks"
  PROFILES ||--o| ADMINS : "is admin"
  PROFILES ||--o{ AUDIT_LOG : "acted"
  SESSIONS ||--o{ CALL_QUALITY : "call measured"
  PROFILES ||--o{ CALL_QUALITY : "reported by"
  PROFILES ||--o{ HOMEWORK : "sets / solves"
  SESSIONS ||--o{ SESSION_CHUNKS : "searchable pieces"
  SESSIONS ||--o| SESSION_SEARCH_INDEX : "indexed"
  SESSIONS |o--o{ HOMEWORK : "set after"
  HOMEWORK ||--|{ HOMEWORK_TESTS : "graded by"
  HOMEWORK ||--o{ HOMEWORK_SUBMISSIONS : "handed in"
  HOMEWORK_SUBMISSIONS ||--o{ HOMEWORK_COMMENTS : "reviewed"

  AUTH_USERS {
    uuid id PK
    text email
  }
  PROFILES {
    uuid id PK, FK
    text role "mentor | student"
    text full_name
    boolean is_guest "anonymous sign-in, no email yet"
    text bio
    text_array skills
    text headline
    int years_experience
    text_array spoken_languages
    text timezone "IANA, default UTC"
    boolean listed "in discovery"
    timestamptz suspended_at
    text suspended_reason
    timestamptz created_at
  }
  SESSIONS {
    uuid id PK
    uuid mentor_id FK
    uuid student_id FK "null until joined"
    text title
    text language "javascript | python"
    text status "scheduled | live | ended | cancelled"
    text join_code UK
    timestamptz scheduled_at
    int duration_minutes
    timestamptz started_at
    timestamptz ended_at
    text template "dsa | code_review | mock_interview | debugging"
    boolean waiting_room
    text password_hash "scrypt, optional"
  }
  MESSAGES {
    uuid id PK
    uuid session_id FK
    uuid sender_id FK "null = system"
    text kind "text | code | system | file"
    text body "the caption for a file"
    text code_language
    text attachment_path "key in the chat-files bucket"
    text attachment_name
    text attachment_type
    int attachment_size "up to 5 MB"
    timestamptz created_at
  }
  CODE_SNAPSHOTS {
    uuid id PK
    uuid session_id FK
    text label
    text kind "manual | final"
    text content
    text language
    uuid created_by FK "null = automatic"
    timestamptz created_at
  }
  SESSION_DOCS {
    uuid session_id PK, FK
    bytea yjs_state "full CRDT state, code and whiteboard"
    text content "same code, plain text"
    timestamptz updated_at
  }
  CODE_FRAMES {
    bigint id PK
    uuid session_id FK
    text language
    text content "the code at this save"
    timestamptz created_at
  }
  SESSION_RECAPS {
    uuid session_id PK, FK
    jsonb content "summary, topics, done, struggles, next steps, code feedback"
    text model
    uuid generated_by FK
    int generations "1 to 3"
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_AGENDA {
    uuid id PK
    uuid session_id FK
    text kind "agenda | goal"
    text text "1 to 200 characters"
    boolean done
    int position
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_BOOKMARKS {
    uuid id PK
    uuid session_id FK
    uuid created_by FK
    timestamptz at "server time of the moment"
    text note "up to 200 characters"
    timestamptz created_at
  }
  SESSION_JOIN_REQUESTS {
    uuid session_id PK, FK
    uuid user_id PK, FK
    text status "pending | admitted | denied"
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_TEST_CASES {
    uuid id PK
    uuid session_id FK
    text name "up to 80 characters"
    text input "stdin, up to 10000"
    text expected "up to 10000"
    int position
    uuid created_by FK
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_CODE_COMMENTS {
    uuid id PK
    uuid session_id FK
    uuid parent_id FK "null for a thread"
    uuid author_id FK
    text file_id "workspace file, 'main' = first"
    text anchor "Yjs relative position, base64"
    int line "threads only"
    text quote "the line when written"
    text body "1 to 2000 characters"
    boolean resolved
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_AI_NOTES {
    uuid id PK
    uuid session_id FK
    uuid requested_by FK
    text kind "hint, explain or complexity"
    text file_name
    text question "up to 500"
    text code "up to 20000"
    jsonb answer
    text model
    timestamptz created_at
  }
  SESSION_PRACTICE {
    uuid session_id PK
    jsonb problems
    text model
    uuid generated_by FK
    int generations "1 to 10"
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_TRANSCRIPT {
    uuid id PK
    uuid session_id FK
    uuid speaker_id FK
    text text "1 to 500"
    timestamptz at
  }
  INTERVIEW_QUESTIONS {
    uuid id PK
    uuid owner_id FK
    text title "1 to 120"
    text prompt "1 to 8000"
    text difficulty "easy, medium or hard"
    text_array topics "up to 8"
    text starter_javascript
    text starter_python
    text interviewer_notes "mentor only"
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_INTERVIEWS {
    uuid session_id PK, FK
    uuid question_id FK "null once deleted from the bank"
    text title
    text prompt
    text difficulty
    text_array topics
    text interviewer_notes
    int minutes "5 to 180"
    timestamptz revealed_at "null: hidden from the student"
    timestamptz finished_at
    jsonb scores "criterion: score 1 to 5, note"
    text recommendation
    text feedback
    uuid scored_by FK
    timestamptz scored_at
    timestamptz created_at
    timestamptz updated_at
  }
  SKILL_RATINGS {
    uuid id PK
    uuid student_id FK
    uuid mentor_id FK
    uuid session_id FK
    text skill "1 to 40, lower case"
    int level "1 to 5"
    text note
    timestamptz created_at
  }
  SNIPPETS {
    uuid id PK
    uuid owner_id FK
    text title
    text description
    text language
    text code "up to 20000"
    text_array tags "up to 10"
    uuid source_session_id FK
    tsvector search "generated"
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_CHUNKS {
    uuid id PK
    uuid session_id FK
    text kind "recap, transcript, chat"
    int at_ms "from the session's start"
    text content
    vector embedding "768, gemini-embedding-2"
    text model
  }
  SESSION_SEARCH_INDEX {
    uuid session_id PK, FK
    text model
    int chunks
    boolean has_recap
    timestamptz indexed_at
    text error
  }
  HOMEWORK {
    uuid id PK
    uuid mentor_id FK
    uuid student_id FK
    uuid session_id FK "null once deleted"
    text title
    text problem
    text language "javascript or python"
    text starter_code
    timestamptz due_at
    text status "assigned, submitted, changes_requested, done"
    text draft_code "the student's, private"
  }
  HOMEWORK_TESTS {
    uuid id PK
    uuid homework_id FK
    text name
    text input
    text expected
    boolean hidden
    int position
  }
  HOMEWORK_SUBMISSIONS {
    uuid id PK
    uuid homework_id FK
    text code
    jsonb results "per test: status, output"
    int passed
    int total
    int verified_passed "the mentor's own run"
    timestamptz submitted_at
  }
  HOMEWORK_COMMENTS {
    uuid id PK
    uuid submission_id FK
    uuid parent_id FK "a reply"
    uuid author_id FK
    int line "threads only"
    text body
    boolean resolved
  }
  STUDENT_RESOURCES {
    uuid id PK
    uuid mentor_id FK
    uuid student_id FK
    text title
    text url "http or https"
    text kind
    text note
    boolean done
    timestamptz done_at
    int position
  }
  BADGES {
    uuid user_id PK, FK
    text badge PK
    timestamptz earned_at
    uuid session_id FK
  }
  CALENDAR_FEEDS {
    uuid user_id PK, FK
    text token "unique, random"
    timestamptz created_at
  }
  GITHUB_ACCOUNTS {
    uuid user_id PK, FK
    bigint github_id
    text login
    text token_cipher "AES-256-GCM"
    text scope
    timestamptz created_at
    timestamptz updated_at
  }
  SESSION_GISTS {
    uuid session_id PK, FK
    uuid user_id PK, FK
    text gist_id
    text url
    boolean public
    timestamptz created_at
    timestamptz updated_at
  }
  MENTOR_AVAILABILITY {
    uuid id PK
    uuid mentor_id FK
    int weekday "0 = Monday"
    int start_minute
    int end_minute
  }
  BOOKINGS {
    uuid id PK
    uuid mentor_id FK
    uuid student_id FK
    timestamptz starts_at
    int duration_minutes
    text topic
    text note
    text status "pending | accepted | declined | cancelled"
    uuid session_id FK
    timestamptz decided_at
    text decline_reason
    uuid cancelled_by
    timestamptz created_at
  }
  SESSION_RATINGS {
    uuid session_id PK, FK
    uuid mentor_id FK
    uuid student_id FK
    int stars "1-5"
    text comment
    timestamptz created_at
    timestamptz updated_at
  }
  NOTIFICATIONS {
    uuid id PK
    uuid user_id FK
    text kind
    text title
    text body
    text link
    timestamptz read_at
    timestamptz emailed_at
    timestamptz created_at
  }
  NOTIFICATION_PREFS {
    uuid user_id PK, FK
    boolean email
    boolean push
    text_array muted_kinds
  }
  PUSH_SUBSCRIPTIONS {
    uuid id PK
    uuid user_id FK
    text endpoint UK "a push service URL"
    text p256dh
    text auth
    text user_agent
    timestamptz last_used_at
  }
  SESSION_REMINDERS {
    uuid session_id PK, FK
    uuid user_id PK, FK
    timestamptz sent_at
  }
  REPORTS {
    uuid id PK
    uuid reporter_id FK
    uuid reported_id FK
    uuid session_id FK
    text reason
    text details
    text status "open | resolved | dismissed"
    uuid resolved_by FK
    timestamptz resolved_at
    text resolution_note
    timestamptz created_at
  }
  BLOCKS {
    uuid blocker_id PK, FK
    uuid blocked_id PK, FK
    timestamptz created_at
  }
  ADMINS {
    uuid user_id PK, FK
    timestamptz created_at
  }
  AUDIT_LOG {
    bigint id PK
    uuid actor_id FK
    text action
    text target_type
    text target_id
    jsonb details
    timestamptz created_at
  }
  HEALTH_SAMPLES {
    bigint id PK
    timestamptz taken_at
    int sockets
    int live_sessions
    int calls
    int latency_p50_ms
    int latency_p95_ms
    int api_requests
    int api_errors
    int rate_limited
  }
  CALL_QUALITY {
    bigint id PK
    uuid session_id FK
    uuid user_id FK
    timestamptz taken_at
    int rtt_ms
    numeric loss_pct
    int jitter_ms
    int out_kbps
    int in_kbps
    boolean video_sending
    boolean voice_only
  }
```

The SQL is in [`db/001_init.sql`](../db/001_init.sql), [`db/002_editor.sql`](../db/002_editor.sql),
[`db/003_replay_recap.sql`](../db/003_replay_recap.sql),
[`db/004_room_tools.sql`](../db/004_room_tools.sql),
[`db/005_before_session.sql`](../db/005_before_session.sql),
[`db/006_code_tools.sql`](../db/006_code_tools.sql),
[`db/007_workspace.sql`](../db/007_workspace.sql),
[`db/008_ai_captions.sql`](../db/008_ai_captions.sql),
[`db/009_interviews.sql`](../db/009_interviews.sql),
[`db/010_progress.sql`](../db/010_progress.sql),
[`db/011_content.sql`](../db/011_content.sql),
[`db/012_platform.sql`](../db/012_platform.sql),
[`db/013_reliability.sql`](../db/013_reliability.sql),
[`db/014_homework.sql`](../db/014_homework.sql),
[`db/015_search.sql`](../db/015_search.sql) and
[`db/016_push.sql`](../db/016_push.sql).

## Session lifecycle

```mermaid
stateDiagram-v2
  [*] --> scheduled: mentor creates
  scheduled --> live: mentor starts (student may already be waiting)
  scheduled --> cancelled: mentor cancels
  live --> ended: mentor ends, time runs out, or nobody is in the room for 10 min
  ended --> [*]
  cancelled --> [*]
```

A student joins with the invite link (`/s/<join_code>`). Only that session's mentor and the first
student to join may enter the room. A session also ends on its own when its time is up.

## Why these choices

| Choice | Why |
|---|---|
| Yjs (CRDT) instead of last-write-wins | Two people typing at once never overwrite each other, and cursors come for free. The brief's own editor tab recommends it. |
| Socket.IO for signalling | One connection already open for chat; WebRTC needs only a few messages to connect. |
| Supabase Auth | Sign-up, password reset and JWTs without writing them; Postgres in the same free project. |
| Service-role key only on the server | The browser never gets more than the anon key; RLS stays on. |
| Replay from saved text, not keystrokes | The editor already saves every ~2 s; storing those saves (sent as small diffs) gives a smooth replay with no extra traffic during the session. |
| Gemini free tier for the recap, called only from the server | No paid key; the key never reaches the browser; JSON-schema output means the answer can be checked before it is saved. |
| Node runs TypeScript directly | Node 23.6+ strips types, so the API has no build step; `tsc --noEmit` checks types. |
