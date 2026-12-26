#!/usr/bin/env python3
"""The code an authenticator app shows for a secret (RFC 6238, SHA-1, 6 digits, 30 s): totp.py <base32> [<steps from now>]"""

import base64
import hashlib
import hmac
import sys
import time

secret = base64.b32decode(sys.argv[1] + "=" * (-len(sys.argv[1]) % 8))
step = int(time.time()) // 30 + (int(sys.argv[2]) if len(sys.argv) > 2 else 0)
mac = hmac.new(secret, step.to_bytes(8, "big"), hashlib.sha1).digest()
at = mac[-1] & 15
print(f"{(int.from_bytes(mac[at : at + 4], 'big') & 0x7FFFFFFF) % 1_000_000:06}")
