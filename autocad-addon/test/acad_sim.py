"""A small AutoLISP interpreter with a pretend AutoCAD drawing behind it (needs ezdxf).

It runs ReviewTools.lsp with scripted clicks and typing, and writes what the commands make
to a real DXF, so the object data is checked by ezdxf. It isn't AutoCAD: dialogs, the
toolbar and AutoCAD's own checks still need a try in the real program.
"""
import math, re, os, tempfile, datetime
from functools import cmp_to_key

class Sym(str): __slots__ = ()
class Dot:                       # dotted pair (a . atom)
    def __init__(s, a, b): s.a, s.b = a, b
    def __eq__(s, o): return isinstance(o, Dot) and (s.a, s.b) == (o.a, o.b)
    def __repr__(s): return f"({s.a!r} . {s.b!r})"
class Ename:
    def __init__(s, n): s.n = n
    def __repr__(s): return f"<E{s.n}>"
class LispError(Exception): pass
class Lambda:
    def __init__(s, params, body):
        ps = [str(p) for p in params]
        k = ps.index("/") if "/" in ps else len(ps)
        s.args, s.locals, s.body = ps[:k], ps[k + 1:], body
T = Sym("t")

TOK = re.compile(r'\s+|;[^\n]*|("(?:\\.|[^"\\])*")|([()\'])|([^\s()\'";]+)')
def parse(src):
    toks, i = [], 0
    while i < len(src):
        m = TOK.match(src, i)
        if not m: raise LispError("bad text at " + src[i:i + 30])
        i = m.end()
        if m.lastindex: toks.append(m.group(m.lastindex))
    pos = 0
    esc = {"n": "\n", "t": "\t", "\\": "\\", '"': '"', "e": "\x1b", "r": "\r"}
    def rd():
        nonlocal pos
        if pos >= len(toks): raise LispError("missing )")
        t = toks[pos]; pos += 1
        if t == "'": return [Sym("quote"), rd()]
        if t == ")": raise LispError("extra )")
        if t == "(":
            out = []
            while True:
                if pos >= len(toks): raise LispError("missing )")
                if toks[pos] == ")": pos += 1; return out or None
                if toks[pos] == ".":
                    pos += 1; tail = rd()
                    assert toks[pos] == ")"; pos += 1
                    return cons(out[0], tail) if len(out) == 1 else out[:-1] + [cons(out[-1], tail)]
                out.append(rd())
        if t[0] == '"':
            def un(m):
                if m.group(1) not in esc: raise LispError("unknown escape " + m.group(0))
                return esc[m.group(1)]
            return re.sub(r"\\(.)", un, t[1:-1], flags=re.S)
        if re.fullmatch(r"[+-]?\d+", t): return int(t)
        if re.fullmatch(r"[+-]?\d+\.\d*(e[+-]?\d+)?|[+-]?\d+e[+-]?\d+", t, re.I): return float(t)
        return Sym(t.lower())
    out = []
    while pos < len(toks): out.append(rd())
    return out

def cons(a, b):
    if b is None: return [a]
    return [a] + b if isinstance(b, list) else Dot(a, b)
def lst(x): return x or None
def truth(x): return T if x else None
def need(x, typ, who):
    if not isinstance(x, typ) or isinstance(x, bool): raise LispError(f"bad argument type in {who}: {x!r}")
    return x
NUM = (int, float)

