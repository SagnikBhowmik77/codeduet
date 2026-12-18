# CodeDuet: test checklist

Everything to try by hand on the live site, in an order where each part sets up the next one. Each row says **what to
do** and **what you should see**. Button names are in bold.

- **Site:** https://codeduet.vercel.app · **API:** https://codeduet-api.onrender.com/api/health
- **Found a problem?** Note the number (for example 3.4), what you saw, and take a screenshot.
- 🔴 = must work before you show anyone. 🤖 = needs the AI. **M** = mentor's window, **S** = student's window.

## Before you start

1. Open the API link and wait for `"ok":true`. After 15 quiet minutes the server needs about a minute to wake.
2. You need **two email addresses**: one for a mentor, one for a student.
3. Use **two windows**: the mentor in normal Chrome, the student in an Incognito window. Mute one during calls.
4. For part 13 you need a phone.

**These are known, so don't report them:**

- Saving to a GitHub Gist is switched off on the live site.
- Password reset emails only reach members of the Supabase team.
- There is no contact link and no "Delete my account" button yet.
- 🤖 The AI will probably fail on the live site because of the server's region. Please note the exact message.

---

## 1. Accounts and sign-in 🔴

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 1.1 🔴 | **M:** open the site, scroll the whole front page | Pictures and the recording load; no empty gaps | ☐ |
| 1.2 | Press **Get started** and try a wrong email and a 3-letter password | Clear messages beside the fields | ☐ |
| 1.3 🔴 | **M:** sign up as a **mentor** | The welcome steps, then the dashboard and a short tour | ☐ |
| 1.4 🔴 | **S:** sign up as a **student** with the other email | The same, worded for a student | ☐ |
| 1.5 🔴 | Log out and log in again | You land on your dashboard | ☐ |
| 1.6 | Log in with a wrong password | A clear error, no sign-in | ☐ |
| 1.7 | While logged out, open `/dashboard` | You are sent to the login page, then back after signing in | ☐ |
| 1.8 | Open **Privacy**, **Terms**, and a made-up address such as `/abc` | Two readable pages, and a friendly "not found" page | ☐ |

## 2. Creating and joining a session 🔴

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 2.1 🔴 | **M:** **New session** → **DSA practice** template → **Python** → turn on **Waiting room** → **Create session** | It shows under your sessions | ☐ |
| 2.2 🔴 | **M:** **Open room** | A lobby: camera preview, moving microphone level, and the checks | ☐ |
| 2.3 🔴 | **M:** **Go into the room** → **Copy invite link** | "Link copied" | ☐ |
| 2.4 🔴 | **S:** paste the link → **Ask to join** | "Waiting for … to let you in" | ☐ |
| 2.5 🔴 | **M:** **Let in** | The student moves to the lobby by itself | ☐ |
| 2.6 🔴 | **M:** **Start session**. **S:** **Go into the room** | The editor opens for both, the countdown runs, both names show as here | ☐ |
| 2.7 | Create a second session with a **Password**; join with a wrong one, then the right one | The wrong one is refused, the right one works | ☐ |
| 2.8 | Open an invite link in a third, logged-out window and join **as a guest** with just a name | The guest gets in; **Save your account** is offered | ☐ |
| 2.9 | Create a session with **Schedule for later**, then cancel it | It shows as cancelled for both people | ☐ |

## 3. The shared editor 🔴

