"""Voice/chat safety assistant backend.
The language model is only a ROUTER and a polite narrator: it turns what the user said into one of a few whitelisted actions
(plus a short reply). It never supplies coordinates, places, phone numbers or statistics: places come from map searches and
safety numbers come from SafeWalk's own scoring. Actions that alert other people (SOS, location sharing) are never executed here;
the app shows a confirmation first. The API key stays on the server (environment variable)."""
import json
import os
import re
from datetime import timedelta

import requests
from flask import Blueprint, jsonify, request
from sqlalchemy import func

import reporting as R
import validators as v
from auth import current_user, login_required
from extensions import db
from models import SOSAlert, SafetyReport, VoiceAssistantSession, iso, utcnow

bp = Blueprint("assistant", __name__, url_prefix="/api")
ACTIONS = {"go_saved": ("place",), "start_navigation": ("destination",), "stop_navigation": (), "nearest": ("kind",), "explain_safety": (), "summarize_reports": (),
           "safest_time": ("place",), "send_location": (), "sos": (), "lost": (), "features": ()}
KINDS = ("hospital", "police", "pharmacy", "clinic")
SYSTEM = """You are SafeWalk's safety assistant inside a personal-safety walking app. Be calm, brief (max 2 short sentences) and practical. Reply in the user's language.
Return ONLY a JSON object: {"reply": string, "action": null or {"type": string, "args": object}, "emergency": boolean}.
Allowed action types and args:
- go_saved {place}: user wants to go to a saved place (home, office, college, hostel or a saved label).
- start_navigation {destination}: user names another destination.
- stop_navigation {}
- nearest {kind}: kind is one of hospital, police, pharmacy, clinic.
- explain_safety {}: explain the current route's safety score.
- summarize_reports {}: summarise community safety reports near the user.
- safest_time {place}: when is a named place safest to visit.
- send_location {}: user wants to share their location with emergency contacts.
- sos {}: user asks to trigger SOS.
- lost {}: user says they are lost.
- features {}: user asks what SafeWalk can do.
Rules: NEVER invent places, addresses, phone numbers, coordinates, distances or crime statistics; the app looks these up itself, so just say you'll check. Never claim you already sent or called anything; the app asks the user to confirm first.
If the user may be in danger (e.g. being followed, attacked, 'I need help'), set emergency=true, keep the reply to one calm sentence telling them the SOS button is ready and that they can call 112. For general safety questions give short, generally true advice and remind that safety scores are estimates. If unsure, action=null."""

call_llm = None  # replaced in tests
area_containing = None
safety = None
limited = None


def configure(area_fn, safety_fn, limit_fn):
    global area_containing, safety, limited
    area_containing, safety, limited = area_fn, safety_fn, limit_fn


def _groq(messages):
    key = os.environ.get("GROQ_API_KEY")
    if not key: raise RuntimeError("not configured")
    url, body = "https://api.groq.com/openai/v1/chat/completions", dict(model=os.environ.get("GROQ_MODEL", "openai/gpt-oss-20b"), messages=messages, temperature=.2, max_tokens=400)
    for with_json in (True, False):                              # some models reject JSON mode: retry once without it
        b = dict(body, **({"response_format": {"type": "json_object"}} if with_json else {}))
        r = requests.post(url, headers={"Authorization": f"Bearer {key}"}, json=b, timeout=20)
        if r.status_code == 400 and with_json: continue
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"]
    raise RuntimeError("no response")


PROVIDERS = {"groq": _groq}   # add other providers here; select with AI_PROVIDER


def configured():
    return bool(os.environ.get("GROQ_API_KEY")) if os.environ.get("AI_PROVIDER", "groq") == "groq" else False


def sanitize(raw):
    """Parse the model output defensively: whitelist the action, validate arguments, drop everything else."""
    m = re.search(r"\{.*\}", raw or "", re.S)
    try: d = json.loads(m.group(0)) if m else {}
    except ValueError: d = {}
    reply = v.clean(d.get("reply") if isinstance(d.get("reply"), str) else "", 400) or "Sorry, I didn't catch that. You can type or say it again."
    act = d.get("action")
    action = None
    if isinstance(act, dict) and act.get("type") in ACTIONS:
        args = act.get("args") if isinstance(act.get("args"), dict) else {}
        clean = {}
        for k in ACTIONS[act["type"]]:
            val = v.clean(args.get(k), 80)
            if k == "kind": val = val.lower()
            if val and (k != "kind" or val in KINDS): clean[k] = val
        if all(k in clean for k in ACTIONS[act["type"]]): action = dict(type=act["type"], args=clean)
    return dict(reply=reply, action=action, emergency=d.get("emergency") is True)


@bp.get("/assistant/status")
def status():
    return jsonify(ai=configured(), provider=os.environ.get("AI_PROVIDER", "groq"))


