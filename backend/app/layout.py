"""Office layout documents (schema vc.office-layout/1).

The 3D engine contains NO office geometry: it interprets this document. The default
template reproduces the original simulator office. Desk items carry a `ref` that links
to rows in the `desks` table, so assignments survive layout edits.
"""
import math

W, D = 22, 14


def _bench(prefix, cx, cz, per, items):
    refs = []
    for i in range(per):
        x = round(cx + (i - (per - 1) / 2) * 1.42, 3)
        for row, (dz, h) in enumerate([(-0.38, 0.0), (0.38, math.pi)]):
            ref = f"{prefix}{'AB'[row]}{i + 1}"
            items.append({"t": "desk", "ref": ref, "x": x, "z": round(cz + dz, 3), "h": round(h, 4), "kind": "bench"})
            refs.append(ref)
    for i in range(math.ceil(per / 2)):
        x = cx + (i - (math.ceil(per / 2) - 1) / 2) * 2.8
        items.append({"t": "lamp", "x": round(x, 3), "z": cz})
    return refs


def default_layout(size_band: str = "11-50") -> dict:
    big = size_band in ("51-200", "201-1000", "1000+")
    items: list[dict] = []
    # reception
    items += [{"t": "logoWall", "x": 0, "z": -8.3}, {"t": "reception", "x": 0, "z": -10.3},
              {"t": "desk", "ref": "REC-1", "x": 0, "z": -9.95, "h": math.pi, "kind": "reception"},
              {"t": "sofa", "x": -7.5, "z": -12.9, "h": 0, "len": 2.4, "m": "sofa2"},
              {"t": "sofa", "x": 7.5, "z": -12.9, "h": 0, "len": 2.4, "m": "sofa2"},
              {"t": "roundTable", "x": -7.5, "z": -11.6, "r": 0.4, "hgt": 0.42},
              {"t": "roundTable", "x": 7.5, "z": -11.6, "r": 0.4, "hgt": 0.42}]
    for x, z, s, d in [(-3.2, -13.3, 1.2, 1), (3.2, -13.3, 1.2, 1), (-10.5, -13.2, 1.1, 0), (10.5, -13.2, 1.1, 0)]:
        items.append({"t": "plant", "x": x, "z": z, "s": s, "dark": bool(d)})
    # open work area: two bench clusters
    _bench("A-", -1, -3.4, 4, items)
    _bench("B-", -0.3, 3.2, 4, items)
    for x, z in [(-5.2, -3.4), (4.2, -3.4), (-4.3, 3.2), (3.6, 3.2)]:
        items.append({"t": "plant", "x": x, "z": z, "s": 1.0})
    items.append({"t": "whiteboard", "x": -7.8, "z": -1})
    # east wing: management offices, or two more clusters for bigger companies
    if big:
        _bench("C-", 15.2, -5.2, 4, items)
        _bench("D-", 15.2, 0.4, 4, items)
    else:
        for i, z in enumerate([-6.0, -2.4, 1.2]):
            items.append({"t": "desk", "ref": f"M-{i + 1}", "x": 14.4, "z": z, "h": -math.pi / 2, "kind": "exec"})
            items.append({"t": "simpleChair", "x": 13.0, "z": z - 0.4, "h": math.pi / 2, "m": "chairFab"})
        items += [{"t": "shelf", "x": 21.6, "z": -4.5, "h": -math.pi / 2, "w": 2.2},
                  {"t": "shelf", "x": 21.6, "z": -0.5, "h": -math.pi / 2, "w": 2.2}]
    items += [{"t": "plant", "x": 10.2, "z": -7.4, "s": 1.2, "dark": True}, {"t": "plant", "x": 10.2, "z": 2.8, "s": 1.2, "dark": True},
              {"t": "art", "x": 21.88, "y": 1.7, "z": -8.6, "h": -math.pi / 2, "w": 1.4, "hh": 1.0,
               "colors": ["#e9e4da", "#c56b3f", "#2d4b5a", "#d8b25a"]}]
    # meeting room (NE)
    items += [{"t": "glassWall", "x0": 9.2, "z0": 4.2, "x1": 9.2, "z1": D},
              {"t": "glassWall", "x0": 11.0, "z0": 4.2, "x1": W, "z1": 4.2},
              {"t": "meetingTable", "x": 15.6, "z": 9.2}, {"t": "tv", "x": W - 0.12, "z": 9.2},
              {"t": "plant", "x": 20.8, "z": 13.2, "s": 1.1, "dark": True}, {"t": "plant", "x": 10.0, "z": 13.2, "s": 1.1, "dark": True}]
    meeting = []
    for i in range(4):
        x = 13.5 + i * 1.4
        meeting += [{"x": x, "z": 7.95, "h": 0, "pose": "sitTalk"}, {"x": x, "z": 10.45, "h": math.pi, "pose": "sitTalk"}]
    for s in meeting:
        items.append({"t": "chair", "x": s["x"], "z": s["z"], "h": s["h"]})
    # break room (NW)
    items += [{"t": "glassWall", "x0": -9.2, "z0": 4.2, "x1": -9.2, "z1": 10.5},
              {"t": "glassWall", "x0": -W, "z0": 4.2, "x1": -12.4, "z1": 4.2}, {"t": "kitchen", "x": -W, "z": 9.6}]
    brk = [{"x": -W + 1.35, "z": z, "h": -math.pi / 2, "pose": "coffee"} for z in (7.6, 9.0, 10.4, 11.8)]
    for tx, tz in [(-16, 7.6), (-16, 11.2), (-12.6, 9.4)]:
        items.append({"t": "roundTable", "x": tx, "z": tz, "r": 0.5})
        for k in range(3):
            a = k * math.pi * 2 / 3 + 0.4
            sx, sz = tx + math.sin(a) * 0.85, tz + math.cos(a) * 0.85
            h = math.atan2(tx - sx, tz - sz)
            items.append({"t": "simpleChair", "x": round(sx, 3), "z": round(sz, 3), "h": round(h, 4)})
            brk.append({"x": round(sx, 3), "z": round(sz, 3), "h": round(h, 4), "pose": "sitTalk"})
    items.append({"t": "sofa", "x": -14.5, "z": 13.3, "h": math.pi, "len": 2.6, "m": "sofa"})
    brk += [{"x": -15.1, "z": 13.1, "h": math.pi, "pose": "sitIdle"}, {"x": -13.9, "z": 13.1, "h": math.pi, "pose": "sitIdle"}]
    items += [{"t": "plant", "x": -9.9, "z": 13.3, "s": 1.2, "dark": True}, {"t": "plant", "x": -W + 0.6, "z": 4.8, "s": 1.0},
              {"t": "art", "x": -W + 0.12, "y": 1.8, "z": 0.5, "h": math.pi / 2, "w": 2.0, "hh": 1.2,
               "colors": ["#d9e3e6", "#5b8c85", "#e6b655", "#2d3b48"]}]
    # lounge (SW)
    items += [{"t": "sofa", "x": -17, "z": -5.2, "h": math.pi / 2, "len": 2.4, "m": "sofa"},
              {"t": "sofa", "x": -12.5, "z": -5.2, "h": -math.pi / 2, "len": 2.4, "m": "sofa"},
              {"t": "roundTable", "x": -14.75, "z": -5.2, "r": 0.45, "hgt": 0.42},
              {"t": "plant", "x": -20.8, "z": -1.2, "s": 1.3, "dark": True}, {"t": "plant", "x": -20.8, "z": -9.2, "s": 1.2},
              {"t": "plant", "x": -10.6, "z": -1.0, "s": 1.0}, {"t": "shelf", "x": -14.5, "z": -0.6, "h": 0, "w": 2.6},
              {"t": "art", "x": -W + 0.12, "y": 1.7, "z": -5.2, "h": math.pi / 2, "w": 2.4, "hh": 1.3,
               "colors": ["#efe9df", "#3a5a6c", "#c9774a", "#a9b8a0"]}]
    away = [{"x": -19.3, "z": -2.6, "h": 0.6, "pose": "phone"}, {"x": -15.2, "z": -2.2, "h": 2.6, "pose": "phone"},
            {"x": -19.5, "z": -8.4, "h": 0.3, "pose": "phone"}, {"x": -13.0, "z": -8.6, "h": -0.5, "pose": "phone"},
            {"x": -16.8, "z": -9.6, "h": 0.1, "pose": "phone"}]
    return {
        "schema": "vc.office-layout/1", "template": "default_open_plan_v1" + ("_large" if big else ""), "units": "m",
        "shell": {"w": W, "d": D, "h": 3.2, "door": {"x": 0, "width": 2.8}},
        "floors": [{"rect": [-W, -D, W, D], "m": "wood"}, {"rect": [-8, -8, 8, 6.6], "m": "carpet"},
                   {"rect": [-W, -D, W, -8.6], "m": "terrazzo"}, {"rect": [9.3, 4.2, W, D], "m": "carpet"}],
        "items": items,
        "spots": {"break": brk, "meeting": meeting, "away": away, "outside": {"x": 0, "z": -19.5}},
    }


def desk_refs(layout: dict) -> list[str]:
    return [i["ref"] for i in layout.get("items", []) if i.get("t") == "desk"]


def validate_layout(doc: dict) -> list[str]:
    errs = []
    if doc.get("schema") != "vc.office-layout/1":
        errs.append("schema must be vc.office-layout/1")
    refs = desk_refs(doc)
    if len(refs) != len(set(refs)):
        errs.append("duplicate desk refs")
    for it in doc.get("items", []):
        for k in ("x", "z"):
            if k in it and not (-30 <= float(it[k]) <= 30):
                errs.append(f"item out of bounds: {it.get('t')}")
    if len(doc.get("items", [])) > 2000:
        errs.append("too many items")
    return errs
