import base64, json, sys
from playwright.sync_api import sync_playwright
import struct
def fix_skeleton(d):
    """skins[].skeleton must be the common root of all joints (Babylon relies on it): point it at Bip01."""
    L = struct.unpack('<I', d[12:16])[0]; j = json.loads(d[20:20 + L]); rest = d[20 + L:]
    root = next(i for i, n in enumerate(j['nodes']) if n.get('name') == 'Bip01')
    for sk in j['skins']: sk['skeleton'] = root
    js = json.dumps(j, separators=(',', ':')).encode(); js += b' ' * ((4 - len(js) % 4) % 4)
    body = struct.pack('<II', len(js), 0x4E4F534A) + js + rest
    return d[:8] + struct.pack('<I', 12 + len(body)) + body
out = sys.argv[1]; items = sys.argv[2:]
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); pg.on("console", lambda m: print("console:", m.text[:200]) if m.type == "error" else None)
    pg.goto("http://localhost:8099/convert.html"); pg.wait_for_function("window.ready")
    for it in items:
        d, n = it.split("/")
        r = pg.evaluate("([d,n]) => convert(d,n,{color:1024,normal:512})", [d, n])
        data = fix_skeleton(base64.b64decode(r["b64"])); open(f"{out}/{n}.glb", "wb").write(data)
        print(n, f"{len(data)/1e6:.2f} MB", json.dumps(r["report"]))
    b.close()
