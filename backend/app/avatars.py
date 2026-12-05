"""Avatar catalog (platform-owned placeholder assets) + server-side appearance validation.

Every asset is referenced by id; `gen` tells the front-end assembler how to produce the mesh.
In R1 garments are procedural skinned meshes bound to the character skeleton; replacing an
entry with `{"glb": "/assets/clothing/.../thobe@2.glb"}` swaps in a final model without
changing the appearance documents or the Studio.
"""
import re

HEX = re.compile(r"^#[0-9a-fA-F]{6}$")

SKIN = ["#f1d3bd", "#e5b896", "#d4a07a", "#c08560", "#a46a46", "#86523a", "#6a3f2c", "#4c2c1f"]
HAIR = ["#1b1310", "#3a2618", "#5b3a22", "#8a5a33", "#b98a55", "#d8c08a", "#7d7d7d", "#e8e8e8"]
CLOTH_WHITE = ["#f6f5f1", "#ece6da", "#d9d5cc", "#c9d6e2", "#d8c3a0", "#8f8a80", "#2e3440", "#1c1c1c"]
DARK = ["#141414", "#1f2633", "#3a2e28", "#4b4f55", "#2f3d35", "#5b2a2a", "#d9cbb3", "#6b5a4a"]
HIJAB = ["#141414", "#2b3a55", "#7a5c58", "#c9a9a6", "#d9cfc1", "#3f5a4b", "#8a6f96", "#f2efe9"]
SUIT = ["#1f2633", "#2c2f33", "#4b4f55", "#5a4636", "#7b8792", "#e9e6df", "#2f3d35", "#3b2f4a"]

CATALOG = {
    "bodies": {
        "body_male": {"gender": "MALE", "name_ar": "رجل", "name_en": "Male", "model": "male"},
        "body_female": {"gender": "FEMALE", "name_ar": "امرأة", "name_en": "Female", "model": "female"},
    },
    "items": {
        # ---- Arabian, male
        "thobe_saudi": {"slot": "full_body", "gender": "MALE", "cat": "ARABIAN", "gen": "robe", "style": "thobe",
                        "name_ar": "ثوب (ياقة سعودية)", "name_en": "Thobe (Saudi collar)", "tints": {"cloth": CLOTH_WHITE}},
        "kandura": {"slot": "full_body", "gender": "MALE", "cat": "ARABIAN", "gen": "robe", "style": "kandura",
                    "name_ar": "كندورة إماراتية", "name_en": "Emirati kandura", "tints": {"cloth": CLOTH_WHITE}},
        "ghutra": {"slot": "head_cover", "gender": "MALE", "cat": "ARABIAN", "gen": "headcloth", "pattern": "plain",
                   "name_ar": "غترة بيضاء", "name_en": "White ghutra", "hides": ["hair"], "tints": {"cloth": ["#f7f7f4", "#efe9dd"]}},
        "shemagh": {"slot": "head_cover", "gender": "MALE", "cat": "ARABIAN", "gen": "headcloth", "pattern": "redwhite",
                    "name_ar": "شماغ أحمر", "name_en": "Red shemagh", "hides": ["hair"], "tints": {}},
        "agal": {"slot": "head_band", "gender": "MALE", "cat": "ARABIAN", "gen": "agal", "requires": ["head_cover"],
                 "name_ar": "عقال", "name_en": "Agal", "tints": {"cord": ["#111111", "#3b2a1e"]}},
        "bisht": {"slot": "outer_layer", "gender": "MALE", "cat": "ARABIAN", "gen": "bisht", "requires_item": ["thobe_saudi", "kandura"],
                  "name_ar": "بشت", "name_en": "Bisht", "tints": {"cloth": ["#141414", "#3a2a1c", "#c9b48d", "#5b4a3a", "#e6dcc8"]},
                  "locked": {"trim": "#c9a227"}},
        # ---- Arabian / modest, female
        "abaya_classic": {"slot": "full_body", "gender": "FEMALE", "cat": "ARABIAN", "gen": "robe", "style": "abaya",
                          "name_ar": "عباية كلاسيكية", "name_en": "Classic abaya", "tints": {"cloth": DARK}},
        "abaya_open": {"slot": "full_body", "gender": "FEMALE", "cat": "ARABIAN", "gen": "robe", "style": "abaya_open",
                       "name_ar": "عباية مفتوحة بتطريز", "name_en": "Open abaya with trim",
                       "tints": {"cloth": DARK, "trim": ["#bfbfbf", "#c9a227", "#7a8fa3", "#b77b6e"]}},
        "hijab": {"slot": "head_cover", "gender": "FEMALE", "cat": "ARABIAN", "gen": "hijab", "hides": ["hair"],
                  "name_ar": "حجاب", "name_en": "Hijab", "tints": {"cloth": HIJAB}},
        # ---- Professional / modern
        "suit_male": {"slot": "outfit", "gender": "MALE", "cat": "BUSINESS", "gen": "native",
                      "name_ar": "بدلة رسمية", "name_en": "Business suit", "tints": {"top": SUIT, "bottom": SUIT}},
        "smart_casual_male": {"slot": "outfit", "gender": "MALE", "cat": "CASUAL", "gen": "native", "variant": "casual",
                              "name_ar": "كاجوال أنيق", "name_en": "Smart casual",
                              "tints": {"top": ["#c9d6e2", "#e9e6df", "#8fa3b8", "#6b7a5c", "#b07a5a"], "bottom": ["#2b3a55", "#3b3b3b", "#c8b99a"]}},
        "modest_coat": {"slot": "full_body", "gender": "FEMALE", "cat": "BUSINESS", "gen": "robe", "style": "coat",
                        "name_ar": "معطف رسمي طويل", "name_en": "Long tailored coat", "tints": {"cloth": SUIT + ["#2f6f73"]}},
        "casual_female": {"slot": "outfit", "gender": "FEMALE", "cat": "CASUAL", "gen": "native",
                          "name_ar": "ملابس عصرية", "name_en": "Modern casual",
                          "tints": {"top": ["#c9d6e2", "#e9e6df", "#d9b8b0", "#8fa3b8", "#6b7a5c", "#2b3a55"], "bottom": ["#2b3a55", "#3b3b3b", "#c8b99a", "#5b4a3a"]}},
        # ---- accessories
        "glasses": {"slot": "eyewear", "gender": "UNISEX", "cat": "ACCESSORIES", "gen": "glasses",
                    "name_ar": "نظارة", "name_en": "Glasses", "tints": {"frame": ["#111111", "#6b4a2b", "#b8b8b8", "#c9a227"]}},
        "watch": {"slot": "wrist", "gender": "UNISEX", "cat": "ACCESSORIES", "gen": "watch",
                  "name_ar": "ساعة يد", "name_en": "Wrist watch", "tints": {"band": ["#2a2a2a", "#6b4a2b", "#c9c9c9", "#c9a227"]}},
        "badge": {"slot": "badge", "gender": "UNISEX", "cat": "ACCESSORIES", "gen": "badge",
                  "name_ar": "بطاقة الموظف", "name_en": "Name badge", "tints": {}},
    },
    "palettes": {"skin": SKIN, "hair": HAIR},
    "categories": {"ARABIAN": ["تقليدي عربي", "Arabian"], "BUSINESS": ["رسمي", "Business"],
                   "CASUAL": ["عصري", "Casual"], "ACCESSORIES": ["إكسسوارات", "Accessories"]},
}

