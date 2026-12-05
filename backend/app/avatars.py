"""Avatar catalog + server-side appearance validation.

Characters are realistic rigged models (Microsoft Rocketbox avatar library, MIT licence; converted to
GLB in frontend/public/models/avatars/<key>.glb). An appearance document picks one model:

    {"schema": "vc.avatar/2", "gender": "MALE", "model": "m_ghutra", "height": "regular", "display_name": "..."}

Company policy decides which categories employees may pick; modest wear (abaya / hijab) is never blocked.
Older documents (schema vc.avatar/1, procedural garments) are mapped to the closest model on read.
"""

CATEGORIES = {"BUSINESS": ["رسمي", "Business"], "ARABIAN": ["عربي تقليدي", "Arabian"], "CASUAL": ["عصري", "Casual"]}

# key: (gender, category, Arabic name, English name, modest)
_M = {
    "m_suit_navy": ("MALE", "BUSINESS", "بدلة كحلية", "Navy suit", False),
    "m_suit_black": ("MALE", "BUSINESS", "بدلة سوداء وربطة حمراء", "Black suit, red tie", False),
    "m_suit_dark": ("MALE", "BUSINESS", "بدلة داكنة", "Dark suit", False),
    "m_suit_purple": ("MALE", "BUSINESS", "بدلة وقميص بنفسجي", "Suit, purple shirt", False),
    "m_shirt_white": ("MALE", "BUSINESS", "قميص أبيض رسمي", "White formal shirt", False),
    "m_ghutra": ("MALE", "ARABIAN", "ثوب وغترة بيضاء", "Thobe & white ghutra", False),
    "m_shemagh": ("MALE", "ARABIAN", "ثوب وشماغ", "Thobe & shemagh", False),
    "m_thobe_kufi": ("MALE", "ARABIAN", "ثوب وطاقية", "Thobe & kufi", False),
    "m_casual_blue": ("MALE", "CASUAL", "قميص أزرق وجينز", "Blue shirt & jeans", False),
    "m_casual_chinos": ("MALE", "CASUAL", "قميص وبنطال قماش", "Shirt & chinos", False),
    "m_casual_blazer": ("MALE", "CASUAL", "جاكيت وجينز", "Blazer & jeans", False),
    "f_suit_black": ("FEMALE", "BUSINESS", "بدلة نسائية سوداء", "Black trouser suit", False),
    "f_suit_pinstripe": ("FEMALE", "BUSINESS", "بدلة مقلّمة", "Pinstripe suit", False),
    "f_suit_burgundy": ("FEMALE", "BUSINESS", "جاكيت عنّابي", "Burgundy blazer", False),
    "f_suit_skirt": ("FEMALE", "BUSINESS", "بدلة بتنورة", "Skirt suit", False),
    "f_abaya": ("FEMALE", "ARABIAN", "عباية وحجاب أسود", "Abaya & black hijab", True),
    "f_hijab_dress": ("FEMALE", "ARABIAN", "حجاب أبيض وفستان طويل", "White hijab & long dress", True),
    "f_blouse_skirt": ("FEMALE", "CASUAL", "بلوزة وتنورة", "Blouse & skirt", False),
    "f_cardigan": ("FEMALE", "CASUAL", "كارديغان", "Cardigan", False),
    "f_casual_jacket": ("FEMALE", "CASUAL", "جاكيت كاجوال", "Casual jacket", False),
}
MODELS = {k: {"gender": g, "cat": c, "name_ar": ar, "name_en": en, "modest": md} for k, (g, c, ar, en, md) in _M.items()}
CATALOG = {"models": MODELS, "categories": CATEGORIES}
# presets = one per model (kept for the policy "default character" setting)
PRESETS = {k: {"name_ar": m["name_ar"], "name_en": m["name_en"], "doc": {"gender": m["gender"], "model": k}} for k, m in MODELS.items()}

DEFAULT_POLICY = {"customization_enabled": True, "allowed_categories": ["BUSINESS", "ARABIAN", "CASUAL"],
                  "default_male": "m_suit_navy", "default_female": "f_suit_black", "allow_custom_colors": True}
HEIGHTS = ("short", "regular", "tall")


def clean_policy(p: dict) -> dict:
    """Policies saved before the realistic catalog may name old presets/categories: map them."""
    out = {**DEFAULT_POLICY, **(p or {})}
    out["allowed_categories"] = [c for c in out.get("allowed_categories", []) if c in CATEGORIES] or list(CATEGORIES)
    for k, g in (("default_male", "MALE"), ("default_female", "FEMALE")):
        if out.get(k) not in MODELS or MODELS[out[k]]["gender"] != g:
            out[k] = DEFAULT_POLICY[k]
    return out


def normalize_appearance(doc: dict | None, gender: str = "MALE") -> dict:
    """Return a vc.avatar/2 document; legacy procedural documents map to the closest realistic model."""
    doc = doc or {}
    if doc.get("schema") == "vc.avatar/2" and doc.get("model") in MODELS:
        return doc
    g = doc.get("gender") if doc.get("gender") in ("MALE", "FEMALE") else gender
    items = {o.get("item") for o in doc.get("outfit", []) if isinstance(o, dict)}
    model = DEFAULT_POLICY["default_male" if g == "MALE" else "default_female"]
    if g == "MALE":
        if "shemagh" in items:
            model = "m_shemagh"
        elif items & {"ghutra", "thobe_saudi", "kandura"}:
            model = "m_ghutra"
        elif "smart_casual_male" in items:
            model = "m_casual_blue"
    else:
        if items & {"abaya_classic", "abaya_open"}:
            model = "f_abaya"
        elif "hijab" in items:
            model = "f_hijab_dress"
        elif "casual_female" in items:
            model = "f_casual_jacket"
    return {"schema": "vc.avatar/2", "gender": g, "model": model, "height": doc.get("height") if doc.get("height") in HEIGHTS else "regular",
            "display_name": doc.get("display_name", "")}


def default_appearance(gender: str, name: str, policy: dict | None = None) -> dict:
    p = clean_policy(policy or {})
    g = gender if gender in ("MALE", "FEMALE") else "MALE"
    model = p["default_male" if g == "MALE" else "default_female"]
    return {"schema": "vc.avatar/2", "gender": g, "model": model, "height": "regular", "display_name": name}


def validate_appearance(doc: dict, policy: dict) -> list[str]:
    e = []
    pol = clean_policy(policy)
    if set(doc) - {"schema", "gender", "model", "height", "display_name"}:
        e.append("unknown fields")
    if doc.get("schema") != "vc.avatar/2":
        e.append("schema")
    g = doc.get("gender")
    if g not in ("MALE", "FEMALE"):
        e.append("gender")
    m = MODELS.get(doc.get("model"))
    if not m:
        e.append(f"unknown model {doc.get('model')}")
    else:
        if m["gender"] != g:
            e.append(f"{doc['model']} not available for {g}")
        if m["cat"] not in pol["allowed_categories"] and not m["modest"]:
            e.append(f"{doc['model']} not allowed by company policy")
    if doc.get("height", "regular") not in HEIGHTS:
        e.append("height")
    name = doc.get("display_name", "")
    if not isinstance(name, str) or len(name) > 60:
        e.append("display_name")
    if not pol.get("customization_enabled", True):
        e.append("customization disabled by company policy")
    return e
