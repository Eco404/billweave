from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlparse


class NetworkTargetError(ValueError):
    pass


_ALWAYS_BLOCKED_HOSTS = {
    "metadata.google.internal",
    "metadata.azure.internal",
    "instance-data.ec2.internal",
}
_ALWAYS_BLOCKED_IPS = {
    ipaddress.ip_address("169.254.169.254"),
    ipaddress.ip_address("100.100.100.200"),
}


def validate_base_url(value: str, *, allow_private_network: bool, allow_insecure_http: bool) -> str:
    normalized = value.strip().rstrip("/")
    parsed = urlparse(normalized)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise NetworkTargetError("Only absolute HTTP(S) URLs are supported.")
    if parsed.username or parsed.password:
        raise NetworkTargetError("Credentials are not allowed in provider URLs.")
    if parsed.scheme == "http" and not allow_insecure_http:
        raise NetworkTargetError("Plain HTTP is disabled for this provider.")
    if parsed.hostname.lower() in _ALWAYS_BLOCKED_HOSTS:
        raise NetworkTargetError("Cloud metadata endpoints are not allowed.")
    if parsed.query or parsed.fragment:
        raise NetworkTargetError("Provider base URLs cannot contain query strings or fragments.")
    return normalized


async def validate_network_target(value: str, *, allow_private_network: bool, allow_insecure_http: bool) -> str:
    normalized = validate_base_url(
        value,
        allow_private_network=allow_private_network,
        allow_insecure_http=allow_insecure_http,
    )
    hostname = urlparse(normalized).hostname
    assert hostname is not None
    addresses = await asyncio.to_thread(_resolve_addresses, hostname)
    if not addresses:
        raise NetworkTargetError("Provider hostname could not be resolved.")
    for address in addresses:
        if address in _ALWAYS_BLOCKED_IPS or address.is_link_local:
            raise NetworkTargetError("Link-local and cloud metadata addresses are not allowed.")
        if address.is_multicast or address.is_unspecified or address.is_reserved:
            raise NetworkTargetError("The provider resolved to a reserved address.")
        if not allow_private_network and not address.is_global:
            raise NetworkTargetError("Private network addresses are disabled for this provider.")
    return normalized


def _resolve_addresses(hostname: str) -> set[ipaddress.IPv4Address | ipaddress.IPv6Address]:
    try:
        literal = ipaddress.ip_address(hostname)
    except ValueError:
        try:
            records = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise NetworkTargetError("Provider hostname could not be resolved.") from exc
        return {ipaddress.ip_address(item[4][0]) for item in records}
    return {literal}