Stay in the live session from part 2.

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 3.1 🔴 | Type in **M**, then in **S**, then both at once | Both screens match; each sees the other's named cursor | ☐ |
| 3.2 🔴 | Paste the Two Sum code from the end of this file and press **Run** | `[0, 1]` on both screens | ☐ |
| 3.3 | Run `name = input()` and `print("Hi", name)` with a name in the **Input** box | It greets that name | ☐ |
| 3.4 🔴 | Run `while True: pass` | It is stopped after about 10 seconds; the page doesn't freeze | ☐ |
| 3.5 | Switch the language to **JavaScript** and run `console.log(1 + 1)` | `2` | ☐ |
| 3.6 🔴 | With Two Sum, press **👣 Step through**, then **Next ▶** a few times | Variables and the dictionary change; the other window follows | ☐ |
| 3.7 | Write messy code and press **Format** | It is tidied on both screens | ☐ |
| 3.8 | Type `print(x` | A squiggle, and a problem count instead of "No problems" | ☐ |
| 3.9 | Add a file `utils/math.py`, import it in the main file and run | It runs; a dot shows which file the other person is in | ☐ |
| 3.10 | **Tests** → **+ Add a test case** with one right and one wrong expected output → **▶ Run all** | One pass, one fail, shown to both | ☐ |
| 3.11 | **M:** **Review** → comment on a line. Add lines above it. **S:** reply | The comment stays on its line; the reply arrives | ☐ |
| 3.12 | **Save snapshot**, change the code, then **History** → compare → put the old version back | Both screens return to the old code | ☐ |
| 3.13 | **Share code**, then **Save snippet** | The code appears in the chat, and under **Snippets** | ☐ |
| 3.14 | **GitHub** → import `SagnikBhowmik77/codeduet` or a small public repo | It lists code files you can add | ☐ |

## 4. Call, chat and captions 🔴

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 4.1 🔴 | Press **Join video call** in both windows | Both see and hear each other; "Connected" | ☐ |
| 4.2 🔴 | Repeat with the student on **a phone using mobile data** | It connects. If it doesn't, note which networks you used | ☐ |
| 4.3 | **Mute**, **Camera off**, then both back on | The other side sees each change | ☐ |
| 4.4 | **Share screen**, then **Stop sharing** | The screen appears; the camera comes back after | ☐ |
| 4.5 | Call settings → **Switch to voice only** → **Turn my video back on** | Video pauses with a note, then returns | ☐ |
| 4.6 | **Pop out video** | A small floating video | ☐ |
| 4.7 🔴 | Send messages both ways | They arrive at once, with times and "typing…" | ☐ |
| 4.8 | Send a code snippet, a picture and a PDF | The picture shows in the chat; the PDF opens | ☐ |
| 4.9 | Turn on **CC My captions off** and speak | The other person sees the words; the transcript fills up | ☐ |

## 5. Room tools and whiteboard

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 5.1 | **M:** **Watch me**, then **Your turn**, then **Both type** | Only the right person can type each time | ☐ |
| 5.2 | **S:** **Raise hand**, then **I'm stuck** | The mentor sees each one | ☐ |
| 5.3 | Press a few reactions | They float up on both screens | ☐ |
| 5.4 | **M:** **Laser**, and move over the code | The student sees the red dot | ☐ |
| 5.5 | **M:** **Timer** for 1 minute | Both count down, then "Time's up" | ☐ |
| 5.6 | Tick an agenda item and a goal; press **Bookmark** | Both see the ticks; the bookmark is saved | ☐ |
| 5.7 | **Focus**, then **Exit focus**; press `?` outside the editor | The editor fills the room; the shortcut list opens | ☐ |
| 5.8 | **🖊 Whiteboard** → draw in both windows, and add one from **Templates** | Both see all shapes and pointers | ☐ |

## 6. When things go wrong 🔴

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 6.1 🔴 | Refresh the student's page in the middle of the session | Code, chat and call come back; nothing is lost | ☐ |
| 6.2 🔴 | Turn off Wi-Fi for 20 seconds and keep typing, then turn it on | A "connection lost" bar, then your typing appears on the other side | ☐ |
| 6.3 | Close the student's window for half a minute, then return | The chat says they left, then that they are back | ☐ |

