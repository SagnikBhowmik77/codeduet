# CodeDuet: video narration script (7–10 minutes)

This is what to **say**, word for word, in the order of the brief:

1. Introduce yourself
2. Introduce the project
3. The tech stack and why
4. Use cases
5. Research
6. A walkthrough of the whole frontend
7. Conclusion and links

Spoken at a normal pace, with the clicks, the script runs about **9 and a half minutes**.

- *Italic lines* are what to show on screen. **Bold words** inside them are real button names.
- **"Quoted lines"** are what to say.
- Text in [brackets] is for you to fill in.
- 🤖 marks a part that needs the AI. Check those on the live site first (step 2 below).

**Links to put in the video description and the submission form:**

| What | Link |
|---|---|
| GitHub | https://github.com/SagnikBhowmik77/codeduet |
| Frontend (Vercel) | https://codeduet.vercel.app |
| Backend (Render) | https://codeduet-api.onrender.com/api/health |
| Documentation | the README on GitHub, plus `docs/FEATURES.md`, `docs/architecture.md` and `DEPLOY.md` |

---

## Before you press record

1. **Wake the server.** Open https://codeduet-api.onrender.com/api/health and wait until it shows `"ok":true`. It
   sleeps after 15 quiet minutes, and waking takes about a minute.
2. **Check the AI on the live site.** In a live session, press **✨ AI**, then **📖 Explain**. If it doesn't answer, get
   that fixed before recording, or skip the lines marked 🤖.
3. **Make two accounts**, one mentor and one student, with two email addresses. Use names you are happy to show.
   - Mentor: your normal Chrome window.
   - Student: an Incognito window.
4. **Prepare these the day before**, so nothing is typed or waited for on camera:
   - **A finished session** called `Two pointers practice`. Hold it for five minutes or more: write some code, change
     it a few times, send a few chat messages that mention two pointers, then press **End session**.
   - 🤖 Open that session, go to **AI recap** and press **Write the recap**.
   - **Homework:** as the mentor, open **Homework** → **Set homework**, and use the example at the end of this file.
     As the student, hand in the first version, then the fixed one.
   - 🤖 **One scored practice interview:** as the student, open **Practice interview** and finish an Easy one.
   - **Mentor page:** as the mentor, fill it in, set weekly hours and turn the listing on.
   - **A new session for the camera:** press **New session**, pick the **DSA practice** template, choose **Python**,
     turn the **Waiting room** on (it is off by default), and press **Create session**. Don't start it yet.
5. **Run Python once in each window.** The first run downloads about 10 MB; after that it starts quickly.
6. **Place the two windows side by side**, mentor on the left. Allow the camera and microphone in both, and
   **mute the student's window** during the call, or you will hear an echo.
7. **Open these tabs** in the mentor's window: the GitHub repo, the landing page, the dashboard, the health link.
8. **Tidy up:** Chrome at 100% zoom, other tabs closed, notifications off, emails and passwords out of sight.
9. **Rehearse once with a timer.** If you run over, cut the lines marked *(optional)*.

---

## 1. Introduce yourself (0:00–0:20)

*Show: your face, or the landing page of the live app.*

**"Hi, I'm Sagnik Bhowmik, [a final-year B.Tech student in Computer Science at your college]. In this video I'll
present my full-stack project, CodeDuet: a platform for one-on-one coding mentorship."**

---

## 2. Introduction of the project (0:20–1:15)

*Show: the landing page at codeduet.vercel.app. Scroll slowly past the recording of the room.*

**"If you've ever learned coding from someone online, you know how it goes. There's a video call in one app, a chat in
another, and a screen share where only one person can type. When the call ends, the code and the advice are gone."**

**"CodeDuet puts the whole lesson on one screen. The mentor and the student type in the same editor, run the code, talk
on video and chat. Afterwards they can replay the session, get a summary, and continue with homework."**

**"It started from a brief: a shared code editor, video and chat for one mentor and one student. I built that first,
and then kept adding to it one tested step at a time: mock interviews, homework with hidden tests, an AI
interviewer, and the whole interface in Hindi."**

