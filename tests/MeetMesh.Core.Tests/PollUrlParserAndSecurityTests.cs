using System.Net;
using System.Security.Cryptography;
using System.Xml.Linq;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Polls;
using MeetMesh.Core.Security;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class PollUrlParserAndSecurityTests
{
    [Theory]
    [InlineData(
        "https://lettucemeet.com/l/AbC123",
        PollProvider.LettuceMeet,
        "AbC123",
        "https://lettucemeet.com/l/AbC123"
    )]
    [InlineData(
        "https://www.lettucemeet.com/event/my-poll_99/",
        PollProvider.LettuceMeet,
        "my-poll_99",
        "https://www.lettucemeet.com/event/my-poll_99"
    )]
    [InlineData(
        "https://datumprikker.nl/p/xyz789",
        PollProvider.Datumprikker,
        "xyz789",
        "https://datumprikker.nl/p/xyz789"
    )]
    [InlineData(
        "https://www.datumprikker.com/afspraak/dinner-2026?token=abc",
        PollProvider.Datumprikker,
        "dinner-2026",
        "https://www.datumprikker.com/afspraak/dinner-2026?token=abc"
    )]
    [InlineData(
        "https://timeful.app/e/AbC123",
        PollProvider.Timeful,
        "AbC123",
        "https://timeful.app/e/AbC123"
    )]
    [InlineData(
        "https://www.timeful.app/e/65f1a2b3c4d5e6f7a8b9c0d1/",
        PollProvider.Timeful,
        "65f1a2b3c4d5e6f7a8b9c0d1",
        "https://www.timeful.app/e/65f1a2b3c4d5e6f7a8b9c0d1"
    )]
    [InlineData(
        "https://schej.it/e/legacy_42/responded",
        PollProvider.Timeful,
        "legacy_42",
        "https://schej.it/e/legacy_42"
    )]
    public void TryParse_ValidUrls_ExtractsCanonicalUrlProviderAndPollId(
        string url,
        PollProvider expectedProvider,
        string expectedId,
        string expectedCanonicalUrl
    )
    {
        var ok = PollUrlParser.TryParse(url, out var parsed, out var error);

        Assert.True(ok, error);
        Assert.NotNull(parsed);
        Assert.Equal(expectedProvider, parsed.Provider);
        Assert.Equal(expectedId, parsed.ExternalPollId);
        Assert.Equal(expectedCanonicalUrl, parsed.NormalizedUrl);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not-a-url")]
    [InlineData("http://lettucemeet.com/l/AbC123")]
    [InlineData("http://datumprikker.nl/p/xyz789")]
    [InlineData("http://timeful.app/e/AbC123")]
    [InlineData("https://user:pass@lettucemeet.com/l/AbC123")]
    [InlineData("https://lettucemeet.com:8443/l/AbC123")]
    [InlineData("https://example.com/poll/123")]
    [InlineData("https://lettucemeet.com/")]
    [InlineData("https://timeful.app/")]
    [InlineData("https://timeful.app/g/team-group")]
    [InlineData("https://timeful.app/s/signup-form")]
    [InlineData("https://datumprikker.nl/")]
    public void TryParse_InvalidOrUnsupportedUrls_ReturnsFalse(string url)
    {
        var ok = PollUrlParser.TryParse(url, out var parsed, out var error);
        Assert.False(ok);
        Assert.Null(parsed);
        Assert.False(string.IsNullOrWhiteSpace(error));
    }

    [Fact]
    public void TryParse_OverlongPollIdOrUrl_ReturnsFalse()
    {
        var longId = new string('a', 260);
        Assert.False(PollUrlParser.TryParse($"https://lettucemeet.com/l/{longId}", out _, out _));

        var longQuery = new string('x', 2050);
        Assert.False(
            PollUrlParser.TryParse($"https://datumprikker.nl/p/abc?q={longQuery}", out _, out _)
        );
    }

    [Theory]
    [InlineData("0.0.0.0", true)]
    [InlineData("10.0.0.1", true)]
    [InlineData("100.64.0.1", true)] // CGNAT RFC 6598
    [InlineData("127.0.0.1", true)]
    [InlineData("169.254.169.254", true)] // Cloud metadata / link-local
    [InlineData("172.16.0.1", true)]
    [InlineData("192.0.0.1", true)] // IETF protocol assignments
    [InlineData("192.0.2.1", true)] // TEST-NET-1
    [InlineData("192.168.1.10", true)]
    [InlineData("198.18.0.1", true)] // Benchmarking
    [InlineData("198.51.100.1", true)] // TEST-NET-2
    [InlineData("203.0.113.1", true)] // TEST-NET-3
    [InlineData("224.0.0.1", true)] // Multicast
    [InlineData("240.0.0.1", true)] // Reserved
    [InlineData("::1", true)]
    [InlineData("::", true)]
    [InlineData("fc00::1", true)]
    [InlineData("fe80::1", true)]
    [InlineData("ff02::1", true)] // IPv6 multicast
    [InlineData("::ffff:127.0.0.1", true)] // IPv4-mapped loopback
    [InlineData("::127.0.0.1", true)] // IPv4-compatible loopback
    [InlineData("64:ff9b::127.0.0.1", true)] // NAT64 well-known prefix -> loopback
    [InlineData("64:ff9b:1::10.0.0.1", true)] // NAT64 local-use prefix
    [InlineData("2002:7f00:0001::1", true)] // 6to4 -> 127.0.0.1
    [InlineData("2001:0000::1", true)] // Teredo
    [InlineData("2001:db8::1", true)] // Documentation
    [InlineData("1.1.1.1", false)]
    [InlineData("8.8.8.8", false)]
    [InlineData("93.184.216.34", false)]
    [InlineData("2606:2800:220:1:248:1893:25c8:1946", false)]
    public void OutboundUrlValidator_IsRestrictedAddress_ClassifiesSpecialRanges(
        string ip,
        bool expectedRestricted
    )
    {
        var address = IPAddress.Parse(ip);
        Assert.Equal(expectedRestricted, OutboundUrlValidator.IsRestrictedAddress(address));
    }

    [Theory]
    [InlineData("http://calendar.example.com/feed.ics")]
    [InlineData("https://user:pass@calendar.example.com/feed.ics")]
    [InlineData("https://calendar.example.com:8443/feed.ics")]
    [InlineData("https://localhost/feed.ics")]
    [InlineData("https://localhost./feed.ics")]
    [InlineData("https://sub.localhost/feed.ics")]
    [InlineData("https://127.0.0.1/feed.ics")]
    [InlineData("https://169.254.169.254/latest/meta-data/")]
    [InlineData("https://[::1]/feed.ics")]
    [InlineData("https://[2002:7f00:0001::1]/feed.ics")]
    public async Task OutboundUrlValidator_ValidateOutboundUrlAsync_RejectsUnsafeUrlsInStrictMode(
        string url
    )
    {
        var (isValid, _, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
            url,
            allowPrivateAndHttp: false,
            normalizeWebcal: true
        );

        Assert.False(isValid);
        Assert.False(string.IsNullOrWhiteSpace(error));
    }

    [Fact]
    public async Task OutboundUrlValidator_ValidateOutboundUrlAsync_AllowsPublicIpLiteralOverHttps443()
    {
        var (isValid, uri, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
            "https://93.184.216.34/feed.ics",
            allowPrivateAndHttp: false,
            normalizeWebcal: false
        );

        Assert.True(isValid, error);
        Assert.NotNull(uri);
        Assert.Equal("https://93.184.216.34/feed.ics", uri.ToString());
    }

    [Fact]
    public void MasterKeyXmlEncryptor_RoundTripsElement_AndRejectsWrongKeyOrTamperedCiphertext()
    {
        const string key1 = "super-secret-master-key-for-tests-1234567890";
        const string key2 = "different-secret-master-key-for-tests-098765";

        var encryptor = new MasterKeyXmlEncryptor(key1);
        var plaintext = new XElement(
            "key",
            new XAttribute("id", "k1"),
            new XElement("masterKey", "secret-bytes")
        );

        var encrypted = encryptor.Encrypt(plaintext);
        Assert.Equal(typeof(MasterKeyXmlDecryptor), encrypted.DecryptorType);
        Assert.DoesNotContain(
            "secret-bytes",
            encrypted.EncryptedElement.ToString(),
            StringComparison.Ordinal
        );

        var decrypted = MasterKeyXmlEncryptor.DecryptElement(encrypted.EncryptedElement, key1);
        Assert.Equal(
            plaintext.ToString(SaveOptions.DisableFormatting),
            decrypted.ToString(SaveOptions.DisableFormatting)
        );

        // Wrong key must fail AES-GCM authentication
        Assert.ThrowsAny<CryptographicException>(() =>
            MasterKeyXmlEncryptor.DecryptElement(encrypted.EncryptedElement, key2)
        );

        // Tampered payload must fail AES-GCM authentication
        var tamperedElement = new XElement(encrypted.EncryptedElement);
        var bytes = Convert.FromBase64String(tamperedElement.Element("value")!.Value);
        bytes[^1] ^= 0xFF;
        tamperedElement.Element("value")!.Value = Convert.ToBase64String(bytes);

        Assert.ThrowsAny<CryptographicException>(() =>
            MasterKeyXmlEncryptor.DecryptElement(tamperedElement, key1)
        );
    }
}