class Acad:
    def __init__(s, inputs=(), rot=0.0, clicks=()):
        s.env, s.inputs, s.clicks = {}, list(inputs), list(clicks)
        s.rot = rot; s.db, s.dicts = {}, {}; s.n = 0; s.out = []; s.cmds = []; s.files = {}; s.osenv = {}
        s.tiles, s.actions, s.dlg = {}, {}, None
        s.vars = dict(CDATE=20261223.143015, DIMTXT=2.5, DIMSCALE=100.0, VIEWSIZE=20000.0, TEXTSTYLE="Standard", LOGINNAME="reviewer", INSUNITS=4, LUPREC=2, CTAB="Model", DWGPREFIX="", DWGNAME="plan.dwg")
        s.newent([Dot(0, "LAYER"), Dot(2, "0"), Dot(70, 0), Dot(62, 7)])
        s.fn = {k[2:].replace("__", "-"): getattr(s, k) for k in dir(s) if k.startswith("f_")}
        s.fn.update({"+": lambda *a: sum(need(x, NUM, "+") for x in a), "*": lambda *a: math.prod(need(x, NUM, "*") for x in a), "-": s.minus, "/": s.div,
            "=": s.eq, "/=": lambda a, b: truth(not s.eq(a, b)), "<": lambda *a: s.cmp(a, lambda x, y: x < y), ">": lambda *a: s.cmp(a, lambda x, y: x > y),
            "<=": lambda *a: s.cmp(a, lambda x, y: x <= y), ">=": lambda *a: s.cmp(a, lambda x, y: x >= y), "1+": lambda a: a + 1, "1-": lambda a: a - 1, "~": lambda a: ~a})
    # evaluator (dynamic scope, as in AutoLISP)
    def run(s, src):
        r = None
        for f in parse(src): r = s.ev(f)
        return r
    def ev(s, x):
        if isinstance(x, Sym): return {"t": T, "nil": None, "pi": math.pi}.get(str(x), s.env.get(str(x)))
        if not isinstance(x, list): return x
        op, a = x[0], x[1:]
        if isinstance(op, Sym):
            sp = getattr(s, "s_" + op.replace("-", "_"), None)
            if sp: return sp(a)
            f = s.env.get(str(op)) or s.fn.get(str(op))
            if f is None: raise LispError("no function definition: " + op)
        else: f = s.ev(op)
        return s.call(f, [s.ev(y) for y in a])
    def call(s, f, args):
        if isinstance(f, Sym):
            f2 = s.env.get(str(f)) or s.fn.get(str(f))
            if f2 is None: raise LispError("no function definition: " + f)
            f = f2
        if isinstance(f, list) and f[0] == "lambda": f = Lambda(f[1] or [], f[2:])
        if not isinstance(f, Lambda): return f(*args)
        if len(args) != len(f.args): raise LispError("wrong number of arguments")
        names = f.args + f.locals; old = {n: s.env.get(n) for n in names}
        s.env.update(zip(f.args, args)); s.env.update({n: None for n in f.locals})
        try: return s.body(f.body)
        finally: s.env.update(old)
    def body(s, b):
        r = None
        for y in b: r = s.ev(y)
        return r
    def s_quote(s, a): return a[0]
    def s_defun(s, a): s.env[str(a[0])] = Lambda(a[1] or [], a[2:]); return a[0]
    def s_setq(s, a):
        assert len(a) % 2 == 0, "setq needs pairs"
        for n, v in zip(a[::2], a[1::2]): r = s.env[str(n)] = s.ev(v)
        return r
    def s_if(s, a):
        assert 2 <= len(a) <= 3, f"if with {len(a)} parts"
        return s.ev(a[1]) if s.ev(a[0]) is not None else (s.ev(a[2]) if len(a) > 2 else None)
    def s_cond(s, a):
        for c in a:
            v = s.ev(c[0])
            if v is not None: return s.body(c[1:]) if c[1:] else v
    def s_and(s, a): return truth(all(s.ev(y) is not None for y in a))
    def s_or(s, a): return truth(any(s.ev(y) is not None for y in a))
    def s_progn(s, a): return s.body(a)
    def s_lambda(s, a): return Lambda(a[0] or [], a[1:])
    def s_while(s, a):
        r, k = None, 0
        while s.ev(a[0]) is not None:
            r = s.body(a[1:]); k += 1
            if k > 10000: raise LispError("endless loop")
        return r
    def s_repeat(s, a):
        r = None
        for _ in range(need(s.ev(a[0]), int, "repeat")): r = s.body(a[1:])
        return r
    def s_foreach(s, a):
        n = str(a[0]); old = s.env.get(n); r = None
        for v in s.ev(a[1]) or []: s.env[n] = v; r = s.body(a[2:])
        s.env[n] = old; return r
    # numbers and lists
    def minus(s, a, *b): return -a if not b else a - sum(b)
    def div(s, a, *b):
        for y in b: a = int(a / y) if isinstance(a, int) and isinstance(y, int) else a / y
        return a
    def eq(s, *a): return truth(all(x == y for x, y in zip(a, a[1:])))
    def cmp(s, a, f):
        for x in a: need(x, NUM + (str,), "compare")
        return truth(all(f(x, y) for x, y in zip(a, a[1:])))
    def f_abs(s, a): return abs(a)
    def f_min(s, *a): return min(a)
    def f_max(s, *a): return max(a)
    def f_rem(s, a, b): return int(math.fmod(a, b))
    def f_fix(s, a): return int(a)
    def f_float(s, a): return float(a)
    def f_sqrt(s, a): return math.sqrt(a)
    def f_sin(s, a): return math.sin(a)
    def f_cos(s, a): return math.cos(a)
    def f_logand(s, a, b): return a & b
    def f_list(s, *a): return lst(list(a))
    def f_cons(s, a, b): return cons(a, b)
    def f_car(s, a): return None if a is None else a.a if isinstance(a, Dot) else need(a, list, "car")[0]
    def f_cdr(s, a): return None if a is None else a.b if isinstance(a, Dot) else lst(need(a, list, "cdr")[1:])
    def f_cadr(s, a): return s.f_car(s.f_cdr(a))
    def f_cddr(s, a): return s.f_cdr(s.f_cdr(a))
    def f_caar(s, a): return s.f_car(s.f_car(a))
    def f_cdar(s, a): return s.f_cdr(s.f_car(a))
    def f_cadar(s, a): return s.f_car(s.f_cdr(s.f_car(a)))
    def f_caadr(s, a): return s.f_car(s.f_cadr(a))
    def f_caddr(s, a): return s.f_car(s.f_cddr(a))
    def f_cdddr(s, a): return s.f_cdr(s.f_cddr(a))
    def f_cadddr(s, a): return s.f_car(s.f_cdddr(a))
    def f_nth(s, n, l): return (l or [])[n] if n < len(l or []) else None
    def f_length(s, l): return len(l or [])
    def f_reverse(s, l): return lst((l or [])[::-1])
    def f_append(s, *a): return lst([y for l in a for y in (l or [])])
    def f_member(s, x, l): return lst(l[l.index(x):]) if l and x in l else None
    def f_assoc(s, k, l): return next((p for p in l or [] if (p.a if isinstance(p, Dot) else p[0]) == k), None)
    def f_subst(s, n, o, l): return lst([n if y == o else y for y in l or []])
    def f_mapcar(s, f, *ls): return lst([s.call(f, list(a)) for a in zip(*[l or [] for l in ls])])
    def f_apply(s, f, a): return s.call(f, list(a or []))
    def f_eval(s, x): return s.ev(x)
    def f_read(s, t): return parse(t)[0]
    def f_null(s, a): return truth(a is None)
    f_not = f_null
    def f_equal(s, a, b, fz=0): return truth(abs(a - b) <= fz if isinstance(a, NUM) else a == b)
    def f_vl__sort(s, l, f): return lst(sorted(l or [], key=cmp_to_key(lambda a, b: -1 if s.call(f, [a, b]) else 1)))
    # text
    def f_strcat(s, *a): return "".join(need(x, str, "strcat") for x in a)
    def f_strlen(s, a): return len(need(a, str, "strlen"))
    def f_strcase(s, a, low=None): return a.lower() if low else a.upper()
    def f_substr(s, a, i, n=None): need(a, str, "substr"); return a[i - 1:] if n is None else a[i - 1:i - 1 + n]
    def f_itoa(s, a): return str(need(a, int, "itoa"))
    def f_atoi(s, a): m = re.match(r"\s*[+-]?\d+", a); return int(m.group()) if m else 0
    def f_chr(s, a): return chr(a)
    def f_rtos(s, a, mode=2, prec=2): return f"{need(a, NUM, 'rtos'):.{prec}f}"
    def f_vl__string__search(s, p, t, start=0): i = t.find(p, start); return None if i < 0 else i
    def f_vl__string__translate(s, a, b, t): return t.translate(str.maketrans(a, b))
    def f_wcmatch(s, t, p): return truth(any(q.strip("*") in t for q in p.split(",")))
    def f_princ(s, a=None, f=None): s.out.append(str(a) if a is not None else ""); return a
    # geometry; the UCS is turned by rot
    def f_distance(s, a, b): return math.dist(a, b) if len(a) == len(b) else math.dist(a[:2], b[:2])
    def f_angle(s, a, b): return math.atan2(b[1] - a[1], b[0] - a[0]) % (2 * math.pi)
    def f_polar(s, p, a, d): return [p[0] + d * math.cos(a), p[1] + d * math.sin(a), p[2] if len(p) > 2 else 0.0]
    def f_inters(s, a, b, c, d, on=T):
        r, q = (b[0] - a[0], b[1] - a[1]), (d[0] - c[0], d[1] - c[1]); k = r[0] * q[1] - r[1] * q[0]
        if abs(k) < 1e-12: return None
        t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / k; u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / k
        return [a[0] + t * r[0], a[1] + t * r[1], 0.0] if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9 else None
    def f_trans(s, p, a, b, disp=None):
        if a == b: return p
        r = s.rot if a == 1 else -s.rot; c, n = math.cos(r), math.sin(r)
        return [p[0] * c - p[1] * n, p[0] * n + p[1] * c, float(p[2])]
    # answers: None is Enter, "CANCEL" is Esc
    def ask(s, msg):
        s.out.append(msg)
        if not s.inputs: raise LispError("ran out of answers at " + msg)
        v = s.inputs.pop(0)
        if v == "CANCEL": raise LispError("Function cancelled")
        return v
    def f_getpoint(s, *a):
        v = s.ask(a[-1]); assert v is None or isinstance(v, (tuple, str)), (a[-1], v)
        return [float(v[0]), float(v[1]), 0.0] if isinstance(v, tuple) else v
    def f_getcorner(s, p, m): return s.f_getpoint(p, m)
    def f_getdist(s, m): return s.ask(m)
    f_getint = f_getkword = f_getdist
    def f_getstring(s, sp, m): v = s.ask(m); assert v is None or isinstance(v, str), v; return v or ""
    def f_initget(s, *a): pass
    def f_grdraw(s, a, b, c): pass
    def f_redraw(s): pass
    # drawing database
    def newent(s, d):
        s.n += 1; e = Ename(s.n); s.db[e] = [x for x in d if not (isinstance(x, list) and x[0] == -3)]
        for x in d:
            if isinstance(x, list) and x[0] == -3: s.db[e].append(x)
        return e
    def f_entmakex(s, d):
        assert all(isinstance(x, (Dot, list)) for x in d), d
        for x in d:
            if isinstance(x, list) and x[0] == -3:
                for y in x[1][1:]: assert y.a == 1000 and len(need(y.b, str, "xdata")) <= 255
        return s.newent([y for y in d] + ([Dot(410, s.vars["CTAB"])] if d[0].b not in ("LAYER", "GROUP") else []))
    def f_entmake(s, d): s.f_entmakex(d); return d
    def f_entget(s, e, apps=None): return [Dot(-1, e)] + [x for x in s.db[e] if apps or not (isinstance(x, list) and x[0] == -3)]
    def f_entmod(s, d):
        e = d[0].b; assert isinstance(e, Ename)
        x = [y for y in d[1:] if isinstance(y, list) and y[0] == -3] or [y for y in s.db[e] if isinstance(y, list) and y[0] == -3]
        s.db[e] = [y for y in d[1:] if not (isinstance(y, list) and y[0] == -3)] + x; return d
    def f_entdel(s, e): del s.db[e]; return e
    def f_ssget(s, m, flt): return [e for e, d in s.db.items() if any(isinstance(x, list) and x[0] == -3 for x in d)] or None
    def f_sslength(s, ss): return len(ss)
    def f_ssname(s, ss, i): return ss[i]
    def find(s, tbl, n): return next((e for e, d in s.db.items() if d[0] == Dot(0, tbl) and Dot(2, n) in d), None)
    def f_tblobjname(s, t, n): return s.find(t, n)
    def f_tblsearch(s, t, n): return [Dot(2, n), Dot(41, 1.0)] if t == "STYLE" else (s.db[s.find(t, n)] if s.find(t, n) else None)
    def f_regapp(s, n): pass
    def f_namedobjdict(s): return "NOD"
    def f_dictsearch(s, d, n): return [Dot(-1, n)]
    def f_dictadd(s, d, n, o): assert n not in s.dicts, "group name used twice"; s.dicts[n] = o; return o
    def f_textbox(s, d): t = next(x.b for x in d if x.a == 1); h = next(x.b for x in d if x.a == 40); return [[0.0, 0.0, 0.0], [len(t) * h * 0.85, h, 0.0]]
    # system
    def f_getvar(s, n): return s.vars[n]
    def f_setvar(s, n, v): s.vars[n] = v
    def f_getenv(s, n): return s.osenv.get(n)
    def f_setenv(s, n, v): s.osenv[n] = v
    def f_command(s, *a): s.cmds.append(a)
    def f_findfile(s, n): return None
    def f_getfiled(s, *a): return s.ask(a[0])
    def f_open(s, n, m): s.files[n] = []; return n
    def f_write__line(s, l, f): s.files[f].append(l)
    def f_close(s, f): pass
    def f_vl__filename__mktemp(s, *a): s.n += 1; return f"tmp{s.n}.dcl"
    def f_vl__filename__base(s, n): return n.rsplit(".", 1)[0]
    def f_vl__file__delete(s, n): pass
    def f_vl__load__com(s): pass
    def f_vl__catch__all__apply(s, f, a):
        try: return s.call(f, a or [])
        except LispError as e: return e
    def f_vl__catch__all__error__p(s, x): return truth(isinstance(x, LispError))
    def f_vl__catch__all__error__message(s, x): return str(x)
    # dialogs: each entry in clicks is a list of (key, value) presses for one dialog
    def f_load_dialog(s, n):
        t = "\n".join(s.files[n]); assert t.count("{") == t.count("}"), "DCL braces"; s.dcl = t; return 1
    def f_unload_dialog(s, i): pass
    def f_new_dialog(s, n, i): assert s.dcl.startswith(n + " : dialog"); s.actions, s.tiles = {}, {}; return T
    def f_start_list(s, k): s.tiles[k + "_items"] = []; s.cur = k + "_items"
    def f_add_list(s, t): s.tiles[s.cur].append(t)
    def f_end_list(s): pass
    def f_set_tile(s, k, v): s.tiles[k] = v
    def f_get_tile(s, k): return s.tiles[k]
    def f_action_tile(s, k, a): assert f'key = "{k}"' in s.dcl, "no tile " + k; s.actions[k] = a
    def f_done_dialog(s, r=0): s.res = r
    def f_start_dialog(s):
        s.res = None
        for k, v in s.clicks.pop(0):
            if k == "cancel": return 0
            if v is not None: s.tiles[k] = v
            s.env["$key"], s.env["$value"] = k, v; s.run(s.actions[k])
            if s.res is not None: return s.res
        raise LispError("dialog left open")
    # a command, with its own *error*
    def cmd(s, name, *inputs):
        s.inputs = list(inputs); f = s.env["c:" + name.lower()]
        err = s.env.get("*error*")
        try: s.call(f, [])
        except LispError as e:
            s.env["*error*"] = err
            if "cancelled" not in str(e): raise
            s.call(s.env["rv:error"], [str(e)])
        assert not s.inputs, (name, "answers left over", s.inputs)
    def marks(s): return [d for d in s.db.values() if d[0].b not in ("LAYER", "GROUP")]
    def dxf(s, path):
        import ezdxf
        from ezdxf.lldxf.extendedtags import ExtendedTags
        from ezdxf.lldxf.types import dxftag
        from ezdxf.entities import factory
        doc = ezdxf.new("R2018"); doc.appids.add("RVIEW"); doc.layers.add("REVIEW", color=1); msp = doc.modelspace()
        for d in s.marks():
            tags = []
            for x in d:
                c, v = (x.a, x.b) if isinstance(x, Dot) else (x[0], x[1:])
                if c == 410: continue
                if c == -3: tags += [dxftag(1001, v[0][0])] + [dxftag(1000, y.b) for y in v[0][1:]]; continue
                if c == 50: v = math.degrees(v)  # radians in AutoLISP, degrees in a DXF file
                tags.append(dxftag(c, v))
            tags.insert(1, dxftag(5, doc.entitydb.next_handle()))
            e = factory.load(ExtendedTags(tags), doc); factory.bind(e, doc); msp.add_entity(e)
        assert len(msp) == len(s.marks())
        a = doc.audit(); assert not a.errors and not a.fixes, (a.errors, a.fixes)
        doc.saveas(path); return doc
