# Avatar Data Model

Asset **files** live in object storage or the CDN. The database stores **references and configuration** only.

## 1. Tables

```sql
-- Catalog (global or company-owned) --------------------------------------
clothing_collections (
  id uuid pk,
  owner_kind text not null,              -- PLATFORM | ORGANIZATION
  organization_id uuid null,             -- set when owner_kind = ORGANIZATION (RLS applies)
  key text, name_ar text, name_en text,
  category text not null,                -- ARABIAN | BUSINESS | CASUAL | UNIFORM | ACCESSORIES
  region text null,                      -- SA | AE | KW | QA | BH | OM | JO | PS | LEVANT | GULF | INTL
  status text not null,                  -- DRAFT | IN_REVIEW | PUBLISHED | RETIRED
  sort int, created_at, updated_at,
  check ((owner_kind = 'PLATFORM') = (organization_id is null))
)

avatar_assets (
  id uuid pk,
  owner_kind text not null, organization_id uuid null,
  collection_id uuid null fk,
  kind text not null,       -- BODY | HEAD | HAIR | FACIAL_HAIR | CLOTHING | ACCESSORY | ANIMATION
  slot text null,           -- full_body | base_top | base_bottom | outer_layer | head_cover | head_band | footwear | eyewear | wrist | badge | neck
  gender_fit text not null, -- MALE | FEMALE | UNISEX
  key text, name_ar text, name_en text,
  version int not null,
  storage_prefix text not null,          -- e.g. global/clothing/arabian/male/thobe_saudi/v2/
  lods jsonb not null,                   -- [{lod:0,url,bytes,tris},...]
  thumbnail_url text,
  rules jsonb not null,                  -- {excludes:[...], requires:[...], hides_regions:[...]}
  tint_slots jsonb,                      -- [{key:"cloth", default:"#ffffff", palette:[...]}, {key:"trim", locked:true}]
  pattern_options jsonb,                 -- shemagh patterns etc.
  license_ref text not null,             -- links to the licence record (contract, marketplace order id)
  validation_report jsonb, status text not null,  -- IN_REVIEW | PUBLISHED | REJECTED | RETIRED
  created_at
)

avatar_presets (
  id uuid pk, owner_kind, organization_id null,
  key text, name_ar, name_en, gender text,
  appearance jsonb not null,             -- same schema as avatar_appearances.document
  thumbnail_url, is_default_for_gender bool, sort int
)

-- Per person ---------------------------------------------------------------
avatars (
  id uuid pk, organization_id uuid not null,
  membership_id uuid not null unique fk,           -- one avatar per membership (per company)
  current_appearance_id uuid null fk,
  created_at, updated_at
)
avatar_appearances (
  id uuid pk, organization_id uuid not null, avatar_id uuid not null fk,
  rev int not null,                      -- increments on each save
  document jsonb not null,               -- see §2
  appearance_hash text not null,         -- sha256 of the canonical document (LOD bake cache key)
  catalog_version text not null,
  created_by_membership_id uuid,         -- self, or an admin on reset
  created_at,
  unique (avatar_id, rev)
)
avatar_body_configurations ( -- optional normalised mirror of document.body for analytics/validation
  appearance_id pk fk, organization_id, gender, height_preset, build jsonb, skin_tone text)

company_avatar_policies (
  organization_id uuid pk,
  customization_enabled bool default true,
  allowed_categories text[] default '{ARABIAN,BUSINESS,CASUAL,ACCESSORIES}',
  allowed_collection_ids uuid[] null,    -- null = all published platform collections in allowed categories
  required_items jsonb default '[]',     -- e.g. [{"slot":"base_top","collection_key":"acme_uniform"}]
  default_preset_male uuid null, default_preset_female uuid null,
  name_tag jsonb default '{"lang":"both","show_title":true,"show_department":true}',
  updated_by_membership_id, updated_at
)
```

All tables with `organization_id` get the standard RLS policy (TENANT_ISOLATION.md §3). For the **catalog** tables, the read policy is:

```sql
USING (owner_kind = 'PLATFORM' OR organization_id = current_setting('app.current_org', true)::uuid)
```

Writes to `PLATFORM` rows are only possible through `vc_platform`. A company can therefore read platform assets plus its own, and never another company's (test T20).

**The spec's entity names map to tables like this:** Avatar → `avatars`; AvatarPreset → `avatar_presets`; AvatarAppearance → `avatar_appearances`; AvatarBodyConfiguration → `avatar_body_configurations`; AvatarClothing and AvatarAccessory → `avatar_assets` with `kind = CLOTHING | ACCESSORY` (one table so slots and rules are uniform); AvatarAsset → `avatar_assets`; ClothingCollection → `clothing_collections`; CompanyAvatarPolicy → `company_avatar_policies`.

## 2. Appearance document (`vc.avatar/1`)

```json
{
  "schema": "vc.avatar/1",
  "gender": "MALE",
  "body": { "asset": "body_male@3", "skin_tone": "st_05", "height": "regular", "build": { "slim": 0.0, "broad": 0.35 } },
  "head": { "face_preset": "m_face_03", "morphs": { "jaw_width": 0.2 }, "eye_color": "#4a3526", "brows": "brow_02", "expression": "smile_soft" },
  "hair": { "asset": "hair_m_short_02@1", "color": "#1b1310" },
  "facial_hair": { "asset": "beard_full_short@1", "color": "#1b1310" },
  "outfit": [
    { "slot": "full_body",  "asset": "thobe_saudi@2",  "tints": { "cloth": "#f4f4f2" } },
    { "slot": "head_cover", "asset": "shemagh@1",      "pattern": "red_white" },
    { "slot": "head_band",  "asset": "agal_black@1" },
    { "slot": "outer_layer","asset": "bisht@1",        "tints": { "cloth": "#1d1a17" } },
    { "slot": "footwear",   "asset": "naal_sandals@1", "tints": { "leather": "#5a3b25" } }
  ],
  "accessories": [ { "slot": "wrist", "asset": "watch_classic@1" }, { "slot": "eyewear", "asset": "glasses_rect@1" } ]
}
```

* Canonicalised (sorted keys, normalised colours), then hashed to `appearance_hash`.
* `asset@version` pins a version. When an asset is retired, a migration maps old ids to replacements.

## 3. Save rules (`PUT /me/avatar`)

The server, inside the tenant context:

1. Validates against the JSON Schema.
2. Resolves every asset id. Each must be PUBLISHED and either platform-owned or owned by **this** organization.
3. Checks the gender fit and the slot rules (excludes, requires) with the same validator module the Studio uses.
4. Checks `company_avatar_policies`: customisation enabled, category and collection allowed, required items present.
5. Writes a new `avatar_appearances` row (`rev + 1`) and moves `avatars.current_appearance_id`.
6. Writes an audit entry (when an admin changed someone else's) and publishes WS `avatar.updated {employee_id, rev}`. Viewers then refetch that appearance.

`POST /employees/{id}/avatar/reset` (permission `avatars.reset`) applies the company default preset as a new revision.
