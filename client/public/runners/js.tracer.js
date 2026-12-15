// Step-through for JavaScript (step 9F): the recorder that instrumented code calls while it runs
// in js.worker.js. The page (client/lib/jsTrace.ts) has already put calls into the code:
//   __t.s(file, line, vars)        before each statement
//   __t.e(name, file, line, vars)  when a function starts; __t.l(file, endLine) when it ends
//   __t.r(line, value)             around each returned value; __t.x(error) when one is thrown
// where vars is () => [[name, () => value], …] for the variables in scope there. Each step keeps
// the call stack, every frame's variables (read through those closures, so they are current) and
// the objects they point to. The trace format is the one in server/src/trace.ts.
'use strict';

self.createCodeduetTracer = function createCodeduetTracer(post) {
  const MAX_STEPS = 1000;
  const MAX_FRAMES = 60;
  const MAX_HEAP = 120;
  const MAX_ITEMS = 60;
  const MAX_STR = 200;
  const MAX_OUTPUT = 100_000;
  const HALT = { codeduetHalt: true }; // thrown into the program at the step limit

  const steps = [];
  const stack = [];
  let output = '';
  let halted = false;
  let done = false;
  const ids = new WeakMap();
  let nextId = 1;
  const seenErrors = new WeakSet();

  const idOf = (obj) => {
    let id = ids.get(obj);
    if (!id) {
      id = nextId++;
      ids.set(obj, id);
    }
    return id;
  };

  const str = (s) => {
    const cut = s.length > MAX_STR ? `${s.slice(0, MAX_STR)}…` : s;
    const json = JSON.stringify(cut);
    return json.length <= 390 ? json : `${json.slice(0, 380)}…"`;
  };
  const describe = (err) => (err instanceof Error ? `${err.name}: ${err.message}` : `Uncaught ${String(err)}`);

  function params(fn) {
    try {
      const src = Function.prototype.toString.call(fn).slice(0, 300);
      const m = /^[^(=]*\(([^)]*)\)/.exec(src) || /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/.exec(src);
      return m ? m[1].replace(/\s+/g, ' ').trim() : '';
    } catch {
      return '';
    }
  }

  function encode(v, heap) {
    const t = typeof v;
    if (v === null) return { p: 'null' };
    if (t === 'undefined') return { p: 'undefined' };
    if (t === 'number') return { p: Object.is(v, -0) ? '-0' : String(v) };
    if (t === 'boolean') return { p: String(v) };
    if (t === 'string') return { p: str(v) };
    if (t === 'bigint') return { p: `${v}n`.slice(0, 390) };
    if (t === 'symbol') return { p: v.toString().slice(0, 390) };
    if (v instanceof Error) return { p: describe(v).slice(0, 390) };
    if (v instanceof Date) return { p: isNaN(v) ? 'Invalid Date' : v.toISOString() };
    if (v instanceof RegExp) return { p: String(v).slice(0, 390) };
    if (v instanceof Promise) return { p: 'Promise' };
    const id = idOf(v);
    if (heap.has(id)) return { r: id };
    if (heap.size >= MAX_HEAP) return { p: Array.isArray(v) ? '[…]' : '{…}' };
    const obj = { k: 'object', t: 'Object' };
    heap.set(id, obj); // before the parts, so an object that contains itself works
    try {
      if (t === 'function') {
        const isClass = /^class[\s{]/.test(Function.prototype.toString.call(v));
        obj.k = isClass ? 'class' : 'function';
        obj.t = (isClass ? v.name || '(class)' : `${v.name || '(anonymous)'}(${params(v)})`).slice(0, 110);
      } else if (Array.isArray(v) || ArrayBuffer.isView(v)) {
        obj.k = 'array';
        obj.t = Array.isArray(v) ? 'Array' : v.constructor.name;
        obj.i = [];
        const n = Math.min(v.length, MAX_ITEMS);
        for (let i = 0; i < n; i++) obj.i.push(i in v ? encode(v[i], heap) : { p: 'empty' });
        if (v.length > MAX_ITEMS) obj.more = v.length - MAX_ITEMS;
      } else if (v instanceof Map) {
        obj.k = 'map';
        obj.t = 'Map';
        obj.e = [];
        for (const [key, val] of v) {
          if (obj.e.length >= MAX_ITEMS) break;
          obj.e.push([encode(key, heap), encode(val, heap)]);
        }
        if (v.size > MAX_ITEMS) obj.more = v.size - MAX_ITEMS;
      } else if (v instanceof Set) {
        obj.k = 'set';
        obj.t = 'Set';
        obj.i = [];
        for (const item of v) {
          if (obj.i.length >= MAX_ITEMS) break;
          obj.i.push(encode(item, heap));
        }
        if (v.size > MAX_ITEMS) obj.more = v.size - MAX_ITEMS;
      } else {
        const proto = Object.getPrototypeOf(v);
        obj.t = String(proto === null ? 'Object' : (proto.constructor && proto.constructor.name) || 'Object').slice(0, 110);
        obj.a = [];
        const keys = Object.keys(v);
        for (const key of keys.slice(0, MAX_ITEMS)) {
          // Data properties only: a getter is the program's own code and is not called here.
          const d = Object.getOwnPropertyDescriptor(v, key);
          obj.a.push([key.slice(0, 190), d && 'value' in d ? encode(d.value, heap) : { p: '[getter]' }]);
        }
        if (keys.length > MAX_ITEMS) obj.more = keys.length - MAX_ITEMS;
      }
    } catch {
      heap.delete(id);
      return { p: '[object]' };
    }
    return { r: id };
  }

  function variables(frame, heap) {
    const out = [];
    if (!frame.vars) return out;
    let list;
    try {
      list = frame.vars();
    } catch {
      return out;
    }
    for (const [name, read] of list.slice(0, 250)) {
      let value;
      try {
        value = read();
      } catch {
        continue; // declared with let/const but not reached yet
      }
      out.push([name, encode(value, heap)]);
    }
    return out;
  }

  function record(event, extra) {
    if (halted) throw HALT;
    if (done) return;
    if (steps.length >= MAX_STEPS) {
      finish('limit');
      halted = true;
      throw HALT;
    }
    const top = stack[stack.length - 1];
    if (!top) return;
    const heap = new Map();
    const frames = stack.slice(-MAX_FRAMES).map((fr) => {
      const f = { n: String(fr.n).slice(0, 110), f: fr.f, l: fr.l, v: variables(fr, heap) };
      if (fr === top && fr.ret) f.r = encode(fr.ret.value, heap);
      return f;
    });
    const step = { f: top.f, l: top.l, e: event, o: output.length, s: frames, h: [...heap] };
    if (extra) step.x = String(extra).slice(0, 900);
    steps.push(step);
  }

  function finish(status, error) {
    if (done) return;
    done = true;
    const result = { status, output, steps };
    if (error) result.error = String(error).slice(0, 4000);
    post({ type: 'trace', json: JSON.stringify(result) });
  }

  return {
    HALT,
    isHalt: (err) => err === HALT,
    write(text) {
      if (output.length < MAX_OUTPUT) output += text.slice(0, MAX_OUTPUT - output.length);
    },
    // A file's top level (the main file is "Global").
    enterModule(name, file) {
      stack.push({ n: name, f: file, l: 1, vars: null, ret: null });
    },
    leaveModule() {
      stack.pop();
    },
    s(file, line, vars) {
      const top = stack[stack.length - 1];
      if (!top) return;
      top.f = file;
      top.l = line;
      top.vars = vars;
      record('line');
    },
    e(name, file, line, vars) {
      if (halted) throw HALT;
      stack.push({ n: name, f: file, l: line, vars, ret: null, returned: false, threw: false });
      record('call');
    },
    r(line, value) {
      const top = stack[stack.length - 1];
      if (top) {
        top.l = line;
        top.ret = { value };
        record('return');
        top.ret = null;
        top.returned = true;
      }
      return value;
    },
    x(err) {
      if (err === HALT) return;
      const top = stack[stack.length - 1];
      if (top) top.threw = true;
      if (err !== null && typeof err === 'object') {
        if (seenErrors.has(err)) return;
        seenErrors.add(err);
      }
      record('exception', describe(err));
    },
    l(file, endLine) {
      const top = stack[stack.length - 1];
      if (!top) return;
      if (!top.returned && !top.threw && !halted && !done) {
        // Fell off the end of the function: it returns undefined.
        top.f = file;
        top.l = endLine;
        top.ret = { value: undefined };
        try {
          record('return');
        } catch (err) {
          stack.pop();
          throw err;
        }
      }
      stack.pop();
    },
    // The main file has run to its end: one last step shows the final state.
    programEnd() {
      if (done || halted || stack.length !== 1) return;
      try {
        record('return');
      } catch {
        // Past the limit already.
      }
    },
    // An error nothing caught, at the top level.
    uncaught(err) {
      if (err === HALT || done) return;
      if (err !== null && typeof err === 'object' && seenErrors.has(err)) return;
      try {
        record('exception', describe(err));
      } catch {
        // Past the limit already.
      }
    },
    finish,
    get done() {
      return done;
    },
  };
};
