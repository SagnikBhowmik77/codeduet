import { HttpError } from './errors.ts';
import type { CurrentUser } from './middleware.ts';
import type { SessionService, SessionView } from './sessionService.ts';
import type { EditorHub } from './editor.ts';
import type { ChatService } from './chat.ts';
import type { RecapService } from './recap.ts';
import type { RoomTools } from './classroom.ts';
import type { Interviews } from './interviews.ts';
import { allMessages } from './replay.ts';
import { unbundle } from './workspace.ts';
import { languageLabel } from './languages.ts';

// Export a finished session as Markdown (step 9H): who and when, the agenda and goals, the AI recap,
// the mock interview report, the final code, the bookmarks and the chat. Each person gets their
// own copy: the student's never has the interviewer notes, and a report not yet shared is left
// out. The web app turns the same text into a page to print or save as PDF.

export type ExportDeps = {
  sessions: SessionService;
  editor?: EditorHub | null;
  chat?: ChatService | null;
  recap?: RecapService | null;
  roomTools?: RoomTools | null;
  interviews?: Interviews | null;
};

const CRITERIA_LABELS: Record<string, string> = {
  problem_solving: 'Problem solving',
  communication: 'Communication',
  code_quality: 'Code quality',
  edge_cases: 'Edge cases',
};
const RECOMMENDATION_LABELS: Record<string, string> = {
  strong_yes: 'Strong yes',
  yes: 'Yes',
  lean_yes: 'Leaning yes',
  lean_no: 'Leaning no',
  no: 'No',
};
const EXT_LANG: Record<string, string> = { js: 'javascript', mjs: 'javascript', ts: 'typescript', py: 'python', json: 'json', md: 'markdown', txt: 'text' };

// A code fence longer than any run of backticks inside the code, so the code cannot close it.
export function fenced(code: string, lang: string) {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code.replace(/\s+$/, '')}\n${fence}`;
}
// Text from people goes in as text: Markdown characters that would start a heading, list, link
// or raw HTML are escaped.
export function plain(s: string) {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/([`*_[\]<>#|])/g, '\\$1')
    .replace(/^(\s*)([-+]|\d+\.)(\s)/gm, '$1\\$2$3');
}
const oneLine = (s: string) => plain(s.replace(/\s*\n\s*/g, ' ').trim());

// tz: minutes to add to UTC for the reader's local time.
function when(iso: string, tz: number) {
  const d = new Date(Date.parse(iso) + tz * 60_000);
  const sign = tz < 0 ? '-' : '+';
  const off = Math.abs(tz);
  const zone = tz === 0 ? 'UTC' : `UTC${sign}${String(Math.floor(off / 60)).padStart(2, '0')}:${String(off % 60).padStart(2, '0')}`;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} ${zone}`;
}
const clock = (iso: string, tz: number) => new Date(Date.parse(iso) + tz * 60_000).toISOString().slice(11, 16);
function offset(iso: string, start: string | null) {
  if (!start) return '';
  const s = Math.max(0, Math.round((Date.parse(iso) - Date.parse(start)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`;
}

