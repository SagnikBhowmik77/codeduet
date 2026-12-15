# Step-through for CodeDuet (step 9F): runs a program under sys.settrace and records every step
# (the line about to run, each call and return, each exception), with the call stack, each
# frame's variables and the objects they point to. The same idea as Python Tutor's tracer.
# Loaded by py.worker.js into its own namespace; the worker calls run(...) and gets the trace
# back as JSON through `deliver`. Only the session's own files (under WS) are stepped.
#
# Output (JSON): { status, error?, output, steps: [Step] }, Step as in server/src/trace.ts:
#   { f, l, e, o, x?, s: [{ n, f, l, v: [[name, Value]], r? }], h: [[id, HeapObject]] }
#   Value: { "p": printed primitive } | { "r": heap id }

import builtins
import json
import sys
import types

WS = '/home/pyodide/ws'
MAX_STEPS = 1000
MAX_FRAMES = 60
MAX_HEAP = 120  # objects encoded per step
MAX_ITEMS = 60  # items shown per list, dict, set or object
MAX_STR = 200
MAX_OUTPUT = 100_000


class _Stop(BaseException):
    """Raised into the program when the step limit is reached (not caught by `except Exception`)."""


def _short_repr(v):
    try:
        r = repr(v)
    except BaseException:  # a broken __repr__, or an int too long to print
        return f'<{type(v).__name__}>'
    return r if len(r) <= 390 else r[:389] + '…'


def _str_repr(s):
    r = repr(s if len(s) <= MAX_STR else s[:MAX_STR])
    if len(s) <= MAX_STR and len(r) <= 390:
        return r
    return r[:380] + '…' + r[-1]


class _Writer:
    """sys.stdout and sys.stderr while tracing: remembers what was printed and how much."""

    encoding = 'utf-8'

    def __init__(self, tracer):
        self.tracer = tracer

    def write(self, s):
        s = str(s)
        self.tracer.write(s)
        return len(s)

    def flush(self):
        pass

    def isatty(self):
        return False

    def writable(self):
        return True


