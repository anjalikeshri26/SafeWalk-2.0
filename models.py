"""Database models. Phase 2 tables: users, emergency_contacts, saved_locations, emergency_codewords, user_settings.
Later phases add journeys, reports, SOS alerts, etc. through new migrations (never destructive changes)."""
from datetime import datetime, timezone
from extensions import db


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)  # naive UTC, portable across SQLite/PostgreSQL


def iso(dt):
    return dt.isoformat() + "Z" if dt else None


class User(db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    email = db.Column(db.String(254), nullable=False, unique=True, index=True)  # stored lower-case
    name = db.Column(db.String(80), nullable=False)
    phone = db.Column(db.String(16), nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    is_moderator = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    last_login_at = db.Column(db.DateTime)

    contacts = db.relationship("EmergencyContact", backref="user", cascade="all, delete-orphan", order_by="EmergencyContact.id")
    locations = db.relationship("SavedLocation", backref="user", cascade="all, delete-orphan", order_by="SavedLocation.id")
    codeword = db.relationship("EmergencyCodeword", backref="user", cascade="all, delete-orphan", uselist=False)
    settings = db.relationship("UserSettings", backref="user", cascade="all, delete-orphan", uselist=False)
    reports = db.relationship("SafetyReport", backref="author", cascade="all, delete-orphan", foreign_keys="SafetyReport.user_id")
    journeys = db.relationship("Journey", backref="user", cascade="all, delete-orphan", order_by="Journey.id")
    sounds = db.relationship("UserSound", backref="user", cascade="all, delete-orphan")
    notifications = db.relationship("Notification", backref="user", cascade="all, delete-orphan")
    sos_alerts = db.relationship("SOSAlert", backref="user", cascade="all, delete-orphan")
    assistant_sessions = db.relationship("VoiceAssistantSession", backref="user", cascade="all, delete-orphan")

    def to_dict(self):
        return dict(id=self.id, email=self.email, name=self.name, phone=self.phone, is_moderator=self.is_moderator, created_at=iso(self.created_at))


class EmergencyContact(db.Model):
    __tablename__ = "emergency_contacts"
    __table_args__ = (db.UniqueConstraint("user_id", "phone", name="uq_contact_user_phone"),)
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name = db.Column(db.String(60), nullable=False)
    phone = db.Column(db.String(16), nullable=False)
    relationship_ = db.Column("relationship", db.String(20), nullable=False, default="other")
    position = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)

    def to_dict(self):
        return dict(id=self.id, name=self.name, phone=self.phone, relationship=self.relationship_)


class SavedLocation(db.Model):
    __tablename__ = "saved_locations"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    label = db.Column(db.String(60), nullable=False)
    kind = db.Column(db.String(12), nullable=False, default="custom")  # home|office|college|hostel|favourite|custom
    lat = db.Column(db.Float, nullable=False)
    lon = db.Column(db.Float, nullable=False)
    address = db.Column(db.String(200), nullable=False, default="")
    is_default = db.Column(db.Boolean, nullable=False, default=False)  # default destination
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)

    def to_dict(self):
        return dict(id=self.id, label=self.label, kind=self.kind, lat=self.lat, lon=self.lon, address=self.address, is_default=self.is_default)


class EmergencyCodeword(db.Model):
    """Only TEXT is stored: the normalised phrase and alternative transcripts the recogniser produced when the user
    said it. No audio recordings are ever stored or uploaded."""
    __tablename__ = "emergency_codewords"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    phrase = db.Column(db.String(40), nullable=False)
    variants = db.Column(db.JSON, nullable=False, default=list)
    samples = db.Column(db.Integer, nullable=False, default=0)  # how many spoken enrolments matched
    trigger_mode = db.Column(db.String(10), nullable=False, default="confirm")  # confirm|immediate
    enabled = db.Column(db.Boolean, nullable=False, default=True)
    listening_consent = db.Column(db.Boolean, nullable=False, default=False)
    consent_at = db.Column(db.DateTime)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    def to_dict(self):
        return dict(phrase=self.phrase, variants=self.variants or [], samples=self.samples, trigger_mode=self.trigger_mode,
                    enabled=self.enabled, listening_consent=self.listening_consent, updated_at=iso(self.updated_at))


