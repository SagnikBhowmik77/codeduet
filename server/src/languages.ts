// The languages a session or homework can use. Every one runs in the browser (WebAssembly or the
// browser's own JavaScript), never on this server; the server only checks the name and keeps the
// code. Add one here, in client/lib/languages.ts, and in the database rule (db/019).
// Step-through, Format and the AI practice interview stay JavaScript and Python.

export const LANGUAGES = ['javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go'] as const;
export type Language = (typeof LANGUAGES)[number];

// head: what every starter begins with (PHP runs only what follows <?php; Go files open with
// their package); body: code every
// starter ends with (C and C++ need a main() to run at all).
type Info = { label: string; ext: string; comment: string; head?: string; body?: string };
export const LANGUAGE_INFO: Record<Language, Info> = {
  javascript: { label: 'JavaScript', ext: 'js', comment: '//' },
  python: { label: 'Python', ext: 'py', comment: '#' },
  typescript: { label: 'TypeScript', ext: 'ts', comment: '//' },
  lua: { label: 'Lua', ext: 'lua', comment: '--' },
  sql: { label: 'SQL', ext: 'sql', comment: '--' },
  c: { label: 'C', ext: 'c', comment: '//', body: '#include <stdio.h>\n\nint main(void) {\n    printf("Hello\\n");\n    return 0;\n}\n' },
  ruby: { label: 'Ruby', ext: 'rb', comment: '#' },
  php: { label: 'PHP', ext: 'php', comment: '//', head: '<?php\n' },
  go: { label: 'Go', ext: 'go', comment: '//', head: 'package main\n\n', body: 'import "fmt"\n\nfunc main() {\n\tfmt.Println("Hello")\n}\n' },
  cpp: { label: 'C++', ext: 'cpp', comment: '//', body: '#include <iostream>\n\nint main() {\n    std::cout << "Hello" << std::endl;\n    return 0;\n}\n' },
};

export const isLanguage = (x: unknown): x is Language => typeof x === 'string' && (LANGUAGES as readonly string[]).includes(x);
export const languageLabel = (l: Language) => LANGUAGE_INFO[l].label;
