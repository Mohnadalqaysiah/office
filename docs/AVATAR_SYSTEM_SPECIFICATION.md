# Avatar System Specification

Each employee gets a personalised, realistic 3D character that represents them in their company's virtual office. The system is modular: **base body + head/face + hair + clothing pieces + accessories**, all sharing one standard skeleton and one animation set. Arabic and Middle-Eastern dress is a first-class collection, not an add-on.

Related: AVATAR_ASSET_PIPELINE.md, AVATAR_DATA_MODEL.md, AVATAR_CUSTOMIZATION_UI.md, AVATAR_ANIMATION_COMPATIBILITY.md.

## 1. Visual direction (from the provided references)

The reference set is in `references/` (34 images). It defines the target:

| Reference | What we take from it |
|---|---|
| ref_01, ref_11, ref_17, ref_21–23 (scanned Gulf people, thobe/shemagh/abaya, product renders) | **Realism level:** photoreal-lite, natural proportions, real fabric folds, PBR cloth. Not cartoon. |
| ref_04, ref_05, ref_16 (thobe + keffiyeh + agal + sandals; shemagh colourways) | The male Arabian kit is **modular**: thobe, ghutra/shemagh, agal and footwear are separate, swappable pieces, and the shemagh pattern is a texture or colour variant, not a new mesh. |
| ref_24, ref_26, ref_27, ref_29, ref_33 | **Women's modest dress range:** classic black abaya, open abaya with embroidered or lace trim, bell sleeves, belted abaya, hijab in several wraps and colours. |
| ref_22, ref_23, ref_28 | **Modest professional:** hijab + blazer and trousers, long tailored coat + trousers. Professional and Arabic categories overlap and must combine. |
| ref_26 | **Bisht** over a thobe with gold zari trim: a formal layer worn on top. |
| ref_34 (business line-up), ref_10 | International business casual and formal suits on the same base bodies. |
| ref_02, ref_08, ref_13, ref_18, ref_20, ref_21 (inZOI-style, RPM-style, Chinese studio) | **Studio UX:** large centred character, category rail, thumbnail grid, bottom section tabs (Presets · Face · Body · Outfit · Accessories), undo/redo, camera presets. |
| ref_07, ref_09, ref_14, ref_19 (branded polos, name badges) | **Company uniforms:** logo on chest, brand colours, lanyard or name badge. |
| ref_12, ref_19, ref_28, ref_32 (stylised/cartoon renders) | Collected as UX and pose references only. **Not** the target style. The master spec asks for realistic characters. A stylised theme can be a later per-company option, built on the same skeleton. |

**Cultural accuracy rule:** every Arabian item is reviewed before release by at least one reviewer from the region it represents (Saudi, Emirati, Kuwaiti/Gulf, Jordanian, Palestinian). Naming, drape and how items combine must be correct. Examples:

* The red-and-white shemagh is typical for Saudi Arabia and Jordan.
* The plain white ghutra is common across the Gulf.
* The Emirati kandura has a collarless neck with a tassel (tarboosh/farrokha).
* The Palestinian kufiya is a black-and-white pattern with its own cultural significance.
* The bisht is a formal outer cloak, not daily office wear.
* No mixed-up combinations are offered as presets. No caricature faces.

## 2. Scope by release

**R1 (first increment, as requested):**

