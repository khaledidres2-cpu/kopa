"""Dental chart vocabulary: FDI tooth numbers, surfaces, and what each chart code means.

The chart codes are fixed because the chart draws a symbol for each. The clinic's own diagnosis and
procedure libraries (editable) point to one of these codes.
"""
PERMANENT = tuple(q * 10 + n for q in (1, 2, 3, 4) for n in range(1, 9))   # 11-18, 21-28, 31-38, 41-48
PRIMARY = tuple(q * 10 + n for q in (5, 6, 7, 8) for n in range(1, 6))     # 51-55, 61-65, 71-75, 81-85
ALL_TEETH = frozenset(PERMANENT + PRIMARY)
DENTITIONS = ("permanent", "primary", "mixed")

# M mesial, D distal, B buccal/labial, L lingual/palatal, O occlusal/incisal
SURFACES = "MDBLO"
PARTS = ("crown", "root", "whole")

# code -> where it applies. surface: needs surfaces; root: drawn on the root; tooth: the whole tooth.
CODES: dict[str, str] = {
    "caries": "surface", "filling": "surface", "sealant": "surface", "veneer": "surface",
    "fracture": "tooth", "crown": "tooth", "extraction": "tooth", "missing": "tooth", "implant": "tooth",
    "pontic": "tooth", "impacted": "tooth", "watch": "tooth",
    "root_canal": "root", "periapical": "root", "post_core": "root",
}
STATUSES = ("existing", "diagnosed", "planned", "completed")
# A problem is diagnosed; a treatment is planned then completed; earlier work is recorded as existing.
PROBLEMS = {"caries", "fracture", "periapical", "impacted", "watch"}
TREATMENTS = set(CODES) - PROBLEMS - {"missing"}

# When a treatment is COMPLETED, these problems on the same tooth are marked resolved by it.
# (surface problems only when the surfaces overlap.)
RESOLVES: dict[str, set[str]] = {
    "filling": {"caries"}, "sealant": {"caries"}, "crown": {"caries", "fracture"},
    "root_canal": {"periapical"}, "extraction": set(PROBLEMS), "implant": set(), "veneer": {"caries"},
}


def allowed_status(code: str, status: str) -> bool:
    if code == "missing":
        return status == "existing"
    if code in PROBLEMS:
        return status in ("diagnosed", "existing")
    return status in ("existing", "planned", "completed")


def normalize_surfaces(value: str) -> str:
    """'ob' -> 'BO' (fixed order, no repeats, only known letters; I for incisal counts as O)."""
    letters = set(value.upper().replace("I", "O"))
    if letters - set(SURFACES):
        raise ValueError("unknown surface")
    return "".join(s for s in SURFACES if s in letters)
