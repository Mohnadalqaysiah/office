# Avatar Customization UI (Avatar Studio)

A real 3D editor: every control changes the actual Babylon.js model at once. No mock buttons. The layout follows the reference studios (ref_02, ref_08, ref_13, ref_18, ref_20, ref_21): a large centred character, category navigation, a thumbnail grid and bottom section tabs, adapted to Arabic (RTL) and mobile.

## 1. Entry points

* The first visit to a workspace after accepting an invitation, if customisation is enabled.
* Employee portal → **My avatar**.
* The admin side (`avatars.reset`): open an employee's avatar in read-only mode, or apply a preset.

## 2. Desktop layout (≥ 1024 px, RTL shown; LTR mirrors)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ ← رجوع   استوديو الشخصية     [↶ ↷] [⟲ إعادة] [🎲 عشوائي]  [📷 أمام|جانب|خلف|وجه] [حفظ] │
├──────────────┬──────────────────────────────────────────┬─────────────────────┤
│ CATEGORY     │                                          │ PROFILE             │
│ RAIL         │         3D VIEWPORT (Babylon)            │ Name on tag (AR/EN) │
│  عربي        │   orbit · pinch zoom · auto-frame        │ Gender  ♂ ♀         │
│  رسمي        │   turntable button · studio lighting     │                     │
│  كاجوال      │   pose preview: وقوف/مشي/جلوس/طباعة      │ ITEM OPTIONS        │
│  إكسسوارات   │                                          │ colours / pattern   │
│ ITEM GRID    │                                          │ for selected item   │
│ (thumbnails) │                                          │                     │
├──────────────┴──────────────────────────────────────────┴─────────────────────┤
│   [قوالب جاهزة]  [الوجه]  [الشعر]  [الجسم]  [الملابس]  [الإكسسوارات]             │
└───────────────────────────────────────────────────────────────────────────────┘
```

## 3. Mobile layout (< 768 px)

* The viewport takes the top 55 % (`dvh`-based). One-finger rotate, pinch zoom, double-tap to frame the face.
* Bottom sheet with section tabs (horizontal scroll), then subcategory chips, then a 3-column thumbnail grid. The sheet can be dragged up to 85 %.
* Save is a sticky button. Undo and redo sit in the top bar.

## 4. Sections and controls

| Section | Controls | What changes in 3D |
|---|---|---|
| Presets | Grid of presets (AVATAR_SYSTEM_SPECIFICATION.md §2): Arabic traditional (m/f), business (m/f), smart casual (m/f) | Full document applied, with a 300 ms cross-fade |
| Face | Face presets, skin tone swatches (8), eye colour, brows, expression (neutral / smile / focused); advanced sliders (jaw, nose width, cheek) behind "More" | Morph weights, material params |
| Hair | Styles grid (filtered by headwear: hidden or "under ghutra/hijab" variant), colour palette + picker; facial hair (male) | Swap hair mesh; tint |
| Body | Height (short / regular / tall), build (slim ↔ broad slider) | Skeleton scale (uniform, plus a leg ratio), morph targets |
| Clothing | Subcategories: **عربي تقليدي** (Thobe · Shemagh/Ghutra · Agal · Bisht · Abaya · Hijab · Footwear), **رسمي** (Suits · Blazers · Shirts · Trousers · Modest professional), **كاجوال**, **زي الشركة** (if the company has uniforms) | Swap the slot mesh on the existing skeleton; tints, patterns |
| Accessories | Glasses, watches, badge or lanyard | Attach to bone |

**Item options panel** (for the selected item): colour swatches from the item's `tint_slots.palette` plus a custom picker (if the policy allows); pattern selector (shemagh: red-white, black-white, plain white); trim colour locked when the item defines it (e.g. the bisht's gold zari).

**Rules feedback:** choosing an agal without a ghutra or shemagh auto-adds a white ghutra, with a toast "أُضيفت الغترة لأن العقال يُلبس فوقها". Choosing an abaya removes the top and bottom (the slots are shown). Items not allowed by the company policy are hidden; if the policy requires a uniform, a lock icon shows "مطلوب من الشركة".

## 5. Behaviour

* **Instant preview:** all edits mutate an in-memory `vc.avatar/1` document. `AvatarAssembler.apply(diff)` swaps only the changed parts (no full reload). Assets are prefetched when a thumbnail is hovered or comes into view.
* **Undo/redo:** a stack of document snapshots (max 50). The keyboard shortcuts (Ctrl/Cmd + Z / Shift + Z) are also shown on buttons.
* **Randomise:** a valid random document within the policy and gender, with a sensible palette (no clashing).
* **Reset:** back to the last saved revision. "Use company default" is a separate action.
* **Pose preview:** stand / walk / sit / sit + type / meeting / coffee loop, using the same animation controller as the office (proves deformation).
* **Camera presets:** front, side, back, face close-up, full body. Turntable toggle.
* **Save:** `PUT /me/avatar` → success toast → the office updates for everyone via WS `avatar.updated`. Validation errors from the server show inline at the offending item.
* **Unsaved changes guard** when leaving the page.
* **Accessibility:** every thumbnail has an Arabic and English label; keyboard navigation through the grid; colour swatches have names; reduced-motion disables the turntable.

## 6. Admin: company avatar policy screen (`avatars.policy.manage`)

* Toggle customisation; pick allowed categories and collections (a checklist with preview thumbnails).
* **Uniforms:** create a uniform collection by picking base garments (polo, blazer, abaya, thobe) + brand colours + a logo upload (PNG/SVG, placed on the decal slot, live preview on both base bodies) + optional name badge with the company logo (ref_07, ref_14, ref_19).
* Default appearance per gender (pick a preset or design in the Studio).
* Name tag settings: language (AR / EN / both), show title, show department.
* Upload branded clothing GLB (plan-gated): goes through validation and platform review (AVATAR_ASSET_PIPELINE.md §5), and shows its status.

## 7. Performance budget in the Studio

* First meaningful character in ≤ 2.5 s on a 4G phone (base body LOD1 first, then LOD0).
* Item swap ≤ 150 ms when cached, ≤ 800 ms on first load of a 1–2 MB item.
* The Studio renders one avatar at LOD0 with a high-quality environment (IBL `.env`, soft shadow, SSAO on desktop only).
