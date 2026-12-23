"""Read the local Mixpanel service account without permitting a Keychain prompt."""

import ctypes as c
import json
import sys

SERVICE = b"mixpanel.readonly"
ACCOUNT = b"SA_Local_Query"


def credentials():
    if sys.platform != "darwin":
        raise RuntimeError("This authentication path requires macOS Keychain.")
    sec = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
    sec.SecKeychainSetUserInteractionAllowed.argtypes = [c.c_ubyte]
    sec.SecKeychainSetUserInteractionAllowed.restype = c.c_int32
    sec.SecKeychainFindGenericPassword.argtypes = [
        c.c_void_p, c.c_uint32, c.c_char_p, c.c_uint32, c.c_char_p,
        c.POINTER(c.c_uint32), c.POINTER(c.c_void_p), c.c_void_p,
    ]
    sec.SecKeychainFindGenericPassword.restype = c.c_int32
    sec.SecKeychainItemFreeContent.argtypes = [c.c_void_p, c.c_void_p]
    sec.SecKeychainItemFreeContent.restype = c.c_int32
    status = sec.SecKeychainSetUserInteractionAllowed(0)
    if status:
        raise RuntimeError(f"Cannot disable Keychain interaction (OSStatus {status}).")
    size, data = c.c_uint32(), c.c_void_p()
    status = sec.SecKeychainFindGenericPassword(
        None, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT,
        c.byref(size), c.byref(data), None,
    )
    if status:
        raise RuntimeError(f"Cannot read {ACCOUNT.decode()} from Keychain "
                           f"(OSStatus {status}, interaction disabled).")
    try:
        entry = json.loads(c.string_at(data, size.value))
    except (UnicodeError, ValueError):
        raise RuntimeError("Invalid Mixpanel Keychain item format.") from None
    finally:
        sec.SecKeychainItemFreeContent(None, data)
    if not isinstance(entry, dict):
        raise RuntimeError("Invalid Mixpanel Keychain item format.")
    username, secret = entry.get("username"), entry.get("secret")
    if (not isinstance(username, str) or not username or ":" in username
            or not isinstance(secret, str) or not secret):
        raise RuntimeError("Invalid Mixpanel Keychain item fields.")
    return username, secret
