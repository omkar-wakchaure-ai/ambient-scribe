"""Generate a PBKDF2 hash for the DOCTOR_PASSWORD_HASH environment setting."""

from getpass import getpass

from app.auth import hash_password


def main():
    password = getpass("Doctor password: ")
    confirmation = getpass("Confirm password: ")
    if password != confirmation:
        raise SystemExit("Passwords did not match.")
    try:
        print(hash_password(password))
    except ValueError as exc:
        raise SystemExit(str(exc)) from exc


if __name__ == "__main__":
    main()
