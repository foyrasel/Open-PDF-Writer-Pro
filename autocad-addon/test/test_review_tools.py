"""Run with: python3 autocad-addon/test/test_review_tools.py [picture.png]   (needs ezdxf, and matplotlib for the picture)"""
import math, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from acad_sim import Acad, Dot
SRC = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ReviewTools.bundle", "Contents", "ReviewTools.lsp"), encoding="ascii").read()
E = None  # the Enter key

def load(**k):
    a = Acad(**k); a.run(SRC); return a
def types(a): return [d[0].b for d in a.marks()]
def get(d, c): return next((x.b if isinstance(x, Dot) else x[1:] for x in d if (x.a if isinstance(x, Dot) else x[0]) == c), None)
def texts(a): return [get(d, 1) for d in a.marks() if d[0].b == "MTEXT"]

def draw_all(a):
    a.cmd("RVSIZE", 250.0); a.cmd("RVBOX", (0, 0), (3000, 2000), "Check beam size against the schedule on sheet S-201")
    a.cmd("RVCIR", (8000, 0), (11000, 2000), "Check beam"); a.cmd("RVTRI", (16000, 0), (19000, 2000), "Rev")
    for i, n in enumerate(("BOX", "CIR", "TRI")):
        x = i * 8000
        a.cmd("RVC" + n, (x, -5000), (x + 2000, -3500), (x + 5000, -4000), "See note 4")
        a.cmd("RVP" + n, (x, -9000), (x + 2000, -9500), (x + 2400, -8000), (x + 500, -7500), E, (x + 5200, -8500), "Lap 50d")
    a.cmd("RVISSUE", (0, -13000), (3000, -11500), 'Cover is 25, should be 40 {see "S-01"}')
    a.cmd("RVPISSUE", (8000, -13000), (8500, -11500), (11000, -13000), E, "Bars missing"); a.cmd("RVCLOUD", (16000, -13000), (19000, -11500))
    a.cmd("RVNOTE", (1500, -16500), "All levels to be confirmed"); a.cmd("RVHL", (6000, -17000), (9000, -16000)); a.cmd("RVHLP", (10000, -17000), (12000, -16000), (14000, -16500), E)
    a.cmd("RVLEN", (0, -19000), (6000, -19000)); a.cmd("RVLEN", (7000, -21000), (7000, -18500)); a.cmd("RVPER", (9000, -20000), (12000, -20000), (12000, -18500), E)
    a.cmd("RVAREA", (14000, -20500), (19000, -20500), (19000, -18000), (14000, -18000), E); a.cmd("RVANG", (0, -23000), (3000, -23000), (2000, -21000)); a.cmd("RVDIMQ", (14000, -22000), (20000, -22000))
    a.cmd("RVTICK", (500, -25000), (2000, -25000), E); a.cmd("RVCROSS", (4000, -25000), E); a.cmd("RVREV", (6000, -25000), "Beam B4 deepened"); a.cmd("RVCOUNT", (8000, -25000), (9000, -25000), E)
    a.cmd("RVDEL", (11000, -26000), (13000, -24500)); a.cmd("RVMOVE", (14500, -24500), (16000, -24000), (18500, -25800)); a.cmd("RVSTAMP", 2, (4000, -28000)); a.cmd("RVSTAMP", E, (15000, -28000))

def test_everything():
    a = load(); draw_all(a)
    t = texts(a)
    for want in ("6000.00", "4500.00", "Area 12.500 m2\\PPerimeter 15000.00", "45.0%%d", "APPROVED AS NOTED", "MOVE"): assert want in t, (want, t)
    assert any("\\{see" in x for x in t)
    assert "did not accept" not in "".join(a.out)
    a.dxf(os.path.join(tempfile.mkdtemp(), "all.dxf"))

