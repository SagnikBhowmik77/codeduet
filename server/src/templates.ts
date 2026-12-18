import type { Language, TemplateId } from './sessions.ts';
import { LANGUAGE_INFO } from './languages.ts';

// Session templates (step 9B): a starting kit the mentor picks when creating a session. It fills in
// the title and length, and seeds the agenda, the goals and the starter code of the shared editor.

export type SessionTemplate = {
  id: TemplateId;
  name: string;
  blurb: string;
  title: string;
  minutes: number;
  agenda: string[];
  goals: string[];
  // Written out for JavaScript and Python; other languages get a short comment to start from.
  starter: Partial<Record<Language, string>>;
};

export const templateStarter = (t: SessionTemplate, l: Language) => t.starter[l] ?? `${LANGUAGE_INFO[l].head ?? ''}${LANGUAGE_INFO[l].comment} ${t.name}: write your ${LANGUAGE_INFO[l].label} here.\n\n${LANGUAGE_INFO[l].body ?? ''}`;

export const TEMPLATES: readonly SessionTemplate[] = [
  {
    id: 'dsa',
    name: 'DSA practice',
    blurb: 'Work through one problem together: understand it, solve it, then make it faster.',
    title: 'DSA practice',
    minutes: 60,
    agenda: ['Read the problem and restate it', 'Walk through examples and edge cases', 'Brute force first', 'Optimise and state the time / space cost', 'Test with tricky inputs'],
    goals: ['Solve the problem without hints', 'Explain the time and space complexity', 'Handle the edge cases'],
    starter: {
      javascript:
        '// Problem: paste or describe it here.\n\n/**\n * @param {number[]} nums\n * @return {number}\n */\nfunction solve(nums) {\n  // your idea first, then code\n}\n\nconsole.log(solve([1, 2, 3]));\n',
      python: '# Problem: paste or describe it here.\n\ndef solve(nums: list[int]) -> int:\n    # your idea first, then code\n    pass\n\n\nprint(solve([1, 2, 3]))\n',
    },
  },
  {
    id: 'code_review',
    name: 'Code review',
    blurb: 'The student brings code; the mentor reviews it with them line by line.',
    title: 'Code review',
    minutes: 45,
    agenda: ['What the code should do', 'Read it through together', 'Bugs and edge cases', 'Naming and structure', 'Agree on the changes'],
    goals: ['Find and fix at least one real bug', 'Leave with a list of improvements'],
    starter: {
      javascript: '// Paste the code to review below.\n// Tip: select lines and use "Share code" to discuss them in the chat.\n\n',
      python: '# Paste the code to review below.\n# Tip: select lines and use "Share code" to discuss them in the chat.\n\n',
    },
  },
  {
    id: 'mock_interview',
    name: 'Mock interview',
    blurb: 'A timed interview: the mentor asks, the student thinks aloud, feedback at the end.',
    title: 'Mock interview',
    minutes: 60,
    agenda: ['Introductions (5 min)', 'Problem 1 (20 min)', 'Problem 2 (20 min)', 'Your questions (5 min)', 'Feedback (10 min)'],
    goals: ['Think aloud the whole time', 'Ask clarifying questions before coding', 'Finish one problem with tests'],
    starter: {
      javascript: '// Mock interview. The interviewer pastes the problem here.\n// Think aloud: say what you are trying before you type it.\n\n',
      python: '# Mock interview. The interviewer pastes the problem here.\n# Think aloud: say what you are trying before you type it.\n\n',
    },
  },
  {
    id: 'debugging',
    name: 'Debugging help',
    blurb: 'Something is broken: reproduce it, find the cause, fix it, and learn how to find it next time.',
    title: 'Debugging help',
    minutes: 45,
    agenda: ['Describe the bug and what you expected', 'Reproduce it here', 'Narrow it down', 'Fix and re-run', 'How to catch it next time'],
    goals: ['Reproduce the bug', 'Find the root cause', 'Learn one debugging technique'],
    starter: {
      javascript: '// Paste the smallest code that shows the bug, and run it.\n// Expected:\n// Actual:\n\n',
      python: '# Paste the smallest code that shows the bug, and run it.\n# Expected:\n# Actual:\n\n',
    },
  },
];

export const TEMPLATE_IDS = TEMPLATES.map((t) => t.id) as [TemplateId, ...TemplateId[]];

export function getTemplate(id: TemplateId | null | undefined): SessionTemplate | null {
  return TEMPLATES.find((t) => t.id === id) ?? null;
}