export function createExporter(deps: ExportDeps) {
  return {
    async markdown(user: CurrentUser, sessionId: string, tz = 0): Promise<{ markdown: string; session: SessionView }> {
      const s = await deps.sessions.get(user, sessionId); // 404 unless you were in it
      if (s.status !== 'ended') throw new HttpError(409, 'not_ended', 'A session can be exported once it has ended');
      const [agenda, goals, bookmarks, recap, interview, current, messages] = await Promise.all([
        deps.roomTools ? deps.roomTools.agenda(user, s.id) : Promise.resolve([]),
        deps.roomTools ? deps.roomTools.goals(user, s.id) : Promise.resolve([]),
        deps.roomTools ? deps.roomTools.bookmarks(user, s.id) : Promise.resolve([]),
        deps.recap ? deps.recap.get(user, s.id).then((r) => r.recap) : Promise.resolve(null),
        deps.interviews ? deps.interviews.get(user, s.id) : Promise.resolve(null),
        deps.editor ? deps.editor.current(s.id) : Promise.resolve(null),
        deps.chat ? allMessages(deps.chat, user, s.id) : Promise.resolve([]),
      ]);

      const names = new Map<string, string>([[s.mentor.id, s.mentor.fullName]]);
      if (s.student) names.set(s.student.id, s.student.fullName);
      const out: string[] = [];
      const minutes = s.startedAt && s.endedAt ? Math.max(1, Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 60_000)) : null;

      out.push(`# ${oneLine(s.title)}`, '');
      out.push(`- **Date:** ${when(s.startedAt ?? s.scheduledAt, tz)}`);
      out.push(`- **Mentor:** ${oneLine(s.mentor.fullName)}`);
      if (s.student) out.push(`- **Student:** ${oneLine(s.student.fullName)}`);
      out.push(`- **Language:** ${languageLabel(s.language)}`);
      out.push(`- **Length:** ${minutes !== null ? `${minutes} min (planned ${s.durationMinutes})` : `${s.durationMinutes} min planned`}`);
      out.push('', `_Exported from CodeDuet on ${when(new Date().toISOString(), tz)}._`, '');

      const checklist = (title: string, items: { text: string; done: boolean }[]) => {
        if (!items.length) return;
        out.push(`## ${title}`, '', ...items.map((i) => `- [${i.done ? 'x' : ' '}] ${oneLine(i.text)}`), '');
      };
      checklist('Agenda', agenda);
      checklist('Goals', goals);

      if (recap) {
        const c = recap.content;
        out.push('## Recap', '', plain(c.summary), '');
        const list = (title: string, items: string[]) => {
          if (items.length) out.push(`### ${title}`, '', ...items.map((x) => `- ${oneLine(x)}`), '');
        };
        if (c.topics.length) out.push(`**Topics:** ${c.topics.map(oneLine).join(', ')}`, '');
        list('What got done', c.accomplished);
        list('What was hard', c.struggles);
        list('Next steps', c.nextSteps);
        list('Notes on the code', c.codeFeedback);
      }

      const i = interview?.interview;
      if (i && i.title) {
        out.push('## Mock interview', '', `**${oneLine(i.title)}** (${i.difficulty}${i.topics.length ? `, ${i.topics.map(oneLine).join(', ')}` : ''}), ${i.minutes} min allowed`, '');
        out.push(plain(i.prompt), '');
        if (i.interviewerNotes) out.push('### Interviewer notes', '', '_Only in the mentor\'s copy._', '', plain(i.interviewerNotes), '');
        if (i.scores && Object.keys(i.scores).length) {
          const rows = Object.entries(i.scores).filter(([, v]) => v);
          out.push('### Scores', '', '| Area | Score | Note |', '| --- | --- | --- |');
          for (const [k, v] of rows) out.push(`| ${CRITERIA_LABELS[k] ?? k} | ${v!.score} / 5 | ${oneLine(v!.note) || ' '} |`);
          const avg = rows.reduce((n, [, v]) => n + v!.score, 0) / rows.length;
          out.push('', `**Average:** ${avg.toFixed(1)} / 5`);
          if (i.recommendation) out.push(`**Recommendation:** ${RECOMMENDATION_LABELS[i.recommendation] ?? i.recommendation}`);
          out.push('');
        }
        if (i.feedback) out.push('### Feedback', '', plain(i.feedback), '');
      }

      if (current) {
        const ws = unbundle(current.content, current.language);
        const files = ws.files.filter((f) => f.content.trim());
        if (files.length) {
          out.push('## Final code', '');
          for (const f of files) {
            const ext = f.name.split('.').pop() ?? '';
            out.push(`### ${plain(f.name)}`, '', fenced(f.content, EXT_LANG[ext] ?? current.language), '');
          }
        }
      }

      if (bookmarks.length) {
        out.push('## Bookmarks', '', ...bookmarks.map((b) => `- ${offset(b.at, s.startedAt)}: ${oneLine(b.note) || '(no note)'}`), '');
      }

      if (messages.length) {
        out.push('## Chat', '');
        for (const m of messages) {
          const t = clock(m.createdAt, tz);
          if (m.kind === 'system' || !m.senderId) out.push(`- _${t} ${oneLine(m.body)}_`);
          else if (m.kind === 'file') out.push(`- **${t} ${oneLine(names.get(m.senderId) ?? 'Someone')}:** shared a file, ${oneLine(m.attachment?.name ?? 'file')}${m.body !== m.attachment?.name ? `: ${oneLine(m.body)}` : ''}`);
          else if (m.kind === 'code') out.push(`- **${t} ${oneLine(names.get(m.senderId) ?? 'Someone')}:**`, '', fenced(m.body, m.codeLanguage && m.codeLanguage !== 'plaintext' ? m.codeLanguage : ''), '');
          else out.push(`- **${t} ${oneLine(names.get(m.senderId) ?? 'Someone')}:** ${oneLine(m.body)}`);
        }
        out.push('');
      }

      return { markdown: out.join('\n').replace(/\n{3,}/g, '\n\n'), session: s };
    },
  };
}
export type Exporter = ReturnType<typeof createExporter>;