class Tracer:
    def __init__(self, names, entry, stdin_lines, deliver):
        self.index = {f'{WS}/{n}': i for i, n in enumerate(names)}
        self.entry = entry
        self.stdin = list(stdin_lines)
        self.deliver = deliver
        self.steps = []
        self.out = []
        self.out_len = 0
        self.out_full = False
        self.ids = {}
        self.keep = []  # objects seen, kept alive so their id() is not reused by another object
        self.seen_errors = set()
        self.done = False

    # ── input and output ──

    def write(self, s):
        if self.out_full:
            return
        if self.out_len + len(s) > MAX_OUTPUT:
            s = s[: MAX_OUTPUT - self.out_len]
            self.out_full = True
        self.out.append(s)
        self.out_len += len(s)

    def input(self, prompt=''):
        self.write(str(prompt))
        if not self.stdin:
            raise EOFError('EOF when reading a line')
        line = self.stdin.pop(0)
        self.write(line + '\n')  # shown after the prompt, as a terminal does
        return line

    # ── values ──

    def heap_id(self, v):
        key = id(v)
        hid = self.ids.get(key)
        if hid is None:
            hid = len(self.ids) + 1
            self.ids[key] = hid
            self.keep.append(v)
        return hid

    def encode(self, v, heap):
        t = type(v)
        if v is None or t in (bool, int, float, complex):
            return {'p': _short_repr(v)}
        if t is str:
            return {'p': _str_repr(v)}
        if t in (bytes, bytearray, range, slice) or isinstance(v, (types.ModuleType, types.GeneratorType, types.BuiltinFunctionType)):
            return {'p': _short_repr(v)}
        hid = self.heap_id(v)
        if hid in heap:
            return {'r': hid}
        if len(heap) >= MAX_HEAP:
            return {'p': f'<{t.__name__}…>'}
        obj = {'k': 'object', 't': t.__name__[:110]}
        heap[hid] = obj  # before the items, so a list that contains itself works
        if isinstance(v, (list, tuple, set, frozenset)) or t.__name__ == 'deque':
            obj['k'] = 'tuple' if isinstance(v, tuple) else 'set' if isinstance(v, (set, frozenset)) else 'list'
            items = list(v)
            obj['i'] = [self.encode(x, heap) for x in items[:MAX_ITEMS]]
            if len(items) > MAX_ITEMS:
                obj['more'] = len(items) - MAX_ITEMS
        elif isinstance(v, dict):
            obj['k'] = 'dict'
            items = list(v.items())
            obj['e'] = [[self.encode(k, heap), self.encode(x, heap)] for k, x in items[:MAX_ITEMS]]
            if len(items) > MAX_ITEMS:
                obj['more'] = len(items) - MAX_ITEMS
        elif isinstance(v, (types.FunctionType, types.MethodType)):
            fn = v.__func__ if isinstance(v, types.MethodType) else v
            code = fn.__code__
            params = list(code.co_varnames[: code.co_argcount + code.co_kwonlyargcount])
            obj['k'] = 'function'
            obj['t'] = f'{fn.__qualname__}({", ".join(params)})'[:110]
        elif isinstance(v, type):
            obj['k'] = 'class'
            obj['t'] = v.__name__[:110]
            attrs = [(k, x) for k, x in vars(v).items() if not k.startswith('__')]
            obj['a'] = [[k, self.encode(x, heap)] for k, x in attrs[:MAX_ITEMS]]
        elif hasattr(v, '__dict__') and isinstance(getattr(v, '__dict__', None), dict):
            attrs = list(vars(v).items())
            obj['a'] = [[str(k), self.encode(x, heap)] for k, x in attrs[:MAX_ITEMS]]
            if len(attrs) > MAX_ITEMS:
                obj['more'] = len(attrs) - MAX_ITEMS
        else:
            # Something without parts to show (a Fraction, a datetime…): its printed form.
            del heap[hid]
            return {'p': _short_repr(v)}
        return {'r': hid}

    # ── steps ──

    def frame_name(self, frame, file_index):
        code = frame.f_code
        if code.co_name == '<module>':
            return 'Global' if file_index == self.entry else f'module {code.co_filename[len(WS) + 1:]}'[:110]
        return getattr(code, 'co_qualname', code.co_name)[:110]

    def record(self, frame, event, arg):
        if len(self.steps) >= MAX_STEPS:
            self.finish('limit')
            raise _Stop()
        stack = []
        f = frame
        while f is not None:
            if f.f_code.co_filename in self.index:
                stack.append(f)
            f = f.f_back
        stack.reverse()
        stack = stack[-MAX_FRAMES:]
        heap = {}
        frames = []
        for fr in stack:
            fi = self.index[fr.f_code.co_filename]
            module = fr.f_code.co_name == '<module>'
            names = []
            for name, value in list(fr.f_locals.items()):
                if module and (name.startswith('__') or isinstance(value, types.ModuleType)):
                    continue
                if len(names) >= 250:
                    break
                names.append([str(name)[:190], self.encode(value, heap)])
            frames.append({'n': self.frame_name(fr, fi), 'f': fi, 'l': fr.f_lineno or 1, 'v': names})
        step = {
            'f': self.index[frame.f_code.co_filename],
            'l': frame.f_lineno or 1,
            'e': event,
            'o': self.out_len,
            's': frames,
            'h': [],
        }
        if event == 'return' and frame.f_code.co_name != '<module>':
            frames[-1]['r'] = self.encode(arg, heap)
        elif event == 'exception':
            etype, value = arg[0], arg[1]
            step['x'] = (f'{etype.__name__}: {value}' if str(value) else etype.__name__)[:900]
        step['h'] = [[k, heap[k]] for k in heap]
        self.steps.append(step)

    def trace(self, frame, event, arg):
        if self.done or frame.f_code.co_filename not in self.index:
            return None  # the standard library and Pyodide itself are not stepped
        module = frame.f_code.co_name == '<module>'
        if event == 'call' and module:
            return self.trace
        if event == 'return' and module and self.index[frame.f_code.co_filename] != self.entry:
            return self.trace  # an imported module finished loading; the main file's end is the last step
        if event == 'exception':
            value = arg[1]
            if id(value) in self.seen_errors or isinstance(value, (StopIteration, GeneratorExit, _Stop)):
                return self.trace
            self.seen_errors.add(id(value))
            self.keep.append(value)
        if event in ('call', 'line', 'return', 'exception'):
            self.record(frame, event, arg)
        return self.trace

    def finish(self, status, error=None):
        if self.done:
            return
        self.done = True
        sys.settrace(None)
        result = {'status': status, 'output': ''.join(self.out), 'steps': self.steps}
        if error:
            result['error'] = error[:4000]
        self.deliver(json.dumps(result))


def _describe(err):
    """The program's own part of a traceback, with file names as in the editor."""
    rows = []
    tb = err.__traceback__
    while tb is not None:
        name = tb.tb_frame.f_code.co_filename
        if name.startswith(WS + '/'):
            rows.append(f'  File "{name[len(WS) + 1:]}", line {tb.tb_lineno}, in {tb.tb_frame.f_code.co_name}')
        tb = tb.tb_next
    text = f'{type(err).__name__}: {err}' if str(err) else type(err).__name__
    return '\n'.join((['Traceback (most recent call last):'] + rows if rows else []) + [text])


def run(code, entry_name, names, entry_index, stdin_lines, deliver):
    names = list(names)
    tracer = Tracer(names, int(entry_index), list(stdin_lines), deliver)
    filename = f'{WS}/{entry_name}'
    try:
        compiled = compile(code, filename, 'exec')
    except SyntaxError as e:
        tracer.finish('error', f'SyntaxError: {e.msg} (line {e.lineno})')
        return
    namespace = {'__name__': '__main__', '__file__': filename, '__builtins__': builtins}
    saved = (sys.stdout, sys.stderr, builtins.input)
    writer = _Writer(tracer)
    sys.stdout = sys.stderr = writer
    builtins.input = tracer.input
    status, error = 'ok', None
    try:
        sys.settrace(tracer.trace)
        exec(compiled, namespace)
    except _Stop:
        status = 'limit'
    except SystemExit:
        pass
    except BaseException as e:  # the program's own error ends the trace, as it ends a run
        status, error = 'error', _describe(e)
    finally:
        sys.settrace(None)
        sys.stdout, sys.stderr, builtins.input = saved
    tracer.finish(status, error)
