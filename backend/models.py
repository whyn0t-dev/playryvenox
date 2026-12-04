import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    String,
    Float,
    Integer,
    DateTime,
    ForeignKey,
    Index,
    PrimaryKeyConstraint,
)
from sqlalchemy.orm import relationship
from sqlalchemy.dialects.postgresql import UUID
from database import Base


def utc_now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True)
    # Nullable: CrazyGames and guest accounts have no email.
    email = Column(String(255), unique=True, nullable=True, index=True)
    username = Column(String(100), unique=True, nullable=False, index=True)
    role = Column(String(50), default="player")
    created_at = Column(DateTime(timezone=True), default=utc_now)

    # "web" (Supabase email account), "crazygames" or "guest"
    platform = Column(String(20), default="web")
    crazygames_user_id = Column(String(128), nullable=True)
    is_guest = Column(Boolean, nullable=False, default=False)
    guest_token_hash = Column(String(64), nullable=True)
    avatar_url = Column(String(500), nullable=True)

    player_stats = relationship(
        "PlayerStats",
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
    )
    player_upgrades = relationship(
        "PlayerUpgrade", back_populates="user", cascade="all, delete-orphan"
    )


class PlayerStats(Base):
    __tablename__ = "player_stats"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    current_users = Column(Float, default=0)
    total_users_generated = Column(Float, default=0, index=True)
    click_power = Column(Float, default=1)
    passive_income = Column(Float, default=0)
    level = Column(Integer, default=1)
    last_calculated_at = Column(DateTime(timezone=True), default=utc_now)
    created_at = Column(DateTime(timezone=True), default=utc_now)

    last_daily_claim = Column(DateTime(timezone=True), nullable=True)
    daily_streak = Column(Integer, default=0)
    total_daily_claims = Column(Integer, default=0)
    last_daily_reward = Column(Float, nullable=False, default=0)
    daily_doubled = Column(Boolean, nullable=False, default=False)

    # Anti-cheat click token bucket
    total_clicks = Column(BigInteger, nullable=False, default=0)
    click_tokens = Column(Float, nullable=False, default=30)
    last_click_at = Column(DateTime(timezone=True), nullable=True)

    # Prestige
    prestige_points = Column(Integer, nullable=False, default=0)
    total_prestiges = Column(Integer, nullable=False, default=0)

    # Rewarded ad boost cooldown
    last_ad_boost_at = Column(DateTime(timezone=True), nullable=True)

    # Cached derived values (see game_logic.refresh_multipliers)
    synergy_pct = Column(Float, nullable=False, default=0)
    click_multiplier = Column(Float, nullable=True)
    passive_multiplier = Column(Float, nullable=True)
    offline_cap_hours = Column(Float, nullable=True)

    # Viral moments / frenzy
    frenzy_until = Column(DateTime(timezone=True), nullable=True)
    frenzy_mult = Column(Float, nullable=False, default=1)
    last_viral_at = Column(DateTime(timezone=True), nullable=True)
    total_virals = Column(Integer, nullable=False, default=0)

    # Welcome-back reward (x2 with a rewarded ad)
    last_offline_gain = Column(Float, nullable=False, default=0)
    last_offline_at = Column(DateTime(timezone=True), nullable=True)
    offline_doubled = Column(Boolean, nullable=False, default=False)

    # Marketing campaigns: brand XP is permanent (kept through prestige)
    brand_xp = Column(Float, nullable=False, default=0)
    total_campaigns = Column(Integer, nullable=False, default=0)
    base_converted = Column(Boolean, nullable=False, default=False)

    # Cached bonuses from acquired startups (see game_logic.refresh_multipliers)
    campaign_bonus = Column(Float, nullable=False, default=0)
    viral_bonus = Column(Float, nullable=False, default=0)
    frenzy_bonus = Column(Float, nullable=False, default=0)
    daily_bonus = Column(Float, nullable=False, default=0)

    # World expansion: number of regions opened (permanent, kept on prestige)
    regions_open = Column(Integer, nullable=False, default=0)

    # Funding rounds raised during the current run (reset on prestige)
    funding_round = Column(Integer, nullable=False, default=0)

    user = relationship("User", back_populates="player_stats")


