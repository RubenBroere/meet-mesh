using System.Net;
using System.Net.Sockets;

namespace MeetMesh.Core.Security;

/// <summary>
/// Creates hardened <see cref="SocketsHttpHandler"/> instances for untrusted user-supplied URLs
/// (subscribed ICS feeds, failure webhooks). Disables automatic redirects and validates every
/// resolved IP address at socket connect time to eliminate redirect SSRF and DNS-rebinding TOCTOU.
/// </summary>
public static class OutboundHttpClientHandlerFactory
{
    public static SocketsHttpHandler Create(bool allowPrivateAndHttp)
    {
        return new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            ConnectTimeout = TimeSpan.FromSeconds(10),
            ConnectCallback = async (context, ct) =>
            {
                var host = context.DnsEndPoint.Host.TrimEnd('.');
                var port = context.DnsEndPoint.Port;

                IPAddress[] addresses;
                if (IPAddress.TryParse(host, out var literalIp))
                {
                    addresses = [literalIp];
                }
                else
                {
                    addresses = await Dns.GetHostAddressesAsync(host, ct);
                }

                if (addresses.Length == 0)
                {
                    throw new HttpRequestException($"Could not resolve hostname '{host}'.");
                }

                if (!allowPrivateAndHttp)
                {
                    if (
                        string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
                        || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
                    )
                    {
                        throw new HttpRequestException(
                            "Outbound connections to localhost are blocked."
                        );
                    }

                    foreach (var ip in addresses)
                    {
                        if (OutboundUrlValidator.IsRestrictedAddress(ip))
                        {
                            throw new HttpRequestException(
                                "Outbound connection blocked: host resolves to a restricted IP address."
                            );
                        }
                    }
                }

                Exception? lastException = null;
                foreach (var ip in addresses)
                {
                    var socket = new Socket(ip.AddressFamily, SocketType.Stream, ProtocolType.Tcp)
                    {
                        NoDelay = true,
                    };
                    try
                    {
                        await socket.ConnectAsync(new IPEndPoint(ip, port), ct);
                        return new NetworkStream(socket, ownsSocket: true);
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        socket.Dispose();
                        lastException = ex;
                    }
                    catch
                    {
                        socket.Dispose();
                        throw;
                    }
                }

                throw new HttpRequestException(
                    $"Failed to connect to '{host}:{port}'.",
                    lastException
                );
            },
        };
    }
}