* 2 base bodies: male and female, realistic, shared skeleton `VC-Humanoid-v1`.
* Face: 6 presets per gender, 8 skin tones, eye colour, brows; beard and moustache options for male (6 styles + colour).
* Hair: 6 styles per gender, with colour (natural palette + custom).
* Body: 3 height presets (scales 0.94 / 1.0 / 1.06) and 3 build presets (blend shapes: slim / regular / broad).
* Clothing (≈ 18 items):
  * Male Arabian: Saudi-collar thobe (5 colours), white ghutra, red shemagh, black agal, bisht (black / beige / brown with gold trim), traditional sandals (na'al).
  * Female Arabian: classic closed abaya, open abaya with trim, 2 hijab wraps (×8 colours).
  * Professional: men's suit (3 colours), shirt and trousers smart casual, women's blazer-and-trouser suit, long tailored modest coat, office shoes.
* Accessories: 2 glasses frames, 1 watch, a name badge, a lanyard.
* Expressions: neutral, smile, focused (blend shapes on the head).
* 6 presets: Arabic male traditional, Arabic female traditional, male business, female business (with an option to add a hijab), male smart casual, female smart casual.
* Avatar Studio (web, desktop + mobile), save and load, use in the office.

**R2:** regional collections (Emirati kandura + ghutra styles, Kuwaiti, Omani dishdasha + kumma/massar, Levantine, Palestinian kufiya), more hair, company uniforms editor, branded clothing upload.

**R3:** photo-to-face (optional, consent-based, processed and then deleted), LOD-tuned crowds, stylised theme.

## 3. Composition model

```
Avatar = BaseBody(gender, skinTone, buildWeights, height)
       + Head(facePreset, morphs, brows, eyes, expression)
       + Hair(styleId, color)  + FacialHair(styleId, color)   [male]
       + Clothing slots:  base_top | base_bottom | full_body | outer_layer | head_cover | head_band | footwear
       + Accessories:     eyewear | wrist | badge | neck
```

**Slot rules** (enforced in the asset metadata, not by hand-written UI logic):

| Item | Occupies | Excludes | Hides body regions |
|---|---|---|---|
| Thobe / abaya / kandura | full_body | base_top, base_bottom | torso, arms_upper, arms_lower*, legs |
| Bisht / tailored coat | outer_layer | — (requires full_body or base_top) | — |
| Ghutra / shemagh | head_cover | hair (back and top) | scalp |
| Agal | head_band | — (requires a ghutra or shemagh) | — |
| Hijab | head_cover | hair (all), earrings | scalp, neck |
| Suit jacket | outer_layer | — | — |

\* Sleeve length decides whether the forearm is hidden.

* **Body region masking:** the base body is split into material regions (or a texture-space mask) so hidden parts are switched off. This avoids skin poking through cloth and saves vertices.
* Compatibility is checked by a **validator** shared by the Studio UI and the backend (`PUT /me/avatar` rejects invalid combinations).

## 4. Runtime architecture (Babylon.js, `packages/avatar-engine`)

```
AvatarAssembler
  ├─ SkeletonPool        one skeleton instance per avatar, cloned from the template
  ├─ AssetCache          GLB per asset id+LOD, loaded once (AssetContainer), refcounted
  ├─ MaterialLibrary     shared PBR materials; per-avatar tint = cheap material instance or vertex colour
  ├─ BodyMasker          toggles body-region submeshes
  ├─ Morpher             MorphTargetManager weights (build, face, expression)
  └─ Attacher            rigid accessories parented to bone TransformNodes (agal, glasses, watch, badge)
AnimationController      shared clips (retargeted once) + procedural pose layer (sit/type alignment)
NameTagRenderer          AR/EN, RTL/LTR, distance scaling, occlusion fade
```

* **Changing clothing does not reload the character.** The assembler disposes only that slot's mesh instance and instantiates the new piece from `AssetCache`, binding it to the **existing** skeleton (`mesh.skeleton = avatar.skeleton`; bone order and names match by contract).
* **Same item on many people:** geometry is shared; only material instances differ. Draw calls are kept low with a texture atlas per collection.
* **LOD:** LOD0 for the Studio and close range; LOD1 at > 8 m; LOD2 at > 20 m (merged single-material mesh baked per appearance in a worker, cached by `appearance_hash`). Beyond 40 m, an impostor billboard.
* **Fallback:** while assets stream in, a neutral silhouette in the right pose is shown, so the office never waits for a character.

## 5. Name tags (spec §5)

* The content is set per company and per viewer: name (AR, EN, or both), job title, department, status dot.
* `dir` is set per string (Arabic RTL, English LTR) with a CSS `unicode-bidi: isolate` wrapper so mixed strings don't break.
* Scale: `clamp(0.7, 14 / distance, 1.1)`. Detail collapses with distance (name only beyond 18 m) and fades when occluded (raycast every 200 ms) or overlapping (screen-space collision pass, nearer tag wins).
* Visibility toggle: all / my department / selected only / none.
* Clicking a character or tag opens the employee panel (existing behaviour, kept).

## 6. Company avatar policies

Covered by `company_avatar_policies` (AVATAR_DATA_MODEL.md):

* Customisation on or off.
* Allowed categories and collections.
* Required items (e.g. a uniform polo during work hours).
* Uniform collections with a logo decal and brand colours.
* A default appearance per gender.
* Who may reset appearances.

The backend validates every saved appearance against the policy. The Studio only shows allowed items, but the backend is the guard.

## 7. Privacy and respect

* Avatars represent people. The system never generates suggestive, mocking or caricatured variants.
* **Recommended product rule (product owner to confirm):** modest-wear items (hijab, abaya, long sleeves) stay available to any employee even when a company restricts collections, and the policy system cannot force them onto anyone. This avoids the platform being used to impose or forbid religious dress.
* Photo-to-face (R3) is opt-in. Photos are deleted after processing.