---

## 3. Tech stack and why (1:15–2:45)

*Show: the README on GitHub, at "2. Tech stack and why". Then the architecture diagram in section 5.*

**"The frontend is Next.js 16 with React 19 and TypeScript. The public pages are rendered on the server, and the private
pages are protected before they load."**

**"The editor is Monaco, the same editor that's inside VS Code. To let two people type at once I used Yjs, which is a
CRDT. That means both people's edits are merged automatically, and nobody's typing is lost, even if the connection
drops for a while."**

**"The backend is Node.js with Express 5. Socket.IO carries the live updates: typing, cursors and chat. It also helps the
two browsers find each other for the call. After that, the video goes directly from browser to browser with WebRTC."**

**"The code never runs on my server. JavaScript runs in a web worker, and Python runs in the browser too, with Pyodide,
which is real Python compiled to WebAssembly. That's safer, and it costs nothing."**

**"Supabase gives me Postgres, sign-in and private file storage. The AI features use Google's Gemini on its free tier."**

**"The website is on Vercel and the API is on Render, both on free plans. And it's tested: 271 server tests, plus
16 browser tests, where the main ones drive a mentor and a student at the same time."**

---

## 4. Use cases (2:45–3:25)

*Show: the README, section "3. Use cases".*

**"Who is it for? First, a student who's stuck. They open an invite link, join as a guest if they want, and press 'I'm
stuck'."**

**"A mentor who teaches data structures. They start from a template, take turns typing with the student, and go through
the code one step at a time."**

**"Someone preparing for interviews. The mentor reveals a hidden problem, the clock starts, and at the end there's a
scored report."**

**"And everything between lessons: homework, progress, and finding the moment in an old session where something was
explained."**

---

## 5. Research (3:25–4:40)

*Show: the README, section "4. Research".*

**"A few things I learned shaped the design."**

**"First, merging. The simple way to sync an editor is 'last write wins', but then one person's letters vanish when both
type together. That's why I chose a CRDT."**

**"Second, hidden tests. The student's code runs in the student's own browser, so a curious student could look for the
answers there. So the browser only receives the test inputs. It sends back what the code printed, and the server does
the checking. The expected answers are never sent to the student."**

**"Third, weak internet. During a call the app checks the connection every two seconds. If it gets bad, it sends less
video, then switches to voice only, and brings the video back when things improve."**

**"And fourth, something I only found after going live. My limit on too many requests worked on my computer, but it never
triggered on Render, because there are three proxies in front of the server and I had allowed for one. I tested it with
hundreds of requests, fixed the setting, and confirmed that it blocks them now."**

---

## 6. Walkthrough of the frontend (4:40–9:00)

### 6.1 Dashboard (4:40–5:00)

*Show: the mentor's dashboard. Point at the numbers on top, the coming session, and the side column.*

**"This is the mentor's dashboard: what's coming up, recent sessions, booking requests and homework to review. I've
already created a session from the DSA practice template, which brings its own agenda, goals and starter code."**

### 6.2 Joining the room (5:00–5:35)

*Show: in the mentor's window, **Open room** → **Go into the room** → **Copy invite link**. In the student's window, paste
the link and press **Ask to join**. Back in the mentor's window, press **Let in**, then **Start session**. In the
student's window, press **Go into the room**.*

**"I send the student an invite link. This session has a waiting room, so the student asks to join, and I let them in.
Before entering, a lobby checks the camera, the microphone and the network. And now we start."**

### 6.3 Coding together (5:35–6:35)

*Show: replace the starter code with the Two Sum code from the end of this file. Type the last line by hand: half in one
window, half in the other. Press **Run**.*

**"Both windows show the same editor, and you can see each other's cursor. I type here, and it appears there. When I press
Run, Python runs inside the browser, and both of us see the output."**

*Show: press **👣 Step through**, then **Next ▶** four or five times. Point at the variables. Then **✕ Back to the code**.*

**"This is my favourite part: step through. It goes line by line and shows the variables, the call stack and the
dictionary as it fills up. The student follows the same step on their own screen."**

