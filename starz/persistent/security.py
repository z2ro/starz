"""Opaque, revocable database sessions and salted slow password hashes."""
import hashlib
import hmac
import re
import secrets
from contextvars import ContextVar

current_empire = ContextVar('current_empire', default=None)
COOKIE = 'starz_universe_session'
SESSION_SECONDS = 7 * 86400
# Without 0 O 1 I L 2 Z 5 S 8 B U, which are easy to take for one another on paper. A code draws 28 times from these 24: 128.4 bits.
CODE_ALPHABET = 'ACDEFGHJKMNPQRTVWXY34679'
NO_CODE = '0' * 64


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    value = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 600000).hex()
    return f'pbkdf2_sha256${salt}${value}'


def verify_password(password, encoded):
    return hmac.compare_digest(password_hash(password, encoded.split('$')[1]), encoded)


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def random_code(groups=7):
    """Groups of four characters: 18.3 bits of chance for each group."""
    return '-'.join(''.join(secrets.choice(CODE_ALPHABET) for _ in range(4)) for _ in range(groups))


def code_hash(code):
    """A fast hash is enough for a random code of 128 bits. Case, spaces and separators do not count."""
    return token_hash(re.sub(r'[\W_]+', '', code).upper())


def verify_code(code, stored):
    """The same work for a wrong code, an account without a code and no account at all."""
    return hmac.compare_digest(code_hash(code), stored or NO_CODE)
