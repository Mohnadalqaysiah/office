"""Re-encode GLB images: JPEG q=80 (colour/normal), PNG alpha textures kept but optimised. Rebuilds the binary chunk."""
import io, json, struct, sys
from PIL import Image

def pad(b, n=4, fill=b'\x00'): return b + fill * ((n - len(b) % n) % n)

def run(path):
    d = open(path, 'rb').read()
    L = struct.unpack('<I', d[12:16])[0]; j = json.loads(d[20:20 + L])
    off = 20 + L; BL = struct.unpack('<I', d[off:off + 4])[0]; binc = d[off + 8: off + 8 + BL]
    img_views = {im['bufferView']: i for i, im in enumerate(j.get('images', [])) if 'bufferView' in im}
    out = bytearray(); new_views = []
    for vi, bv in enumerate(j['bufferViews']):
        data = binc[bv.get('byteOffset', 0): bv.get('byteOffset', 0) + bv['byteLength']]
        if vi in img_views:
            im = j['images'][img_views[vi]]
            pil = Image.open(io.BytesIO(data)); buf = io.BytesIO()
            if pil.mode in ('RGBA', 'LA') and pil.getchannel('A').getextrema()[0] < 250:
                if pil.width > 512: pil = pil.resize((512, 512), Image.LANCZOS)
                pil.convert('RGBA').quantize(256, method=Image.Quantize.FASTOCTREE).save(buf, 'PNG', optimize=True); im['mimeType'] = 'image/png'
            else:
                pil.convert('RGB').save(buf, 'JPEG', quality=80, optimize=True, progressive=True); im['mimeType'] = 'image/jpeg'
            if len(buf.getvalue()) < len(data): data = buf.getvalue()
            else: im['mimeType'] = im['mimeType']
        while len(out) % 4: out.append(0)
        nb = dict(bv); nb['byteOffset'] = len(out); nb['byteLength'] = len(data); new_views.append(nb); out += data
    j['bufferViews'] = new_views; j['buffers'][0]['byteLength'] = len(out)
    js = pad(json.dumps(j, separators=(',', ':')).encode(), fill=b' '); bb = pad(bytes(out))
    body = struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(bb), 0x004E4942) + bb
    open(path, 'wb').write(b'glTF' + struct.pack('<II', 2, 12 + len(body)) + body)

for p in sys.argv[1:]: run(p)