@bp.post("/assistant")
@login_required
def chat(u):
    if limited("assistant", 60): return jsonify(error="Too many requests. Try again in a few minutes."), 429
    b = request.get_json(silent=True) or {}
    text = v.clean(b.get("text"), 500)
    if not text: return jsonify(error="Say or type something first."), 400
    fn = (call_llm or PROVIDERS.get(os.environ.get("AI_PROVIDER", "groq")))
    if call_llm is None and not configured(): return jsonify(error="The AI assistant isn't configured on this server.", configured=False), 503
    ctx = b.get("context") if isinstance(b.get("context"), dict) else {}
    places = [v.clean(x, 30) for x in (ctx.get("places") or [])[:12] if isinstance(x, str)]
    note = f"[context: language={v.clean(ctx.get('lang'), 5) or 'en'}; walking={bool(ctx.get('walking'))}; saved places: {', '.join(places) or 'none'}]"
    msgs = [dict(role="system", content=SYSTEM + "\n" + note)]
    for h in (b.get("history") or [])[-6:]:
        if isinstance(h, dict) and h.get("role") in ("user", "assistant") and isinstance(h.get("content"), str): msgs.append(dict(role=h["role"], content=v.clean(h["content"], 300)))
    msgs.append(dict(role="user", content=text))
    try: out = sanitize(fn(msgs))
    except Exception:
        return jsonify(error="The assistant is unavailable right now. Basic voice commands still work.", configured=configured()), 503
    sess = db.session.get(VoiceAssistantSession, b.get("sid")) if isinstance(b.get("sid"), int) else None
    if not sess or sess.user_id != u.id:
        sess = VoiceAssistantSession(user_id=u.id); db.session.add(sess)
    sess.turns += 1; sess.last_at = utcnow()
    db.session.commit()
    return jsonify(dict(out, sid=sess.id))


# ---------- facts computed by SafeWalk itself (no language model involved) ----------
def _fmt_hour(h):
    h %= 24
    return f"{(h % 12) or 12} {'am' if h < 12 else 'pm'}"


@bp.get("/assistant/safest-time")
def safest_time():
    if limited("safest-time", 60): return jsonify(error="Too many requests."), 429
    ll = v.latlon(request.args.get("lat"), request.args.get("lon"))
    if not ll: return jsonify(error="Provide lat and lon."), 400
    name = v.clean(request.args.get("name"), 80) or "that place"
    aid, area = area_containing(*ll)
    if not area:
        return jsonify(ok=False, summary=f"I don't have street data loaded around {name} yet. Open the map there once, then ask me again.")
    near = []
    for e in area["edges"]:
        (la, lo), (lb, ob) = area["nodes"][str(e["a"])], area["nodes"][str(e["b"])]
        if R.seg_dist_m(ll[0], ll[1], la, lo, lb, ob) <= 150: near.append(e)
    if len(near) < 2:
        return jsonify(ok=False, summary=f"I couldn't find enough mapped streets right next to {name} to estimate it.")
    hours = [round(sum(safety(e, h) for e in near) / len(near)) for h in range(24)]
    win = [(sum(hours[(h + i) % 24] for i in range(3)) / 3, h) for h in range(24)]
    best, worst = max(win), min(win)
    now = utcnow()
    rows = SafetyReport.query.filter(SafetyReport.status == "verified", SafetyReport.lat.between(ll[0] - .004, ll[0] + .004), SafetyReport.lon.between(ll[1] - .004, ll[1] + .004),
                                     SafetyReport.occurred_at > now - timedelta(days=90)).all()
    rows = [r for r in rows if R.dist_m(ll[0], ll[1], r.lat, r.lon) <= 300]
    cats = {}
    for r in rows: cats[R.CATEGORIES[r.category]["label"]] = cats.get(R.CATEGORIES[r.category]["label"], 0) + 1
    summary = (f"Around {name}, my estimate is that it's usually safest between {_fmt_hour(best[1])} and {_fmt_hour(best[1] + 3)} (score about {round(best[0])}) "
               f"and least safe between {_fmt_hour(worst[1])} and {_fmt_hour(worst[1] + 3)} (about {round(worst[0])}). ")
    summary += (f"There are {len(rows)} verified community report{'s' if len(rows) != 1 else ''} within 300 metres in the last 90 days: " + ", ".join(f"{n} × {c.lower()}" for c, n in cats.items()) + ". ") if rows else "There are no verified community reports within 300 metres in the last 90 days. "
    summary += "These are estimates from lighting, footfall and open shops, not guarantees."
    return jsonify(ok=True, hours=hours, best=dict(start=best[1], score=round(best[0])), worst=dict(start=worst[1], score=round(worst[0])), reports=[dict(label=c, count=n) for c, n in cats.items()], summary=summary)


@bp.get("/sos/history")
@login_required
def sos_history(u):
    rows = SOSAlert.query.filter_by(user_id=u.id).order_by(SOSAlert.created_at.desc()).limit(50).all()
    return jsonify([dict(id=r.id, at=iso(r.created_at), source=r.source, status=r.status, lat=r.lat, lon=r.lon, recipients=r.recipients, sent=r.sent) for r in rows])