## 7. AI in the room 🤖

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 7.1 🤖 | **✨ AI** → **📖 Explain** | An explanation, shown to both. **If not, copy the exact message** | ☐ |
| 7.2 🤖 | **⏱ Big-O** | Time and space complexity | ☐ |
| 7.3 🤖 | **M:** turn on **💡 AI hints**. **S:** **Get a hint** | A hint, never the finished code | ☐ |

## 8. Mock interview

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 8.1 | **M:** **Question bank** → **Add a question**, with private notes | It is saved | ☐ |
| 8.2 🔴 | **M:** in the live room, **Mock interview** → pick it → **Use this problem** | The student sees that a problem is ready, but not what it is | ☐ |
| 8.3 | **M:** **Reveal and start the clock** | The problem appears for both; your notes stay hidden from the student | ☐ |
| 8.4 | **M:** **★ Score** all four, write feedback, **Save scores** | Saved; the student sees nothing until the session ends | ☐ |

## 9. After the session 🔴

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 9.1 🔴 | **M:** **End session** → **End for both** | Both see "Session ended"; the chat is read-only | ☐ |
| 9.2 🔴 | **Replay** → **Play**, with **Skip quiet parts** on | The code and the chat play back together; bookmarks are marked | ☐ |
| 9.3 | **S:** **Interview report** | The scores on a radar chart, and the feedback | ☐ |
| 9.4 🤖 | **AI recap** → **Write the recap** | A summary, topics, what was hard, next steps | ☐ |
| 9.5 🤖 | **Practice** → write practice problems | New problems based on the session | ☐ |
| 9.6 | **Transcript** | The lines from 4.9 | ☐ |
| 9.7 | **Export** → **Download .md**, then **Print or save as PDF** | Both are complete and readable | ☐ |
| 9.8 🤖 | **Search sessions** → ask about something you covered | A result that jumps to that moment in the replay | ☐ |
| 9.9 | **Progress** in both windows | The session is counted; the mentor can rate a skill | ☐ |

## 10. Homework 🔴

Use the homework at the end of this file. It needs a student who has had a session with the mentor.

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 10.1 🔴 | **M:** **Homework** → **Set homework**, with one example and two hidden tests | The student gets a notification | ☐ |
| 10.2 🔴 | **S:** open it | The example, and "Plus 2 hidden tests", but not their answers | ☐ |
| 10.3 | **S:** type, wait for "Saved", refresh | The draft is still there | ☐ |
| 10.4 🔴 | **S:** paste the first version → **Try the examples** → **Hand in** | The example passes; "1 of 3 tests passed" | ☐ |
| 10.5 | **M:** open the hand-in → **Run it myself** → comment on a line → **Ask for changes** | "Your run agrees"; the student is told | ☐ |
| 10.6 🔴 | **S:** hand in the fixed version | "3 of 3 tests passed" | ☐ |
| 10.7 | **M:** **Compare with version 1** → **Mark as done** | The differences, then Done for both | ☐ |

## 11. Practice without a mentor

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 11.1 | **S:** **Practise with tests** → pick a problem → **Run the tests** | Each test passes or fails with the reason | ☐ |
| 11.2 🤖 | **S:** **Practice interview** → Easy → **Start the interview** | A new question with starter code and a clock | ☐ |
| 11.3 🤖 | **Show a hint**, explain your approach, **Hand in for scoring** | One hint fewer, then a report with a radar chart | ☐ |

## 12. Finding a mentor, booking and people

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 12.1 | **M:** **Mentor page** → fill it in, add weekly hours, turn on the listing, save | The preview says you are listed | ☐ |
| 12.2 🔴 | **S:** **Find a mentor** → filter by a skill → open the mentor | The page, with free times in your own time zone | ☐ |
| 12.3 🔴 | **S:** ask for a time (at least 2 hours from now) | It waits under **Bookings**; the mentor's bell lights up | ☐ |
| 12.4 🔴 | **M:** **Bookings** → **Accept** | A session with both people in it; the student is told | ☐ |
| 12.5 | Ask for another time; **M:** **Decline** with a reason | The student sees the reason | ☐ |
| 12.6 | **S:** rate a finished session with stars and a comment | It shows on the mentor's page and the leaderboard | ☐ |
| 12.7 | **Calendar** → add a session to your own calendar | A calendar file that opens with the right time | ☐ |
| 12.8 | **M:** **Resources** → pin a link for the student. **S:** tick it off | Both see it done | ☐ |
| 12.9 | **Snippets** → add one, search for it, copy it | Found by the start of a word | ☐ |
| 12.10 | Check your email after 12.3 and 12.4 | Emails arrive (look in spam too) | ☐ |