PRESETS = {
    "arab_male_traditional": {"name_ar": "ثوب وشماغ", "name_en": "Thobe & shemagh", "doc": {
        "gender": "MALE", "skin": SKIN[2], "hair": {"style": "short", "color": HAIR[0]}, "beard": {"on": True, "color": HAIR[0]},
        "height": "regular", "outfit": [{"item": "thobe_saudi", "tints": {"cloth": CLOTH_WHITE[0]}},
                                        {"item": "shemagh"}, {"item": "agal", "tints": {"cord": "#111111"}}]}},
    "arab_male_ghutra": {"name_ar": "ثوب وغترة", "name_en": "Thobe & ghutra", "doc": {
        "gender": "MALE", "skin": SKIN[3], "hair": {"style": "short", "color": HAIR[0]}, "beard": {"on": True, "color": HAIR[0]},
        "height": "regular", "outfit": [{"item": "thobe_saudi", "tints": {"cloth": CLOTH_WHITE[0]}},
                                        {"item": "ghutra", "tints": {"cloth": "#f7f7f4"}}, {"item": "agal", "tints": {"cord": "#111111"}}]}},
    "arab_male_bisht": {"name_ar": "ثوب وبشت", "name_en": "Thobe & bisht", "doc": {
        "gender": "MALE", "skin": SKIN[2], "hair": {"style": "short", "color": HAIR[0]}, "beard": {"on": True, "color": HAIR[0]},
        "height": "regular", "outfit": [{"item": "thobe_saudi", "tints": {"cloth": CLOTH_WHITE[0]}}, {"item": "ghutra"},
                                        {"item": "agal", "tints": {"cord": "#111111"}}, {"item": "bisht", "tints": {"cloth": "#141414"}}]}},
    "arab_female_abaya": {"name_ar": "عباية وحجاب", "name_en": "Abaya & hijab", "doc": {
        "gender": "FEMALE", "skin": SKIN[2], "hair": {"style": "long", "color": HAIR[0]}, "height": "regular",
        "outfit": [{"item": "abaya_open", "tints": {"cloth": "#141414", "trim": "#bfbfbf"}}, {"item": "hijab", "tints": {"cloth": "#141414"}}]}},
    "male_business": {"name_ar": "رجل أعمال", "name_en": "Male business", "doc": {
        "gender": "MALE", "skin": SKIN[1], "hair": {"style": "short", "color": HAIR[1]}, "beard": {"on": False}, "height": "regular",
        "outfit": [{"item": "suit_male", "tints": {"top": "#1f2633", "bottom": "#1f2633"}}, {"item": "watch"}]}},
    "female_business_modest": {"name_ar": "مهنية محتشمة", "name_en": "Modest professional", "doc": {
        "gender": "FEMALE", "skin": SKIN[1], "hair": {"style": "long", "color": HAIR[1]}, "height": "regular",
        "outfit": [{"item": "modest_coat", "tints": {"cloth": "#2f6f73"}}, {"item": "hijab", "tints": {"cloth": "#2b3a55"}}, {"item": "watch"}]}},
    "male_casual": {"name_ar": "شاب عصري", "name_en": "Modern casual", "doc": {
        "gender": "MALE", "skin": SKIN[0], "hair": {"style": "short", "color": HAIR[3]}, "beard": {"on": False}, "height": "regular",
        "outfit": [{"item": "smart_casual_male", "tints": {"top": "#c9d6e2", "bottom": "#2b3a55"}}, {"item": "glasses"}]}},
    "female_casual": {"name_ar": "عصرية", "name_en": "Modern casual", "doc": {
        "gender": "FEMALE", "skin": SKIN[0], "hair": {"style": "long", "color": HAIR[4]}, "height": "regular",
        "outfit": [{"item": "casual_female", "tints": {"top": "#c9d6e2", "bottom": "#2b3a55"}}, {"item": "glasses"}]}},
}

