"""Sign-in.

Customers, shops and riders sign in with their phone number and a one-time code (plan §9). In
production an SMS provider sends the code; locally it goes to the outbox and back to the login screen.

The Parts Kart team (admin and garage staff) signs in separately, with email and password, on the
admin page. Passwords are stored as scrypt hashes. Five wrong passwords in 15 minutes lock the login
for 15 minutes. Team sessions last ADMIN_SESSION_HOURS; the others USER_SESSION_DAYS.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from typing import Any

from . import config
from .core import ApiError, at, clean_email, clean_phone, digits, fail, ms, now_ms, s, token
from .db import get, insert, run, tx
from .notify import notify

Row = dict[str, Any]

REALMS = ["customer", "shop", "rider", "admin"]

ROLES = {
    "customer": ["customer", "mechanic"],
    "shop": ["shop"],
    "rider": ["rider"],
    "admin": ["admin", "garage"],
}

NOT_FOUND = {
    "customer": "",
    "shop": "No shop is registered with this number. Join as a partner first.",
    "rider": "No rider is registered with this number. Ask Parts Kart operations to add you.",
}

# What each team role may do. The backend checks these on every admin route; the dashboard only
# hides what a role cannot use.
PERMISSIONS = {
    "admin": [
        "orders", "pings", "garage", "desk", "hub", "shops", "riders", "catalog", "matches", "zones",
        "payouts", "reports", "outbox", "settings", "team",
    ],
    "garage": ["orders", "pings", "garage", "desk", "hub"],
}


def cookie_name(realm: str) -> str:
    return f"pk_{realm}"


def _check_realm(realm: Any) -> str:
    if realm not in REALMS:
        fail(400, "Unknown login type.")
    return realm


# ---------- passwords ----------
SCRYPT = {"n": 2**14, "r": 8, "p": 1}


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, dklen=32, **SCRYPT)
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str | None) -> bool:
    if not stored or not stored.startswith("scrypt$"):
        # Spend the same time either way, so a missing account cannot be told apart by timing.
        hashlib.scrypt(password.encode(), salt=b"0" * 16, dklen=32, **SCRYPT)
        return False
    try:
        _, n, r, p, salt, digest = stored.split("$")
        got = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), dklen=32, n=int(n), r=int(r), p=int(p))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(got.hex(), digest)


def password_problem(password: str) -> str | None:
    if len(password) < 10:
        return "Use at least 10 characters."
    if len(password) > 200:
        return "That password is too long."
    if password.isdigit() or password.isalpha():
        return "Mix letters with numbers or symbols."
    return None


# ---------- sessions ----------

def _new_session(user_id: int, realm: str) -> str:
    hours = config.ADMIN_SESSION_HOURS if realm == "admin" else config.USER_SESSION_DAYS * 24
    t = token(24)
    insert("sessions", {"token": t, "user_id": user_id, "realm": realm, "created_at": at(), "expires_at": at(now_ms() + hours * 3_600_000)}, returning=None)
    return t


def session_user(realm: str, session_token: str | None) -> Row | None:
    if not session_token:
        return None
    u = get(
        """SELECT u.id, u.phone, u.email, u.name, u.role, u.status, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token = %s AND s.realm = %s""",
        session_token,
        realm,
    )
    if not u:
        return None
    if ms(u["expires_at"]) < now_ms() or u["status"] != "ACTIVE" or u["role"] not in ROLES[realm]:
        run("DELETE FROM sessions WHERE token = %s", session_token)
        return None
    return u


def end_session(session_token: str | None) -> Row | None:
    if not session_token:
        return None
    row = get("DELETE FROM sessions WHERE token = %s RETURNING user_id, realm", session_token)
    return row


# ---------- phone + one-time code ----------
OTP_TTL_MS = 5 * 60_000
OTP_MAX_TRIES = 5


def request_otp(data: Row) -> Row:
    phone = clean_phone(data.get("phone"))
    realm = _check_realm(data.get("realm"))
    if realm == "admin":
        fail(400, "Team accounts sign in with email and password.")
    if not phone:
        fail(422, "Enter a 10 digit mobile number.")
    user = get("SELECT id, phone, name, role, status FROM users WHERE phone = %s", phone)
    if user and user["status"] != "ACTIVE":
        fail(403, "This account is switched off. Contact Parts Kart.")
    if realm != "customer" and (not user or user["role"] not in ROLES[realm]):
        fail(404, NOT_FOUND[realm])
    if realm == "customer" and user and user["role"] not in ROLES["customer"]:
        fail(409, "This number belongs to a shop, rider or team account. Use a different number to order.")
    code = digits(6)
    run(
        """INSERT INTO otp_codes (phone, code, attempts, expires_at) VALUES (%s, %s, 0, %s)
           ON CONFLICT (phone) DO UPDATE SET code = excluded.code, attempts = 0, expires_at = excluded.expires_at""",
        phone, code, at(now_ms() + OTP_TTL_MS),
    )
    notify("sms", realm, user["id"] if user else None, f"+91 {phone}", "Login code", f"{code} is your Parts Kart login code. It is valid for 5 minutes.")
    # localCode exists only because this build has no SMS provider attached.
    return {"sent": True, "known": bool(user), "localCode": code}


def verify_otp(data: Row) -> tuple[Row, str]:
    phone = clean_phone(data.get("phone"))
    realm = _check_realm(data.get("realm"))
    if realm == "admin":
        fail(400, "Team accounts sign in with email and password.")
    row = get("SELECT code, attempts, expires_at FROM otp_codes WHERE phone = %s", phone)
    if not row:
        fail(401, "That code is not right. Check it and try again.")
    if row["attempts"] >= OTP_MAX_TRIES:
        fail(429, "Too many wrong codes. Ask for a new one.")
    if not hmac.compare_digest(row["code"], s(data.get("code"), 8)):
        run("UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = %s", phone)
        fail(401, "That code is not right. Check it and try again.")
    if ms(row["expires_at"]) < now_ms():
        fail(401, "That code has expired. Ask for a new one.")
    name = s(data.get("name"), 80)

    def work() -> tuple[Row, str]:
        run("DELETE FROM otp_codes WHERE phone = %s", phone)
        user = get("SELECT id, phone, email, name, role, status FROM users WHERE phone = %s", phone)
        if not user:
            if realm != "customer":
                raise ApiError(404, NOT_FOUND[realm])
            role = "mechanic" if data.get("mechanic") else "customer"
            uid = insert("users", {"phone": phone, "name": name, "role": role, "created_at": at(), "updated_at": at()})
            user = {"id": uid, "phone": phone, "email": None, "name": name, "role": role, "status": "ACTIVE"}
        elif realm == "customer" and name and not user["name"]:
            run("UPDATE users SET name = %s, updated_at = now() WHERE id = %s", name, user["id"])
            user["name"] = name
        if user["role"] not in ROLES[realm]:
            raise ApiError(409, "This number belongs to another kind of account.")
        sess = _new_session(user["id"], realm)
        if realm == "shop":
            # A person has signed in to this shop: from now on the demo autopilot leaves its pings to them,
            # including pings that are already waiting.
            store = get("SELECT id FROM stores WHERE owner_user_id = %s", user["id"])
            if store:
                run("UPDATE stores SET manual = true, last_seen_at = %s WHERE id = %s", at(), store["id"])
                run("UPDATE pings SET sim_answer = NULL, sim_at = NULL WHERE store_id = %s AND status = 'PENDING'", store["id"])
        return user, sess

    return tx(work)


# ---------- team: email + password ----------
LOCK_WINDOW_MS = 15 * 60_000
LOCK_AFTER = 5


def admin_login(data: Row, ip: str) -> tuple[Row, str]:
    email = clean_email(data.get("email"))
    password = data.get("password") if isinstance(data.get("password"), str) else ""
    if not email or not password:
        fail(422, "Enter your work email and password.")
    keys = [f"email:{email}", f"ip:{ip}"]
    since = at(now_ms() - LOCK_WINDOW_MS)
    for k in keys:
        n = get("SELECT COUNT(*) AS n FROM auth_failures WHERE login = %s AND at >= %s", k, since)["n"]
        if n >= LOCK_AFTER * (4 if k.startswith("ip:") else 1):
            fail(429, "Too many wrong attempts. Wait 15 minutes and try again.")
    user = get("SELECT id, phone, email, name, role, status, password_hash FROM users WHERE email = %s", email)
    ok = check_password(password, user["password_hash"] if user else None)
    if not ok or not user or user["role"] not in ROLES["admin"]:
        for k in keys:
            insert("auth_failures", {"login": k, "at": at()}, returning=None)
        fail(401, "That email and password do not match a Parts Kart team account.")
    if user["status"] != "ACTIVE":
        fail(403, "This team account is switched off.")
    run("DELETE FROM auth_failures WHERE login = %s", keys[0])
    sess = _new_session(user["id"], "admin")
    user.pop("password_hash", None)
    return user, sess


def change_password(user: Row, data: Row) -> Row:
    current = data.get("current") if isinstance(data.get("current"), str) else ""
    nxt = data.get("next") if isinstance(data.get("next"), str) else ""
    row = get("SELECT password_hash FROM users WHERE id = %s", user["id"])
    if not check_password(current, row["password_hash"] if row else None):
        fail(401, "Your current password is not right.")
    problem = password_problem(nxt)
    if problem:
        fail(422, problem)
    run("UPDATE users SET password_hash = %s, updated_at = now() WHERE id = %s", hash_password(nxt), user["id"])
    return {"ok": True}


def create_team_account(email: str, name: str, role: str, password: str) -> int:
    email = clean_email(email)
    if not email:
        fail(422, "Enter a valid email.")
    if role not in ROLES["admin"]:
        fail(422, "A team role is admin or garage.")
    problem = password_problem(password)
    if problem:
        fail(422, problem)
    if get("SELECT 1 AS ok FROM users WHERE email = %s", email):
        fail(409, "That email already has an account.")
    return insert(
        "users",
        {"email": email, "name": s(name, 80) or email.split("@")[0], "role": role, "password_hash": hash_password(password), "created_at": at(), "updated_at": at()},
    )


def permissions(user: Row) -> list[str]:
    return PERMISSIONS.get(user["role"], [])


def me(realm: str, user: Row | None) -> Row:
    if not user:
        return {"user": None}
    out: Row = {"name": user["name"], "role": user["role"]}
    if user.get("phone"):
        out["phone"] = f"{user['phone'][:2]}••••••{user['phone'][-2:]}"
    if realm == "admin":
        out["email"] = user.get("email")
        out["permissions"] = permissions(user)
    return {"user": out}