## 13. Phone, themes, Hindi and installing

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 13.1 🔴 | On a phone, open the dashboard and a live session | Nothing is cut off; the room has Code, Call and Chat tabs | ☐ |
| 13.2 | On the phone, switch tabs during a call; press **Type here** | The call keeps going; you can type | ☐ |
| 13.3 | ◐ menu → light, dark, high contrast | All text is readable in each | ☐ |
| 13.4 | ◐ menu → **हिन्दी**, then open several pages | Everything is in Hindi and reads naturally | ☐ |
| 13.5 | **Install app** (or Add to Home Screen) | It opens like an app | ☐ |
| 13.6 | **Notifications** → **Turn on for this device** → **Send a test** | A notification appears | ☐ |
| 13.7 | On a very wide window, look at a few pages | Pages fill the screen without big gaps | ☐ |
| 13.8 | Open the site in **Firefox** and **Safari** | Nobody has tested these yet; note anything odd | ☐ |

## 14. Security, safety and admin

Do these last: some of them lock people out for a moment.

| # | What to do | What you should see | OK? |
|---|---|---|---|
| 14.1 | **S:** **Security** → **Set up two-step sign-in**. Save the backup codes | It turns on after a code from your phone app | ☐ |
| 14.2 | **S:** log out and in; then again with a backup code | A code is asked for; each backup code works only once | ☐ |
| 14.3 🔴 | Copy a session's address and open it from an account that isn't in it | It can't be opened | ☐ |
| 14.4 | **S:** on the mentor's page, report and block them; then **Safety** → **Unblock** | While blocked, you can't find or book each other | ☐ |
| 14.5 | Make yourself an admin ([how](FEATURES.md#running-it-locally)) and turn on two-step sign-in | An **Admin** page appears | ☐ |
| 14.6 | **Admin** → **Reports** → answer the report from 14.4 | It moves to resolved and shows in the **Audit log** | ☐ |
| 14.7 | **Admin** → **Accounts** → suspend your own test student, then **Lift suspension** | They can't use the app while suspended | ☐ |
| 14.8 | **Admin** → **Health** during a call | Live numbers for sessions and calls | ☐ |
| 14.9 | **Settings** → edit your profile and **Change password** | The new password works, the old one doesn't | ☐ |

---

## Things to paste

**Two Sum** (3.2 and 3.6), in Python:

```python
def two_sum(nums, target):
    seen = {}
    for i, x in enumerate(nums):
        if target - x in seen:
            return [seen[target - x], i]
        seen[x] = i

print(two_sum([2, 7, 11, 15], 9))
```

**Homework** (part 10), in Python. Title: `Second largest number`.

> Read a line of whole numbers, separated by spaces, and print the second largest distinct value. If there is no second
> value, print None.

| Test | Input | Expected output | Hidden? |
|---|---|---|---|
| 1 | `4 8 2 9 7` | `8` | no |
| 2 | `5 5 5` | `None` | yes |
| 3 | `3 9 9 1` | `3` | yes |

First version, which passes 1 of 3:

```python
nums = sorted(map(int, input().split()))
print(nums[-2])
```

Fixed version, which passes 3 of 3:

```python
nums = sorted(set(map(int, input().split())))
print(nums[-2] if len(nums) > 1 else None)
```
