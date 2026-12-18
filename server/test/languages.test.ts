import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLanguage, LANGUAGES, languageLabel } from '../src/languages.ts';
import { STARTER } from '../src/editor.ts';
import { defaultName } from '../src/workspace.ts';
import { getTemplate, templateStarter } from '../src/templates.ts';

test('every language has a label, a first file and a starter in its own comment style', () => {
  assert.deepEqual([...LANGUAGES], ['javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go']);
  assert.match(STARTER.go, /^package main\n\n\/\/ Shared editor[\s\S]*func main\(\) \{/);
  assert.match(STARTER.php, /^<\?php\n\/\/ Shared editor/);
  assert.equal(defaultName('cpp'), 'main.cpp');
  assert.match(STARTER.c, /^\/\/ Write C here\.\n\n#include <stdio\.h>\n\nint main\(void\)/m);
  assert.match(templateStarter(getTemplate('dsa')!, 'cpp'), /int main\(\)/);
  assert.equal(defaultName('typescript'), 'main.ts');
  assert.equal(defaultName('lua'), 'main.lua');
  assert.equal(defaultName('sql'), 'main.sql');
  assert.equal(languageLabel('sql'), 'SQL');
  assert.match(STARTER.lua, /^-- Shared editor/);
  assert.match(STARTER.python, /^# Shared editor/);
  assert.match(STARTER.typescript, /^\/\/ Shared editor.*\n\/\/ Write TypeScript here\./);
});

test('only known languages are accepted', () => {
  assert.equal(isLanguage('lua'), true);
  assert.equal(isLanguage('cobol'), false);
  assert.equal(isLanguage(undefined), false);
});

test('a template keeps its written starter, and other languages get a comment to start from', () => {
  const dsa = getTemplate('dsa')!;
  assert.match(templateStarter(dsa, 'python'), /def solve/);
  assert.equal(templateStarter(dsa, 'sql'), '-- DSA practice: write your SQL here.\n\n');
});