DEFAULT_POLICY = {"customization_enabled": True, "allowed_categories": ["ARABIAN", "BUSINESS", "CASUAL", "ACCESSORIES"],
                  "default_male": "male_business", "default_female": "female_business_modest", "allow_custom_colors": True}


def default_appearance(gender: str, name: str, policy: dict | None = None) -> dict:
    p = policy or DEFAULT_POLICY
    key = p.get("default_male" if gender == "MALE" else "default_female") or ("male_business" if gender == "MALE" else "female_casual")
    doc = dict(PRESETS[key]["doc"])
    doc = {**doc, "schema": "vc.avatar/1", "display_name": name}
    return doc


def validate_appearance(doc: dict, policy: dict) -> list[str]:
    e = []
    if doc.get("schema") != "vc.avatar/1":
        e.append("schema")
    g = doc.get("gender")
    if g not in ("MALE", "FEMALE"):
        e.append("gender")
    for k in ("skin",):
        if not HEX.match(str(doc.get(k, ""))):
            e.append(f"{k} colour")
    if doc.get("height") not in ("short", "regular", "tall"):
        e.append("height")
    hair = doc.get("hair") or {}
    if hair.get("style") not in ("short", "long", "none") or not HEX.match(str(hair.get("color", "#000000"))):
        e.append("hair")
    name = doc.get("display_name", "")
    if not isinstance(name, str) or len(name) > 60:
        e.append("display_name")
    if not policy.get("customization_enabled", True):
        e.append("customization disabled by company policy")
    slots, items = {}, set()
    allowed = set(policy.get("allowed_categories", []))
    always_allowed = {"hijab", "abaya_classic", "abaya_open", "modest_coat"}  # modest wear is never blocked
    for o in doc.get("outfit", []):
        it = CATALOG["items"].get(o.get("item"))
        if not it:
            e.append(f"unknown item {o.get('item')}")
            continue
        if it["gender"] not in ("UNISEX", g):
            e.append(f"{o['item']} not available for {g}")
        if it["cat"] not in allowed and o["item"] not in always_allowed:
            e.append(f"{o['item']} not allowed by company policy")
        if it["slot"] in slots:
            e.append(f"slot {it['slot']} used twice")
        slots[it["slot"]] = o["item"]
        items.add(o["item"])
        for tk, tv in (o.get("tints") or {}).items():
            if tk not in it.get("tints", {}) or not HEX.match(str(tv)):
                e.append(f"bad tint {tk} on {o['item']}")
            elif not policy.get("allow_custom_colors", True) and tv not in it["tints"][tk]:
                e.append(f"custom colour not allowed for {o['item']}")
    for o in doc.get("outfit", []):
        it = CATALOG["items"].get(o.get("item"))
        if not it:
            continue
        for req in it.get("requires", []):
            if req not in slots:
                e.append(f"{o['item']} requires {req}")
        if it.get("requires_item") and not (set(it["requires_item"]) & items):
            e.append(f"{o['item']} requires one of {it['requires_item']}")
    if "full_body" in slots and "outfit" in slots:
        e.append("full_body garment cannot be combined with an outfit")
    if "full_body" not in slots and "outfit" not in slots:
        e.append("a clothing outfit is required")
    return e
