// Step-through for JavaScript (step 9F): adds recorder calls to a file's code before it runs in
// the worker (public/runners/js.tracer.js records them). ESLint's parser and scope analysis (the
// same eslint-linter-browserify the lint squiggles use) find every statement, function and
// return, and the variables in scope at each statement. Only text is inserted, never a line
// break, so line numbers stay the same as in the editor.
//
//   before each statement          __t.s(file, line, () => [["x", () => x], …]);
//   a function's body              { __t.e(name, file, line, vars); try { … } catch (e) { __t.x(e); throw e } finally { __t.l(file, endLine) } }
//   a returned value               return __t.r(line, value)
//   `if (c) x();` and loop bodies  get braces, so they have a statement list to step in

type Pos = { line: number; column: number };
type Node = {
  type: string;
  range: [number, number];
  loc: { start: Pos; end: Pos };
  parent?: Node;
  [key: string]: unknown;
};
type Variable = { name: string; defs: unknown[] };
type Scope = { type: string; variables: Variable[]; upper: Scope | null };
type Token = { value: string; range: [number, number] };
type SourceCode = {
  visitorKeys: Record<string, string[]>;
  getScope(node: Node): Scope;
  scopeManager: { acquire(node: Node, inner?: boolean): Scope | null };
  getTokenBefore(node: Node, options: { filter: (t: Token) => boolean }): Token | null;
  getText(node: Node): string;
};

export type Instrumented = { ok: true; code: string } | { ok: false; error: string };

