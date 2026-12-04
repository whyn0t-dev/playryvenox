from slowapi import Limiter

from security import client_ip, rate_limit_key

limiter = Limiter(key_func=rate_limit_key)


def ip_key(request) -> str:
    return "ip:" + client_ip(request)
