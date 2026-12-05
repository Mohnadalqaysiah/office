# Avatar Asset Pipeline

How 3D character assets are sourced, built, validated, delivered and versioned.

## 1. Sourcing options (decide before production)

The reference renders (ref_04, ref_05, ref_16, ref_17, ref_21, ref_23, ref_26, ref_33) look like marketplace products and scans. Before buying anything, check:

| Check | Why |
|---|---|
| **Rigged, not posed** | Posed scans (ref_01, ref_11, ref_21) are frozen statues. They can't walk or sit. Only "rigged" or "animation-ready" products are usable. |
| **Licence allows real-time use in a web app** | A browser downloads GLB files, so the files are extractable. Many standard stock licences forbid that or require the asset to be "embedded and protected". The licence must say interactive/real-time/web use is allowed for a commercial SaaS with unlimited end users. Get it in writing for anything unclear. |
| **Modular** | One merged mesh (body + thobe) can't be customised. We need separate garments, or the source files to separate them. |
| **Topology and polycount** | Film-quality assets (1–5 M triangles, 4K textures) must be retopologised for real time. |

**Recommended paths (in order of control):**

1. **Commission** a 3D character artist to build the two base bodies and the R1 clothing to this pipeline, with full IP assignment to the company. This is the best fit for the Arabic collection, where accuracy matters and off-the-shelf quality varies.
2. **Licensed character system:** a creator tool whose licence explicitly permits exporting characters and clothing for real-time commercial apps (for example Reallusion Character Creator with the appropriate export licence, or MakeHuman base meshes, which are CC0). Clothing is then authored in Marvelous Designer or CLO and retopologised.
3. **Marketplace garments** (thobe, abaya, shemagh) bought with a real-time licence, then refit and re-rigged to `VC-Humanoid-v1`.

**Current state (Dec 2026):** the placeholders (Ready Player Me sample, Mixamo X Bot) and the procedural garments were replaced by 20 realistic, rigged characters from the Microsoft Rocketbox library (MIT licence; includes thobe with shemagh/ghutra/kufi, abaya with hijab, hijab with long dress, business and casual wear). Each character is one GLB (`frontend/public/models/avatars/<key>.glb`, ~1.7 MB); the appearance document is `vc.avatar/2` (`model` key). Conversion steps: `tools/avatars/README.md`. Clothing colours are baked into the textures; per-garment customisation needs the modular route below.

## 2. Standard skeleton: `VC-Humanoid-v1`

* Mixamo-compatible bone names without prefix (`Hips, Spine, Spine1, Spine2, Neck, Head, HeadTop_End, Left/RightShoulder, Arm, ForeArm, Hand, finger chains ×3, UpLeg, Leg, Foot, ToeBase`). This is the naming the current procedural animator already uses, so the existing code keeps working.
* Optional extra bones (allowed, ignored by the base clips): `skirt_F_01..03`, `skirt_B_01..03`, `skirt_L_01..02`, `skirt_R_01..02` for long garments, plus `cloak_L/R` for the bisht. They are driven procedurally (AVATAR_ANIMATION_COMPATIBILITY.md §4).
* Rest pose: A-pose 45°, Y-up, facing +Z in glTF, units in metres, base body height 1.75 m (male) / 1.65 m (female) before height presets.
* One template skeleton per gender. Bone **order** is fixed by `skeleton.json` so clothing skins bind to any avatar's skeleton by index.

## 3. Asset production rules

| Asset | Tris (LOD0 / LOD1 / LOD2) | Textures | Notes |
|---|---|---|---|
| Base body (incl. head) | 20k / 8k / 2.5k | 2K albedo, normal, ORM; head 2K | Body split into mask regions: head, neck, torso, arms_upper, arms_lower, hands, legs, feet |
| Hair | 6–12k cards / 4k / 1k | 1K atlas with alpha | alpha-test plus a dithered fade, no sorted blend |
| Thobe / abaya | 6–9k / 3k / 1k | 2K (fabric detail via tiling detail-normal) | skirt weights blended across both legs plus skirt bones |
| Shemagh / ghutra | 3–4k / 1.5k / 0.5k | 1K pattern + mask (colourway = tint/pattern map) | weighted to Head, Neck, Spine2, shoulders |
| Agal | 1.5k / 0.6k | shared | rigid, attached to the Head bone |
| Bisht | 5k / 2k | 2K + zari trim atlas | weighted to Spine2, shoulders, arms, cloak bones |
| Suit jacket / blazer | 6k / 3k / 1k | 2K | |
| Shoes / sandals | 1.5k each | 1K shared atlas | |
| Glasses, watch, badge | ≤ 1k | shared 1K atlas | rigid |

* PBR metal/rough, one material per item where possible. Fabrics share **detail tiles** (cotton weave, wool, crepe, chiffon) to keep textures small.
* Colour variants are **not** new textures: albedo = `base × tint` with a mask channel for trims (e.g. the bisht's gold trim stays gold when the cloth is recoloured).
* Shemagh colourways (red/white, black/white, plain white) = pattern texture + 2 tint colours.
* Logo decals for company uniforms: a separate decal UV channel (UV1) on tops, with the logo projected into a 512² slot.

## 4. Export and compression

* Blender 4.x → glTF 2.0 (`.glb`), one file per asset per LOD, or LODs in one file with the `MSFT_lod` extension.
* Geometry: **meshopt** compression (`EXT_meshopt_compression`). Textures: **KTX2/Basis Universal** (`KHR_texture_basisu`). Babylon.js supports both.
* Each export runs through `gltf-transform` (dedup, prune, weld, quantise, resize, ktx2).

## 5. Validation (CI step for every asset, and for company uploads)

`asset-validator` (Node, gltf-transform + custom checks) rejects an asset unless:

1. The skeleton matches `VC-Humanoid-v1` names and order (extra skirt/cloak bones allowed).
2. Max 4 influences per vertex, and weights are normalised.
3. Polycount and texture size are within the budget for its slot.
4. No embedded cameras, lights or animations (except approved clips in the animation library).
5. Material count ≤ 2, and the textures are KTX2.
6. Metadata (`asset.json`) is complete: slot, excludes, hides, gender fit, collection, licence id, author.
7. **Deformation test:** headless Babylon renders the item on both base bodies in 8 test poses (stand, walk ×2, sit, sit-type, sit-talk, coffee, phone). Penetration is checked by sampling ray hits body→cloth. Failures are flagged for an artist with the rendered images.

Company uploads (branded clothing) go to the review queue: automated validation, then platform review, before they become visible.

## 6. Storage and delivery

```
assets/global/avatars/{male|female}/body/v3/{lod0,lod1,lod2}.glb
assets/global/clothing/arabian/male/thobe_saudi/v2/...
assets/global/clothing/arabian/female/abaya_open_trim/v1/...
assets/global/clothing/business/...   assets/global/clothing/casual/...
assets/global/accessories/...         assets/global/animations/vc-humanoid-v1/*.glb
assets/orgs/{org_id}/clothing/{asset_id}/v{n}/...   (private, signed URLs)
```

* Global assets are **immutable and content-addressed** (`…/{sha256-prefix}.glb`), served from a CDN with `Cache-Control: public, max-age=31536000, immutable`.
* `catalog.json` (per release) lists every asset with its id, version, URLs per LOD, size, slot rules and thumbnails. The Studio and office load the catalog once and then stream only what is needed.
* Thumbnails are rendered automatically by the validator (512² WebP, transparent background) for the Studio grid.
* The `.blend` source files live in a separate LFS or asset repository, not in the app repo.