class UserSettings(db.Model):
    __tablename__ = "user_settings"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    dev_threshold_m = db.Column(db.Integer, nullable=False, default=40)      # metres off-route before a warning
    dev_cooldown_s = db.Column(db.Integer, nullable=False, default=60)       # minimum seconds between repeat warnings
    dev_confirm_fixes = db.Column(db.Integer, nullable=False, default=3)     # consecutive off-route fixes required
    nav_voice = db.Column(db.Boolean, nullable=False, default=True)
    nav_volume = db.Column(db.Float, nullable=False, default=1.0)
    warn_volume = db.Column(db.Float, nullable=False, default=1.0)
    emergency_volume = db.Column(db.Float, nullable=False, default=1.0)
    sos_cancel_seconds = db.Column(db.Integer, nullable=False, default=5)    # 0 = send immediately
    share_live_on_sos = db.Column(db.Boolean, nullable=False, default=True)
    background_monitoring = db.Column(db.Boolean, nullable=False, default=False)
    notify_deviation = db.Column(db.Boolean, nullable=False, default=True)
    notify_unsafe_zone = db.Column(db.Boolean, nullable=False, default=True)
    notify_queue = db.Column(db.Boolean, nullable=False, default=True)
    language = db.Column(db.String(3), nullable=False, default="en")
    voice_alerts = db.Column(db.Boolean, nullable=False, default=True, server_default="1")  # speak warnings aloud

    # field -> (type, min, max) or (bool,) or ("enum", allowed)
    RULES = {
        "dev_threshold_m": (int, 15, 500), "dev_cooldown_s": (int, 10, 600), "dev_confirm_fixes": (int, 1, 10),
        "nav_voice": (bool,), "nav_volume": (float, 0, 1), "warn_volume": (float, 0, 1), "emergency_volume": (float, 0, 1),
        "sos_cancel_seconds": (int, 0, 30), "share_live_on_sos": (bool,), "background_monitoring": (bool,),
        "notify_deviation": (bool,), "notify_unsafe_zone": (bool,), "notify_queue": (bool,), "language": ("enum", ("en", "bn", "hi")), "voice_alerts": (bool,),
    }

    def to_dict(self):
        return {k: getattr(self, k) for k in self.RULES}


class SafetyReport(db.Model):
    """A user-submitted report about a place. It is an allegation: status 'verified' means reviewed as plausible
    (by a moderator or several different users), never a confirmed crime. Only verified reports affect street scores."""
    __tablename__ = "safety_reports"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    category = db.Column(db.String(30), nullable=False, index=True)
    title = db.Column(db.String(80), nullable=False)
    description = db.Column(db.Text, nullable=False)
    lat = db.Column(db.Float, nullable=False, index=True)
    lon = db.Column(db.Float, nullable=False, index=True)
    address = db.Column(db.String(200), nullable=False, default="")
    occurred_at = db.Column(db.DateTime, nullable=False)
    severity = db.Column(db.String(8), nullable=False, default="medium")          # low | medium | high
    status = db.Column(db.String(10), nullable=False, default="pending", index=True)  # pending | verified | rejected | withdrawn
    verified_by = db.Column(db.String(10))                                         # community | moderator
    reviewed_by_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"))
    review_note = db.Column(db.String(300), nullable=False, default="")
    photo = db.Column(db.String(64))                                               # file name under instance/uploads/reports
    evidence_url = db.Column(db.String(300), nullable=False, default="")
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow, index=True)
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    confirmations = db.relationship("ReportConfirmation", backref="report", cascade="all, delete-orphan")


