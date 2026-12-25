using System.Net;
using System.Net.Sockets;

namespace MeetMesh.Core.Security;

public static class OutboundUrlValidator
{
    public static string NormalizeCalendarFeedUrl(string? rawUrl)
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return string.Empty;
        }

        var trimmed = rawUrl.Trim();
        if (trimmed.StartsWith("webcal://", StringComparison.OrdinalIgnoreCase))
        {
            return "https://" + trimmed["webcal://".Length..];
        }

        if (trimmed.StartsWith("webcals://", StringComparison.OrdinalIgnoreCase))
        {
            return "https://" + trimmed["webcals://".Length..];
        }

        return trimmed;
    }

    public static async Task<(
        bool IsValid,
        Uri? NormalizedUri,
        string? Error
    )> ValidateOutboundUrlAsync(
        string? rawUrl,
        bool allowPrivateAndHttp,
        bool normalizeWebcal = false,
        CancellationToken ct = default
    )
    {
        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            return (false, null, "URL is required.");
        }

        var candidate = normalizeWebcal ? NormalizeCalendarFeedUrl(rawUrl) : rawUrl.Trim();
        if (!Uri.TryCreate(candidate, UriKind.Absolute, out var uri))
        {
            return (false, null, "URL must be a valid absolute URL.");
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            return (false, null, "URL must not contain embedded credentials.");
        }

        if (!allowPrivateAndHttp && uri.Scheme != Uri.UriSchemeHttps)
        {
            return (
                false,
                null,
                normalizeWebcal ? "URL must use HTTPS (or webcal://)." : "URL must use HTTPS."
            );
        }

        if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)
        {
            return (
                false,
                null,
                normalizeWebcal
                    ? "URL must use http, https, or webcal."
                    : "URL must use http or https."
            );
        }

        if (!allowPrivateAndHttp && uri.Port != 443)
        {
            return (false, null, "URL must use the standard HTTPS port (443).");
        }

        if (!allowPrivateAndHttp)
        {
            var host = uri.DnsSafeHost.TrimEnd('.');
            if (
                string.IsNullOrWhiteSpace(host)
                || uri.IsLoopback
                || string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
                || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            )
            {
                return (false, null, "URL cannot point to localhost or loopback addresses.");
            }

            if (IPAddress.TryParse(host, out var literalAddress))
            {
                if (IsRestrictedAddress(literalAddress))
                {
                    return (
                        false,
                        null,
                        "URL resolves to a private, link-local, or loopback IP address."
                    );
                }

                return (true, uri, null);
            }

            try
            {
                var addresses = await Dns.GetHostAddressesAsync(host, ct);
                if (addresses.Length == 0)
                {
                    return (false, null, $"Could not resolve hostname '{host}'.");
                }

                foreach (var addr in addresses)
                {
                    if (IsRestrictedAddress(addr))
                    {
                        return (
                            false,
                            null,
                            "URL resolves to a private, link-local, or loopback IP address."
                        );
                    }
                }
            }
            catch (SocketException)
            {
                return (false, null, $"Could not resolve hostname '{host}'.");
            }
        }

        return (true, uri, null);
    }

    public static bool IsRestrictedAddress(IPAddress address)
    {
        if (
            IPAddress.IsLoopback(address)
            || address.Equals(IPAddress.Any)
            || address.Equals(IPAddress.Broadcast)
            || address.Equals(IPAddress.IPv6Any)
        )
        {
            return true;
        }

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            return IsRestrictedIPv4Bytes(address.GetAddressBytes());
        }

        if (address.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (address.IsIPv4MappedToIPv6)
            {
                return IsRestrictedAddress(address.MapToIPv4());
            }

            if (address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || address.IsIPv6Multicast)
            {
                return true;
            }

            var bytes = address.GetAddressBytes();

            // Unique local addresses (fc00::/7)
            if ((bytes[0] & 0xFE) == 0xFC)
            {
                return true;
            }

            // Deprecated IPv4-compatible IPv6 (::/96, e.g. ::127.0.0.1)
            if (IsAllZero(bytes, 0, 12))
            {
                return IsRestrictedIPv4Bytes(bytes.AsSpan(12, 4)) || IsAllZero(bytes, 12, 4);
            }

            // Discard prefix (100::/64)
            if (bytes[0] == 0x01 && bytes[1] == 0x00 && IsAllZero(bytes, 2, 6))
            {
                return true;
            }

            // NAT64 well-known prefix (64:ff9b::/96) and local-use (64:ff9b:1::/48)
            if (bytes[0] == 0x00 && bytes[1] == 0x64 && bytes[2] == 0xFF && bytes[3] == 0x9B)
            {
                if (bytes[4] == 0x00 && bytes[5] == 0x01)
                {
                    return true;
                }

                if (IsAllZero(bytes, 4, 8))
                {
                    return IsRestrictedIPv4Bytes(bytes.AsSpan(12, 4));
                }
            }

            // 6to4 (2002::/16) embeds an IPv4 address in bytes 2..5
            if (bytes[0] == 0x20 && bytes[1] == 0x02)
            {
                return IsRestrictedIPv4Bytes(bytes.AsSpan(2, 4));
            }

            // Teredo (2001:0000::/32)
            if (bytes[0] == 0x20 && bytes[1] == 0x01 && bytes[2] == 0x00 && bytes[3] == 0x00)
            {
                return true;
            }

            // Documentation prefix (2001:db8::/32)
            if (bytes[0] == 0x20 && bytes[1] == 0x01 && bytes[2] == 0x0D && bytes[3] == 0xB8)
            {
                return true;
            }

            // Benchmarking (2001:2::/48) and IETF protocol assignments (2001::/23)
            if (
                bytes[0] == 0x20
                && bytes[1] == 0x01
                && bytes[2] == 0x00
                && (bytes[3] & 0xFE) == 0x00
            )
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsRestrictedIPv4Bytes(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length != 4)
        {
            return true;
        }

        byte b0 = bytes[0],
            b1 = bytes[1],
            b2 = bytes[2];
        return b0 == 0
            || // 0.0.0.0/8 ("this network")
            b0 == 10
            || // 10.0.0.0/8 (RFC 1918)
            (b0 == 100 && b1 >= 64 && b1 <= 127)
            || // 100.64.0.0/10 (CGNAT)
            b0 == 127
            || // 127.0.0.0/8 (Loopback)
            (b0 == 169 && b1 == 254)
            || // 169.254.0.0/16 (Link-local / cloud metadata)
            (b0 == 172 && b1 >= 16 && b1 <= 31)
            || // 172.16.0.0/12 (RFC 1918)
            (b0 == 192 && b1 == 0 && b2 == 0)
            || // 192.0.0.0/24 (IETF protocol)
            (b0 == 192 && b1 == 0 && b2 == 2)
            || // 192.0.2.0/24 (TEST-NET-1)
            (b0 == 192 && b1 == 88 && b2 == 99)
            || // 192.88.99.0/24 (6to4 relay)
            (b0 == 192 && b1 == 168)
            || // 192.168.0.0/16 (RFC 1918)
            (b0 == 198 && (b1 == 18 || b1 == 19))
            || // 198.18.0.0/15 (Benchmarking)
            (b0 == 198 && b1 == 51 && b2 == 100)
            || // 198.51.100.0/24 (TEST-NET-2)
            (b0 == 203 && b1 == 0 && b2 == 113)
            || // 203.0.113.0/24 (TEST-NET-3)
            b0 >= 224; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
    }

    private static bool IsAllZero(ReadOnlySpan<byte> bytes, int start, int length)
    {
        for (var i = start; i < start + length; i++)
        {
            if (bytes[i] != 0)
            {
                return false;
            }
        }

        return true;
    }
}
