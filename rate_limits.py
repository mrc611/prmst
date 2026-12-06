"""Small per-client limits for public writes and staff authentication."""

import ipaddress
import os
import time
from collections import OrderedDict, deque
from threading import Lock


TRUSTED_PROXIES = tuple(
    ipaddress.ip_network(value.strip(), strict=False)
    for value in os.environ.get("TRUSTED_PROXY_NETWORKS", "").split(",") if value.strip()
)
WINDOWS = OrderedDict()
LOCK = Lock()


def client_key(peer, forwarded):
    address = ipaddress.ip_address(peer)
    if not forwarded or not any(address in network for network in TRUSTED_PROXIES):
        return str(address)
    # Header entries to the left of the nearest untrusted hop are supplied by the client.
    for hop in reversed(forwarded.split(",")[-12:]):
        try:
            candidate = ipaddress.ip_address(hop.strip())
        except ValueError:
            break
        if not any(candidate in network for network in TRUSTED_PROXIES):
            return str(candidate)
    return str(address)


def allowed(scope, key, limit, seconds):
    now = time.monotonic()
    with LOCK:
        window = WINDOWS.setdefault((scope, key), deque())
        WINDOWS.move_to_end((scope, key))
        while window and now - window[0] >= seconds:
            window.popleft()
        if len(window) >= limit:
            return False
        window.append(now)
        if len(WINDOWS) > 8000:
            WINDOWS.popitem(last=False)
    return True