def test_issue_list():
    a = load(); a.env["rv:h"] = 250.0
    a.cmd("RVISSUE", (0, 0), (3000, 1500), "First"); a.cmd("RVISSUE", (5000, 0), (8000, 1500), 'Say "40"'); a.cmd("RVREV", (0, 5000), "Moved")
    a.clicks = [[("list", "1"), ("Accepted", E)], [("csv", E)], [("list", "1"), ("go", E)]]
    a.cmd("RVLIST", "out.csv")
    assert a.files["out.csv"][1:] == ['"Issue","1","Open","First","reviewer","2026-12-23"', '"Issue","2","Accepted","Say ""40""","reviewer","2026-12-23"', '"Revision","1","Open","Moved","reviewer","2026-12-23"']
    assert [get(d, 62) for d in a.marks()] == [30] * 4 + [94] * 4 + [None] * 2
    assert a.cmds[-1][:2] == ("_.ZOOM", "_W")
    a.cmd("RVISSUE", (0, 9000), (3000, 9500), "Third"); assert "#3: Third" in texts(a)

def test_arrow_touches_the_marked_point():
    a = load(); a.env["rv:h"] = 250.0
    a.cmd("RVBOX", (100, 200), (3000, 2000), "Check")
    head = next(d for d in a.marks() if d[0].b == "SOLID")
    assert get(head, 10) == [100.0, 200.0, 0.0]

def test_clouds_bulge_outward():
    a = load(); a.env["rv:h"] = 100.0
    a.cmd("RVCLOUD", (0, 0), (2000, 1000)); a.cmd("RVPCIR", (0, 0), (0, 1000), (2000, 1000), (2000, 0), E, (4000, 0), "x")
    for d in (d for d in a.marks() if d[0].b == "LWPOLYLINE" and get(d, 70) == 1):
        p = [x[1:] for x in d if isinstance(x, list) and x[0] == 10]; b = get(d, 42)
        area = sum(u[0] * v[1] - v[0] * u[1] for u, v in zip(p, p[1:] + p[:1])); assert b * area > 0

def test_turned_ucs():
    a = load(rot=math.radians(30)); a.env["rv:h"] = 100.0
    a.cmd("RVLEN", (0, 0), (1000, 0))
    line, text = a.marks()[0], a.marks()[-1]
    end = [x for x in line if isinstance(x, list) and x[0] == 10][1]
    assert math.isclose(end[1], 1000 * math.cos(math.radians(30))) and math.isclose(get(text, 50), math.radians(30))

def test_cancel_undo_and_clear():
    a = load(); a.env["rv:h"] = 100.0
    for c in ("RVBOX", "RVISSUE", "RVHLP", "RVSTAMP"): a.cmd(c, "CANCEL")
    a.cmd("RVBOX", E); a.cmd("RVCLOUD", (0, 0), (0, 0)); assert not a.marks()
    a.cmd("RVPER", (0, 0), (100, 0), (900, 900), "Undo", (100, 50), E); assert "150.00" in texts(a)
    a.cmd("RVCLEAR", E); assert a.marks()
    a.cmd("RVSHOW"); assert get(a.db[a.find("LAYER", "REVIEW")], 62) == -1
    a.cmd("RVSHOW"); assert get(a.db[a.find("LAYER", "REVIEW")], 62) == 1
    a.cmd("RVCLEAR", "Yes"); assert not a.marks()

def test_tool_window():
    a = load()
    for name, *_ in a.env["rv:tools"]: assert "c:" + name.lower() in a.env, name
    a.env["rv:h"] = 100.0; a.clicks = [[("RVCLOUD", E)]]
    a.cmd("RV", (0, 0), (500, 500)); assert types(a) == ["LWPOLYLINE"]
    assert "Type RV" in "".join(a.out)  # no toolbar in the simulator: falls back to the window

if __name__ == "__main__":
    for n, f in list(globals().items()):
        if n.startswith("test_"): f(); print("ok  ", n)
    if len(sys.argv) > 1:
        import matplotlib; matplotlib.use("Agg")
        from ezdxf.addons.drawing.matplotlib import qsave
        a = load(); draw_all(a); qsave(a.dxf(os.path.join(tempfile.mkdtemp(), "x.dxf")).modelspace(), sys.argv[1], bg="#FFFFFF", dpi=130)
