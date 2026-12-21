"""Small, dependency-free input validators used by every API that accepts user input."""
import re
import unicodedata

EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{2,}$")
RELATIONS = ("parent", "sibling", "spouse", "partner", "friend", "relative", "colleague", "guardian", "other")
LOCATION_KINDS = ("home", "office", "college", "hostel", "favourite", "custom")


def clean(s, n):
    """Trim, collapse whitespace and cap length. Non-strings become ''."""
    return re.sub(r"\s+", " ", s).strip()[:n] if isinstance(s, str) else ""


def valid_email(e):
    return bool(e) and len(e) <= 254 and bool(EMAIL.match(e))


def norm_phone(v, default_cc="+91"):
    """Return an E.164 number (+<10-14 digits>) or None. A bare 10-digit number gets the default country code."""
    if not isinstance(v, str):
        return None
    d = re.sub(r"[^\d+]", "", v)
    if d.startswith("+"):
        num = "+" + re.sub(r"\D", "", d)
    else:
        digits = re.sub(r"\D", "", d).lstrip("0")
        num = default_cc + digits if len(digits) == 10 else "+" + digits
    return num if re.fullmatch(r"\+\d{10,14}", num) else None


def password_problem(pw):
    """Return a human-readable reason the password is unacceptable, or None."""
    if not isinstance(pw, str) or len(pw) < 8:
        return "Use at least 8 characters."
    if len(pw) > 128:
        return "Use at most 128 characters."
    if not re.search(r"[A-Za-z]", pw) or not re.search(r"\d", pw):
        return "Include at least one letter and one number."
    return None


COMMON_PHRASES = {"help", "yes", "no", "ok", "okay", "hello", "hi", "hey", "stop", "please", "sos", "emergency", "police", "mom", "dad",
                  "madad", "bachao", "বাঁচাও", "बचाओ", "मदद"}  # too likely to be said by accident or by others


def norm_codeword(s):
    """Normalise a spoken phrase the same way the recogniser output is normalised: lowercase, no punctuation,
    single spaces. Returns None if it is not a usable phrase (2-40 characters, at most 4 words)."""
    if not isinstance(s, str):
        return None
    s = unicodedata.normalize("NFKC", s).lower()
    # drop punctuation/symbols only; keep letters, digits and combining marks (Hindi/Bengali vowel signs are marks)
    s = "".join(ch for ch in s if ch.isspace() or unicodedata.category(ch)[0] in "LMN")
    s = re.sub(r"\s+", " ", s).strip()
    if not 2 <= len(s) <= 40 or len(s.split()) > 4:
        return None
    return s


def latlon(lat, lon):
    try:
        la, lo = float(lat), float(lon)
    except (TypeError, ValueError):
        return None
    return (la, lo) if -90 <= la <= 90 and -180 <= lo <= 180 else None