class ReportConfirmation(db.Model):
    """One user's vote on someone else's report: 'confirm' (I can corroborate) or 'dispute' (looks wrong)."""
    __tablename__ = "report_confirmations"
    __table_args__ = (db.UniqueConstraint("report_id", "user_id", name="uq_vote_report_user"),)
    id = db.Column(db.Integer, primary_key=True)
    report_id = db.Column(db.Integer, db.ForeignKey("safety_reports.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = db.Column(db.String(10), nullable=False)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow)


class Journey(db.Model):
    """One monitored walk. Created when a signed-in user starts a walk; closed when it ends."""
    __tablename__ = "journeys"
    __table_args__ = (db.Index("ix_journeys_user_started", "user_id", "started_at"),)
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    started_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    ended_at = db.Column(db.DateTime)
    status = db.Column(db.String(10), nullable=False, default="active")      # active | completed | cancelled | sos
    mode = db.Column(db.String(10), nullable=False, default="gps")           # gps | simulated
    origin_label = db.Column(db.String(120), nullable=False, default="")
    dest_label = db.Column(db.String(120), nullable=False, default="")
    origin_lat = db.Column(db.Float)
    origin_lon = db.Column(db.Float)
    dest_lat = db.Column(db.Float)
    dest_lon = db.Column(db.Float)
    route_meters = db.Column(db.Integer)
    route_safety = db.Column(db.Integer)
    route_coords = db.Column(db.JSON)                                         # simplified [[lat, lon], ...]
    deviations = db.relationship("RouteDeviation", backref="journey", cascade="all, delete-orphan", order_by="RouteDeviation.id")


class RouteDeviation(db.Model):
    """A safety event during a journey: left the route, entered a low-score stretch, passed a reported hazard, weak GPS."""
    __tablename__ = "route_deviations"
    id = db.Column(db.Integer, primary_key=True)
    journey_id = db.Column(db.Integer, db.ForeignKey("journeys.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    at = db.Column(db.DateTime, nullable=False, default=utcnow)
    kind = db.Column(db.String(12), nullable=False)                           # deviation | unsafe | hazard | gps_weak
    lat = db.Column(db.Float)
    lon = db.Column(db.Float)
    distance_m = db.Column(db.Float)
    message = db.Column(db.String(200), nullable=False, default="")
    response = db.Column(db.String(16))                                       # intentional | unintentional | None
    resolved_at = db.Column(db.DateTime)


class Notification(db.Model):
    __tablename__ = "notifications"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = db.Column(db.String(12), nullable=False)
    title = db.Column(db.String(80), nullable=False)
    body = db.Column(db.String(200), nullable=False, default="")
    journey_id = db.Column(db.Integer, db.ForeignKey("journeys.id", ondelete="SET NULL"))
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow, index=True)
    read = db.Column(db.Boolean, nullable=False, default=False)


class UserSound(db.Model):
    """A user's own warning sound for one event (deviation / unsafe_zone / emergency). No row = the built-in default."""
    __tablename__ = "user_sounds"
    __table_args__ = (db.UniqueConstraint("user_id", "event", name="uq_sound_user_event"),)
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    event = db.Column(db.String(12), nullable=False)
    filename = db.Column(db.String(64), nullable=False)
    mime = db.Column(db.String(24), nullable=False)
    size = db.Column(db.Integer, nullable=False)
    label = db.Column(db.String(60), nullable=False, default="")
    updated_at = db.Column(db.DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class SOSAlert(db.Model):
    """History of emergency alerts. status is what really happened: 'sent' (provider accepted the SMS), 'failed' (provider rejected all),
    'demo' (no SMS provider configured, nothing was sent automatically)."""
    __tablename__ = "sos_alerts"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    journey_id = db.Column(db.Integer, db.ForeignKey("journeys.id", ondelete="SET NULL"))
    source = db.Column(db.String(12), nullable=False, default="button")       # button | codeword | assistant | location
    status = db.Column(db.String(10), nullable=False, default="demo")
    lat = db.Column(db.Float)
    lon = db.Column(db.Float)
    message = db.Column(db.String(500), nullable=False, default="")
    recipients = db.Column(db.Integer, nullable=False, default=0)
    sent = db.Column(db.Integer, nullable=False, default=0)
    created_at = db.Column(db.DateTime, nullable=False, default=utcnow, index=True)


class VoiceAssistantSession(db.Model):
    """Usage metadata only (no conversation text and never audio)."""
    __tablename__ = "voice_assistant_sessions"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    started_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    last_at = db.Column(db.DateTime, nullable=False, default=utcnow)
    turns = db.Column(db.Integer, nullable=False, default=0)