class Upgrade(Base):
    __tablename__ = "upgrades"

    id = Column(String(50), primary_key=True)
    name = Column(String(100), nullable=False)
    type = Column(String(20), nullable=False, index=True)
    effect = Column(Float, nullable=False)
    base_cost = Column(Float, nullable=False)
    description = Column(String(255))
    sort_order = Column(Integer, default=0)

    player_upgrades = relationship("PlayerUpgrade", back_populates="upgrade")


class PlayerUpgrade(Base):
    __tablename__ = "player_upgrades"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    upgrade_id = Column(
        String(50),
        ForeignKey("upgrades.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    level = Column(Integer, default=0)

    user = relationship("User", back_populates="player_upgrades")
    upgrade = relationship("Upgrade", back_populates="player_upgrades")

    __table_args__ = (
        Index("idx_player_upgrade_user_upgrade", "user_id", "upgrade_id", unique=True),
    )


class UserTransfer(Base):
    __tablename__ = "user_transfers"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    sender_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    recipient_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    amount_sent = Column(Float, nullable=False)
    fee_amount = Column(Float, default=0, nullable=False)
    amount_received = Column(Float, nullable=False)

    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    sender = relationship("User", foreign_keys=[sender_id], backref="sent_transfers")
    recipient = relationship(
        "User", foreign_keys=[recipient_id], backref="received_transfers"
    )

    __table_args__ = (
        Index("idx_user_transfers_sender_created", "sender_id", "created_at"),
        Index("idx_user_transfers_recipient_created", "recipient_id", "created_at"),
    )


class PlayerAchievement(Base):
    __tablename__ = "player_achievements"

    user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    achievement_id = Column(String(50), nullable=False)
    unlocked_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    __table_args__ = (PrimaryKeyConstraint("user_id", "achievement_id"),)


class PlayerCampaign(Base):
    """A running (or finished, not yet collected) marketing campaign.
    Cost and reward are fixed at launch; the row is deleted on collect."""
    __tablename__ = "player_campaigns"

    user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    slot = Column(Integer, nullable=False)
    campaign_id = Column(String(50), nullable=False)
    started_at = Column(DateTime(timezone=True), nullable=False, default=utc_now)
    ends_at = Column(DateTime(timezone=True), nullable=False)
    cost = Column(Float, nullable=False)
    reward = Column(Float, nullable=False)
    xp = Column(Integer, nullable=False)

    __table_args__ = (PrimaryKeyConstraint("user_id", "slot"),)


class PlayerAcquisition(Base):
    """A startup the player bought out, and its integration level (current run)."""
    __tablename__ = "player_acquisitions"

    user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    startup_id = Column(String(50), nullable=False)
    level = Column(Integer, nullable=False, default=0)

    __table_args__ = (PrimaryKeyConstraint("user_id", "startup_id"),)


# Legacy 3D base (replaced by campaigns). Tables are kept so no data is lost.
class BaseBuilding(Base):
    __tablename__ = "base_buildings"

    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
        nullable=False,
    )
    grid_x = Column(Integer, primary_key=True, nullable=False)
    grid_y = Column(Integer, primary_key=True, nullable=False)

    building_type = Column(String, nullable=False)
    level = Column(Integer, default=1, nullable=False)
    rotation = Column(Integer, default=0, nullable=False)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class BaseStats(Base):
    __tablename__ = "base_stats"

    user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )

    grid_width = Column(Integer, default=10)
    grid_height = Column(Integer, default=10)

    stored_users = Column(Float, default=0)
    production_per_hour = Column(Float, default=0)
    storage_capacity = Column(Float, default=1000)

    last_collected_at = Column(DateTime, default=datetime.utcnow)
