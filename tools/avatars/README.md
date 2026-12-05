# Avatar model conversion (Microsoft Rocketbox -> GLB)

The realistic characters in `frontend/public/models/avatars/` come from the
[Microsoft Rocketbox avatar library](https://github.com/microsoft/Microsoft-Rocketbox) (MIT licence,
see `frontend/public/models/avatars/LICENSE-Microsoft-Rocketbox.md`).

Conversion (FBX + TGA -> one GLB per character, metres, textures 1024 colour / 512 normal):

1. Sparse-clone the library and fetch the avatars you need (`Assets/Avatars/<group>/<name>/`).
2. Serve a folder containing `convert.html`, `three/` (npm `three`) and `av/` (link to `Assets/Avatars`):
   `python3 -m http.server 8099 --directory <folder>`
3. `python3 convert.py <out_dir> Professions/Business_Male_02 Adults/Male_Adult_19 ...`
   (headless Chromium via Playwright; three.js FBXLoader -> GLTFExporter; fixes the skin root to `Bip01`).
4. `python3 recompress.py <out_dir>/*.glb` (JPEG q80; alpha textures 512 px, palette PNG).
5. Copy to `frontend/public/models/avatars/<key>.glb`, add the key to `backend/app/avatars.py` (`_M`).
6. Thumbnails: run the Vite dev server and call `shot(key)` on `/dev/test.html?thumb=1`
   (saves the Studio gallery images to `public/models/avatars/thumbs/<key>.jpg`).

The engine maps the 3ds Max biped bones (`Bip01_*`) to the pose rig names in `frontend/src/engine/rig.ts`.
