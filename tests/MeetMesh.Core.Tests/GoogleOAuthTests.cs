using Google.Apis.Auth.OAuth2.Responses;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Data;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class GoogleOAuthTests
{
    [Theory]
    [InlineData("", "", false, false)]
    [InlineData("   ", "   ", false, false)]
    [InlineData("client-id", "", false, true)]
    [InlineData("", "client-secret", false, true)]
    [InlineData("client-id", "client-secret", true, false)]
    public void GoogleOAuthOptions_ReportsConfigurationStateAccurately(
        string clientId,
        string clientSecret,
        bool expectedConfigured,
        bool expectedPartiallyConfigured
    )
    {
        var opts = new GoogleOAuthOptions { ClientId = clientId, ClientSecret = clientSecret };

        Assert.Equal(expectedConfigured, opts.IsConfigured);
        Assert.Equal(expectedPartiallyConfigured, opts.IsPartiallyConfigured);
    }

    [Theory]
    [InlineData("invalid_grant", true)]
    [InlineData("INVALID_GRANT", true)]
    [InlineData("unauthorized_client", true)]
    [InlineData("deleted_client", true)]
    [InlineData("invalid_client", true)]
    [InlineData("temporarily_unavailable", false)]
    [InlineData("server_error", false)]
    [InlineData("", false)]
    public void IsPermanentOAuthError_ClassifiesPermanentVsTransientTokenErrors(
        string errorCode,
        bool expectedPermanent
    )
    {
        var ex = new TokenResponseException(new TokenErrorResponse { Error = errorCode });
        Assert.Equal(expectedPermanent, GoogleCalendarProvider.IsPermanentOAuthError(ex));
    }

    [Fact]
    public void CreatePermanentOAuthException_DistinguishesRevokedGrantFromClientCredentialErrors()
    {
        var revoked = GoogleCalendarProvider.CreatePermanentOAuthException(
            new TokenResponseException(new TokenErrorResponse { Error = "invalid_grant" })
        );
        Assert.Contains(
            "expired or was revoked",
            revoked.Message,
            StringComparison.OrdinalIgnoreCase
        );

        var badClient = GoogleCalendarProvider.CreatePermanentOAuthException(
            new TokenResponseException(new TokenErrorResponse { Error = "invalid_client" })
        );
        Assert.Contains("Google__ClientId", badClient.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void BuildAuthorizationUrl_TrimsClientId_RequestsReadOnlyCalendarScope_AndThrowsWhenPartial()
    {
        var dbOpts = new DbContextOptionsBuilder<MeetMeshDbContext>().Options;
        using var db = new MeetMeshDbContext(dbOpts);

        var partialProvider = new GoogleCalendarProvider(
            db,
            new StubTokenProtector(),
            Microsoft.Extensions.Options.Options.Create(
                new GoogleOAuthOptions { ClientId = "only-id", ClientSecret = "" }
            ),
            new FixedClock(),
            NullLogger<GoogleCalendarProvider>.Instance
        );

        Assert.Throws<InvalidOperationException>(() =>
            partialProvider.BuildAuthorizationUrl(
                "state-123",
                new Uri("https://meet-mesh.example.com/api/calendars/callback")
            )
        );

        var validProvider = new GoogleCalendarProvider(
            db,
            new StubTokenProtector(),
            Microsoft.Extensions.Options.Options.Create(
                new GoogleOAuthOptions
                {
                    ClientId = "  prod-id.apps.googleusercontent.com \n",
                    ClientSecret = "prod-secret",
                }
            ),
            new FixedClock(),
            NullLogger<GoogleCalendarProvider>.Instance
        );

        var authUri = validProvider.BuildAuthorizationUrl(
            "state-123",
            new Uri("https://meet-mesh.example.com/api/calendars/callback")
        );

        var query = authUri.Query;
        Assert.Contains(
            "client_id=prod-id.apps.googleusercontent.com&",
            query,
            StringComparison.Ordinal
        );
        Assert.DoesNotContain("%0A", query, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("access_type=offline", query, StringComparison.Ordinal);
        Assert.Contains("prompt=consent", query, StringComparison.Ordinal);
        Assert.Contains(
            "calendar.readonly",
            Uri.UnescapeDataString(query),
            StringComparison.Ordinal
        );
    }

    private sealed class StubTokenProtector : ITokenProtector
    {
        public string Protect(string plaintext) => plaintext;

        public string Unprotect(string ciphertext) => ciphertext;
    }

    private sealed class FixedClock : IClock
    {
        public Instant GetCurrentInstant() => Instant.FromUtc(2026, 12, 19, 12, 0);
    }
}
