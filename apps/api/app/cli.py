"""Command line tasks.

    python -m app.cli migrate                      apply database migrations
    python -m app.cli reset-demo                   wipe every table and load the Tumakuru demo data
    python -m app.cli create-admin EMAIL [--name NAME] [--role admin|garage]
                                                   create a team account (asks for the password)
    python -m app.cli set-password EMAIL           change a team account's password
"""

from __future__ import annotations

import argparse
import getpass
import sys

from . import db
from .core import ApiError


def _password(confirm: bool = True) -> str:
    pw = getpass.getpass("Password (10+ characters, letters and numbers): ")
    if confirm and getpass.getpass("Again: ") != pw:
        sys.exit("The two passwords do not match.")
    return pw


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="python -m app.cli")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    reset = sub.add_parser("reset-demo")
    reset.add_argument("--yes", action="store_true", help="do not ask for confirmation")
    ca = sub.add_parser("create-admin")
    ca.add_argument("email")
    ca.add_argument("--name", default="")
    ca.add_argument("--role", default="admin", choices=["admin", "garage"])
    sp = sub.add_parser("set-password")
    sp.add_argument("email")
    args = p.parse_args(argv)

    if args.cmd == "migrate":
        from .main import migrate

        migrate()
        print("Migrations applied.")
        return

    if args.cmd == "reset-demo":
        from . import config, seed

        if not config.LOCAL:
            sys.exit("reset-demo is for local databases only (PK_LOCAL=0 is set).")
        if not args.yes and input(f"Wipe every table in {config.DATABASE_URL.rsplit('@', 1)[-1]} and reseed? Type yes: ").strip() != "yes":
            sys.exit("Nothing changed.")
        with db.connection():
            seed.reset_demo()
        print("Demo data loaded.")
        return

    from . import auth

    with db.connection():
        try:
            if args.cmd == "create-admin":
                uid = auth.create_team_account(args.email, args.name, args.role, _password())
                print(f"Team account {args.email} created (id {uid}, role {args.role}).")
            elif args.cmd == "set-password":
                row = db.get("SELECT id FROM users WHERE email = %s AND role IN ('admin', 'garage')", args.email.strip().lower())
                if not row:
                    sys.exit("No team account has that email.")
                pw = _password()
                problem = auth.password_problem(pw)
                if problem:
                    sys.exit(problem)
                db.run("UPDATE users SET password_hash = %s, updated_at = now() WHERE id = %s", auth.hash_password(pw), row["id"])
                db.run("DELETE FROM sessions WHERE user_id = %s", row["id"])
                print("Password changed. Existing sessions for this account were signed out.")
        except ApiError as e:
            sys.exit(e.message)


if __name__ == "__main__":
    main()
