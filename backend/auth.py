import bcrypt
import jwt
import os
from datetime import datetime, timedelta

# =====================================================
# SECRET KEY  (change this in production!)
# =====================================================
SECRET_KEY = os.environ.get("JWT_SECRET", "your_super_secret_key_change_this")
ALGORITHM  = "HS256"
TOKEN_EXPIRE_HOURS = 24


# =====================================================
# PASSWORD HASHING
# =====================================================

def hash_password(plain_password: str) -> str:
    """Hash a plain-text password using bcrypt."""
    salt = bcrypt.gensalt()
    hashed = bcrypt.hashpw(plain_password.encode("utf-8"), salt)
    return hashed.decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Check plain password against stored hash."""
    return bcrypt.checkpw(
        plain_password.encode("utf-8"),
        hashed_password.encode("utf-8")
    )


# =====================================================
# JWT TOKEN
# =====================================================

def create_token(user_id: int, email: str) -> str:
    """Create a JWT token for the user."""
    payload = {
        "user_id": user_id,
        "email":   email,
        "exp":     datetime.utcnow() + timedelta(hours=TOKEN_EXPIRE_HOURS)
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    """
    Decode and validate a JWT token.
    Returns payload dict or raises jwt.ExpiredSignatureError / jwt.InvalidTokenError.
    """
    return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
