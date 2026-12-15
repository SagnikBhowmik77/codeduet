'use client';

import { loader } from '@monaco-editor/react';
import type * as Monaco from 'monaco-editor';
import { useEffect, useState } from 'react';
import { onThemeChange, resolvedTheme, type Theme } from './prefs';

// One place that sets Monaco up, used by the editor and by chat code snippets.
// Monaco is served by this app (scripts/copy-monaco.mjs copies it to public/monaco), not a CDN.
loader.config({ paths: { vs: '/monaco/vs' } });

// Step 9L: one editor theme per app theme (dark, light, high contrast).
const NAMES: Record<Theme, string> = { dark: 'codeduet', light: 'codeduet-light', contrast: 'codeduet-contrast' };
export const monacoTheme = () => NAMES[resolvedTheme()];

export function defineTheme(monaco: typeof Monaco) {
  monaco.editor.defineTheme(NAMES.dark, {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#0b0d12',
      'editorGutter.background': '#0b0d12',
      'editor.lineHighlightBackground': '#11141b',
      'editorLineNumber.foreground': '#7d8597',
      'editorLineNumber.activeForeground': '#aab1c0',
      'editor.selectionBackground': '#7c9cff40',
      // Phase 5 (homework version diff): soft tints, so code on a changed line keeps 4.5:1 contrast.
      'diffEditor.insertedLineBackground': '#34d3990b',
      'diffEditor.insertedTextBackground': '#34d39914',
      'diffEditor.removedLineBackground': '#f871710b',
      'diffEditor.removedTextBackground': '#f8717114',
    },
  });
  monaco.editor.defineTheme(NAMES.light, {
    base: 'vs',
    inherit: true,
    // Step 9M: the built-in teal for types (#008080) is under 4.5:1 on highlighted lines; a darker teal.
    // Phase 5: likewise the built-in green for numbers (#098658) on a diff tint; a darker green.
    rules: [
      { token: 'type', foreground: '006666' },
      { token: 'number', foreground: '05724a' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editorGutter.background': '#ffffff',
      'editor.lineHighlightBackground': '#f5f6f8',
      'editorLineNumber.foreground': '#5c6475',
      'editorLineNumber.activeForeground': '#11141b',
      'editor.selectionBackground': '#3d5fd933',
      'diffEditor.insertedLineBackground': '#0a68460a',
      'diffEditor.insertedTextBackground': '#0a684612',
      'diffEditor.removedLineBackground': '#b91c1c0a',
      'diffEditor.removedTextBackground': '#b91c1c12',
    },
  });
  monaco.editor.defineTheme(NAMES.contrast, { base: 'hc-black', inherit: true, rules: [], colors: {} });
}

// The editor theme to use now; re-renders when the app theme changes.
export function useMonacoTheme() {
  const [name, setName] = useState(NAMES.dark);
  useEffect(() => {
    const update = () => setName(monacoTheme());
    update();
    return onThemeChange(update);
  }, []);
  return name;
}

// Syntax-coloured HTML for a code snippet. Monaco escapes the code itself, so the result is safe
// to insert. Resolves to null if Monaco cannot load (the caller then shows plain text).
export async function colorize(code: string, language: string): Promise<string | null> {
  try {
    const monaco = await loader.init();
    defineTheme(monaco);
    monaco.editor.setTheme(monacoTheme());
    return await monaco.editor.colorize(code, language, { tabSize: 4 });
  } catch {
    return null;
  }
}

export { loader };