type Linter = { verify(code: string, config: unknown): { fatal?: boolean; message: string; line: number }[] };
let linterPromise: Promise<Linter> | null = null;
function getLinter() {
  linterPromise ??= import('eslint-linter-browserify').then(({ Linter }) => new Linter({ configType: 'flat' }) as unknown as Linter);
  linterPromise.catch(() => (linterPromise = null));
  return linterPromise;
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const LOOP_BODIES: Record<string, string[]> = {
  IfStatement: ['consequent', 'alternate'],
  ForStatement: ['body'],
  ForInStatement: ['body'],
  ForOfStatement: ['body'],
  WhileStatement: ['body'],
  DoWhileStatement: ['body'],
};
// The scopes a frame's variables come from stop at these (a function's own frame, or the file).
const FRAME_SCOPES = new Set(['function', 'global', 'module', 'class-field-initializer', 'class-static-block']);

export async function instrument(code: string, file: number): Promise<Instrumented> {
  const linter = await getLinter();
  let out: Instrumented | null = null;
  const rule = {
    create(context: { sourceCode: SourceCode }) {
      return {
        'Program:exit'(program: Node) {
          try {
            out = { ok: true, code: transform(code, context.sourceCode, program, file) };
          } catch (err) {
            out = { ok: false, error: `Could not prepare the code for stepping: ${(err as Error).message}` };
          }
        },
      };
    },
  };
  let messages: { fatal?: boolean; message: string; line: number }[];
  try {
    messages = linter.verify(code, [
      {
        plugins: { codeduet: { rules: { trace: rule } } },
        rules: { 'codeduet/trace': 'error' },
        languageOptions: { ecmaVersion: 'latest', sourceType: 'script' },
      },
    ]);
  } catch (err) {
    return { ok: false, error: `Could not prepare the code for stepping: ${(err as Error).message}` };
  }
  const fatal = messages.find((m) => m.fatal);
  if (fatal) {
    // In a script, `await x` outside a function fails as some other token; the line tells.
    const awaitAtTop = /\bawait\b/.test(fatal.message) || /\bawait\b/.test(code.split('\n')[fatal.line - 1] ?? '');
    return {
      ok: false,
      error: awaitAtTop
        ? `Step-through cannot follow \`await\` outside a function (line ${fatal.line}). Put it inside an async function.`
        : `SyntaxError: ${fatal.message.replace(/^Parsing error: /, '')} (line ${fatal.line})`,
    };
  }
  return out ?? { ok: false, error: 'Could not prepare the code for stepping.' };
}

type Edit = { pos: number; text: string; key: number; seq: number };

function transform(code: string, sc: SourceCode, program: Node, file: number): string {
  const edits: Edit[] = [];
  let seq = 0;
  // At one position: closing text first (the deepest node's first), then opening text (the
  // outermost node's first), so nested insertions stay nested.
  const open = (pos: number, text: string, depth: number) => edits.push({ pos, text, key: 1_000_000 + depth, seq: seq++ });
  const close = (pos: number, text: string, depth: number) => edits.push({ pos, text, key: 100_000 - depth, seq: seq++ });

  const varsOf = (scope: Scope | null): string => {
    const groups: string[][] = [];
    const seen = new Set<string>();
    for (let s = scope; s; s = s.upper) {
      const names: string[] = [];
      for (const v of s.variables) {
        if (!v.defs.length || seen.has(v.name) || v.name.startsWith('__t')) continue;
        seen.add(v.name);
        names.push(v.name);
      }
      groups.unshift(names); // outer scopes first, as they read top to bottom
      if (FRAME_SCOPES.has(s.type)) break;
    }
    const all = groups.flat();
    return `()=>[${all.map((n) => `[${JSON.stringify(n)},()=>${n}]`).join(',')}]`;
  };

  const step = (stmt: Node, depth: number) => {
    const scope = stmt.parent ? sc.getScope(stmt.parent) : sc.getScope(stmt);
    open(stmt.range[0], `__t.s(${file},${stmt.loc.start.line},${varsOf(scope)});`, depth);
  };

  const stepList = (list: unknown, depth: number) => {
    if (!Array.isArray(list)) return;
    for (const stmt of list as Node[]) {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'EmptyStatement') continue;
      step(stmt, depth + 1);
    }
  };

  const nameOf = (fn: Node): string => {
    const id = fn.id as Node | null | undefined;
    if (id && typeof id.name === 'string') return id.name;
    const p = fn.parent;
    if (!p) return '(anonymous)';
    if (p.type === 'VariableDeclarator' && (p.id as Node).type === 'Identifier') return (p.id as Node).name as string;
    if (p.type === 'AssignmentExpression') return sc.getText(p.left as Node).slice(0, 60);
    if ((p.type === 'Property' || p.type === 'MethodDefinition' || p.type === 'PropertyDefinition') && !p.computed) {
      const key = p.key as Node;
      const name = String(key.name ?? key.value ?? '(anonymous)');
      const cls = p.parent?.parent;
      const clsName = cls && (cls.type === 'ClassDeclaration' || cls.type === 'ClassExpression') ? ((cls.id as Node | null)?.name as string | undefined) : undefined;
      return clsName ? `${clsName}.${name}` : name;
    }
    return '(anonymous)';
  };

  const visit = (node: Node, depth: number) => {
    if (node.type === 'Program' || node.type === 'BlockStatement' || node.type === 'StaticBlock') stepList(node.body, depth);
    if (node.type === 'SwitchCase') stepList(node.consequent, depth);

    // `if (c) x();` and loop bodies without braces get braces, and a step inside.
    const bodies = LOOP_BODIES[node.type];
    if (bodies) {
      for (const key of bodies) {
        const body = node[key] as Node | null | undefined;
        if (!body || body.type === 'BlockStatement' || body.type === 'FunctionDeclaration') continue;
        open(body.range[0], '{', depth);
        if (body.type !== 'EmptyStatement') step(body, depth + 1);
        close(body.range[1], '}', depth);
      }
    }

    if (FUNCTIONS.has(node.type)) {
      const body = node.body as Node;
      const name = JSON.stringify(nameOf(node));
      const line = node.loc.start.line;
      const endLine = node.loc.end.line;
      const vars = varsOf(sc.scopeManager.acquire(node, true));
      const enter = `__t.e(${name},${file},${line},${vars});try{`;
      const leave = `}catch(__e){__t.x(__e);throw __e}finally{__t.l(${file},${endLine})}`;
      if (body.type === 'BlockStatement' && body.range[1] - body.range[0] <= 2) {
        open(body.range[0] + 1, enter + leave, depth); // `{}`: both at one spot, in this order
      } else if (body.type === 'BlockStatement') {
        open(body.range[0] + 1, enter, depth);
        close(body.range[1] - 1, leave, depth);
      } else {
        // An arrow with an expression body: `x => x * 2` becomes a block that returns it.
        const arrow = sc.getTokenBefore(body, { filter: (t) => t.value === '=>' });
        if (!arrow) throw new Error(`arrow function on line ${line}`);
        open(arrow.range[1], `{${enter}return __t.r(${body.loc.end.line},`, depth);
        close(node.range[1], `)${leave}}`, depth);
      }
    }

    if (node.type === 'ReturnStatement') {
      const arg = node.argument as Node | null;
      const line = node.loc.start.line;
      if (arg) {
        open(arg.range[0], `__t.r(${line},`, depth + 1);
        close(arg.range[1], ')', depth + 1);
      } else {
        open(node.range[0] + 'return'.length, ` __t.r(${line},undefined)`, depth + 1);
      }
    }

    for (const key of sc.visitorKeys[node.type] ?? []) {
      const child = node[key];
      if (Array.isArray(child)) {
        for (const c of child) if (c && typeof c === 'object' && typeof (c as Node).type === 'string') visit(c as Node, depth + 1);
      } else if (child && typeof child === 'object' && typeof (child as Node).type === 'string') {
        visit(child as Node, depth + 1);
      }
    }
  };

  visit(program, 0);
  edits.sort((a, b) => a.pos - b.pos || a.key - b.key || a.seq - b.seq);
  let result = '';
  let at = 0;
  for (const e of edits) {
    result += code.slice(at, e.pos) + e.text;
    at = e.pos;
  }
  return result + code.slice(at);
}