*Show (optional): switch **Watch me**, then **Your turn**, then **Both type**.*

**"The mentor also decides who can type: watch me, your turn, or both."** *(optional)*

### 6.4 Video, chat and whiteboard (6:35–7:05)

*Show: **Join video call** in both windows. Send one chat message. Then **🖊 Whiteboard** → **Templates**, pick one, and
draw a line from the other window.*

**"The video call sits right beside the code, with the chat under it. And there's a shared whiteboard with ready-made
diagrams, where both of us can draw at the same time."**

### 6.5 After the session (7:05–7:50)

*Show: **End session** → **End for both**. Then open the prepared session, `Two pointers practice`: **Replay**, turn on
**Skip quiet parts**, and press **Play** for a few seconds.*

**"When the session ends, nothing is lost. This is an earlier session. In the replay the code grows back, with the chat
beside it, and I can jump to any moment."**

*🤖 Show: the **AI recap** tab. Then **Search sessions** in the sidebar, search `when did we cover two pointers?`, and
press **Jump to** on the first result.*

**"The AI recap lists what we covered, where it got hard, and what to do next. And I can search in my own words: when did
we cover two pointers? It takes me straight to that minute."**

### 6.6 Homework (7:50–8:15)

*Show: as the mentor, open **Homework** and the prepared hand-in. Point at the score, the two versions and **Compare with
version 1**.*

**"Between sessions, the mentor sets homework. The student sees the examples, but not the hidden tests. Here the first try
failed some tests, and the second one passed them all. I can compare the two versions, comment on a line, ask for
changes, or mark it as done."**

### 6.7 Interviews (8:15–8:35)

*🤖 Show: in the student's window, **Practice interview**, then the finished one with its radar chart.*

**"If no mentor is free, the student can practise with an AI interviewer. It writes a question, gives hints, and scores
four things: problem solving, communication, code quality and edge cases. Mentors score mock interviews on the same
scale."**

### 6.8 The rest of the app (8:35–9:00)

*Show: as the student, **Find a mentor**, then the mentor's page with the free times. Then **Progress**. Then open the ◐
menu: switch to light, then to Hindi.*

**"Students can find a mentor and ask for a free time. Progress shows streaks, topics, skills and badges. And everything
works in dark, light and high contrast, and in English or Hindi."**

*Show (optional): make the window as narrow as a phone for two seconds.*

**"On a phone, the room turns into tabs, and you can install it like an app."** *(optional)*

---

## 7. Conclusion and links (9:00–9:35)

*Show: the GitHub repo, then the README's "Known limits".*

**"So that's CodeDuet: one mentor, one student, one screen. It runs entirely on free services, because the heavy
work happens in the browser."**

**"It has limits. The free server sleeps when nobody is using it, so the first visit can take a minute. And on
some strict networks the video can't connect, though the editor and chat still work."**

**"The code is on GitHub, the app is live on Vercel with the API on Render, and all the links are in the description.
Thank you for watching."**

---

## Things to paste

**Two Sum, for 6.3.** Paste everything except the last line, and type that one on camera. It prints `[0, 1]`.

```python
def two_sum(nums, target):
    seen = {}
    for i, x in enumerate(nums):
        if target - x in seen:
            return [seen[target - x], i]
        seen[x] = i

print(two_sum([2, 7, 11, 15], 9))
```

**Homework, for 6.6.** Language: Python. Title: `Second largest number`.

> Read a line of whole numbers, separated by spaces, and print the second largest distinct value. If there is no second
> value, print None.

| Test | Input | Expected output | Hidden? |
|---|---|---|---|
| 1 | `4 8 2 9 7` | `8` | no, it is the example |
| 2 | `5 5 5` | `None` | yes |
| 3 | `3 9 9 1` | `3` | yes |

First hand-in. It passes the example and fails both hidden tests, because it counts repeated numbers:

```python
nums = sorted(map(int, input().split()))
print(nums[-2])
```

Second hand-in. It passes all three:

```python
nums = sorted(set(map(int, input().split())))
print(nums[-2] if len(nums) > 1 else None)
```
