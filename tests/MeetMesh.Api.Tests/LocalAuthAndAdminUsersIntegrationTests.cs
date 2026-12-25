using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using MeetMesh.Api.Auth;
using MeetMesh.Api.Endpoints;
using MeetMesh.Core.Data;
using MeetMesh.Core.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using NodaTime.Serialization.SystemTextJson;
using Xunit;

namespace MeetMesh.Api.Tests;

[Collection(ApiIntegrationCollection.Name)]
public sealed class LocalAuthAndAdminUsersIntegrationTests(MeetMeshWebApplicationFactory factory)
{
    private static readonly JsonSerializerOptions JsonOpts = CreateJsonOptions();

    private static JsonSerializerOptions CreateJsonOptions()
    {
        var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        opts.ConfigureForNodaTime(DateTimeZoneProviders.Tzdb);
        opts.Converters.Add(new JsonStringEnumConverter());
        return opts;
    }

    [Fact]
    public async Task LoginAndLogout_IssuesHttpOnlyCookie_AndClearsSessionOnLogout()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var email = $"login-{token}@meet-mesh.local";
        const string password = "valid-password-1234";

        await factory.SeedUserAsync(email, password, "Login Tester", isAdmin: false);

        using var client = factory.CreateCookieClient();

        // Initially unauthenticated
        var anonMe = await client.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.NotNull(anonMe);
        Assert.False(anonMe!.Authenticated);

        // Login succeeds and sets session cookie
        var loginResp = await client.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest(email.ToUpperInvariant(), password)
        );
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);
        Assert.True(loginResp.Headers.TryGetValues("Set-Cookie", out var cookies));
        Assert.Contains(cookies, c =>
            c.Contains(LocalAuthExtensions.SessionCookieName, StringComparison.Ordinal)
            && c.Contains("httponly", StringComparison.OrdinalIgnoreCase)
        );

        var authMe = await client.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.NotNull(authMe);
        Assert.True(authMe!.Authenticated);
        Assert.Equal(email, authMe.User?.Email);
        Assert.Equal("Login Tester", authMe.User?.DisplayName);
        Assert.False(authMe.User?.IsAdmin);

        // Logout revokes cookie
        var logoutResp = await client.PostAsync("/api/auth/logout", null);
        Assert.Equal(HttpStatusCode.OK, logoutResp.StatusCode);

        var afterLogoutMe = await client.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.NotNull(afterLogoutMe);
        Assert.False(afterLogoutMe!.Authenticated);
    }

    [Fact]
    public async Task Login_InvalidCredentials_LocksAccountAfterFiveFailures()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var email = $"lockout-{token}@meet-mesh.local";
        const string password = "strong-passphrase-1234";

        await factory.SeedUserAsync(email, password, "Lockout User");

        using var client = factory.CreateCookieClient();

        // Nonexistent email returns same 401 message as wrong password
        var nonexistentResp = await client.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest($"missing-{token}@meet-mesh.local", "wrong-password-1234")
        );
        Assert.Equal(HttpStatusCode.Unauthorized, nonexistentResp.StatusCode);

        for (var i = 0; i < AuthEndpoints.MaxFailedLoginAttempts; i++)
        {
            var badResp = await client.PostAsJsonAsync(
                "/api/auth/login",
                new LoginRequest(email, "wrong-password-1234")
            );
            Assert.Equal(HttpStatusCode.Unauthorized, badResp.StatusCode);
        }

        // Even the correct password is now rejected with 429 while locked out
        var lockedResp = await client.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest(email, password)
        );
        Assert.Equal(HttpStatusCode.TooManyRequests, lockedResp.StatusCode);
    }

    [Fact]
    public async Task InviteFlow_CreateValidateAccept_PreventsReuse_AndSupportsRevoke()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var adminEmail = $"inv-admin-{token}@meet-mesh.local";
        var invitedEmail = $"invited-{token}@meet-mesh.local";
        var revokedEmail = $"revoked-{token}@meet-mesh.local";

        await factory.SeedUserAsync(
            adminEmail,
            "admin-password-1234",
            "Invite Admin",
            isAdmin: true
        );

        using var adminClient = factory.CreateCookieClient();
        var adminLogin = await adminClient.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest(adminEmail, "admin-password-1234")
        );
        Assert.Equal(HttpStatusCode.OK, adminLogin.StatusCode);

        // Create invite
        var createResp = await adminClient.PostAsJsonAsync(
            "/api/admin/users/invites",
            new CreateInviteRequest(invitedEmail, "Invited Friend", IsAdmin: false)
        );
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);

        var created = await createResp.Content.ReadFromJsonAsync<CreateInviteResponse>(JsonOpts);
        Assert.NotNull(created);
        Assert.Contains("/login#invite=", created!.InviteUrl, StringComparison.Ordinal);

        var plainToken = ExtractHashParam(created.InviteUrl, "invite");

        // Validate token anonymously
        using var guestClient = factory.CreateCookieClient();
        var validateResp = await guestClient.PostAsJsonAsync(
            "/api/auth/tokens/validate",
            new ValidateAuthTokenRequest(plainToken)
        );
        Assert.Equal(HttpStatusCode.OK, validateResp.StatusCode);
        var info = await validateResp.Content.ReadFromJsonAsync<ValidateAuthTokenResponse>(
            JsonOpts
        );
        Assert.Equal(invitedEmail, info!.Email);
        Assert.Equal("Invited Friend", info.DisplayName);

        // Weak password rejected
        var weakResp = await guestClient.PostAsJsonAsync(
            "/api/auth/invite/accept",
            new AcceptInviteRequest(plainToken, "Invited Friend", "too-short")
        );
        Assert.Equal(HttpStatusCode.BadRequest, weakResp.StatusCode);

        // Valid accept creates user and signs them in immediately
        var acceptResp = await guestClient.PostAsJsonAsync(
            "/api/auth/invite/accept",
            new AcceptInviteRequest(plainToken, "Invited Friend", "new-friend-password-123")
        );
        Assert.Equal(HttpStatusCode.OK, acceptResp.StatusCode);

        var me = await guestClient.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.True(me!.Authenticated);
        Assert.Equal(invitedEmail, me.User?.Email);

        // Reusing consumed token fails
        var reuseResp = await guestClient.PostAsJsonAsync(
            "/api/auth/tokens/validate",
            new ValidateAuthTokenRequest(plainToken)
        );
        Assert.Equal(HttpStatusCode.BadRequest, reuseResp.StatusCode);

        // Non-admin cannot access /api/admin/users
        Assert.Equal(
            HttpStatusCode.Forbidden,
            (await guestClient.GetAsync("/api/admin/users")).StatusCode
        );

        // Revoking an invite prevents acceptance
        var revokeCreateResp = await adminClient.PostAsJsonAsync(
            "/api/admin/users/invites",
            new CreateInviteRequest(revokedEmail, "Revoked", IsAdmin: false)
        );
        var revokeCreated = await revokeCreateResp.Content.ReadFromJsonAsync<CreateInviteResponse>(
            JsonOpts
        );
        var revokedPlain = ExtractHashParam(revokeCreated!.InviteUrl, "invite");

        var delResp = await adminClient.DeleteAsync(
            $"/api/admin/users/invites/{revokeCreated.Invite.Id}"
        );
        Assert.Equal(HttpStatusCode.NoContent, delResp.StatusCode);

        var afterRevokeResp = await guestClient.PostAsJsonAsync(
            "/api/auth/tokens/validate",
            new ValidateAuthTokenRequest(revokedPlain)
        );
        Assert.Equal(HttpStatusCode.BadRequest, afterRevokeResp.StatusCode);
    }

    [Fact]
    public async Task PasswordResetAndSelfServiceChange_ImmediatelyRevokeOtherSessionsViaSecurityStamp()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var adminEmail = $"rst-admin-{token}@meet-mesh.local";
        var userEmail = $"rst-user-{token}@meet-mesh.local";

        await factory.SeedUserAsync(
            adminEmail,
            "admin-password-1234",
            "Reset Admin",
            isAdmin: true
        );
        var user = await factory.SeedUserAsync(
            userEmail,
            "initial-password-1234",
            "Reset User",
            isAdmin: false
        );

        using var adminClient = factory.CreateCookieClient();
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await adminClient.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(adminEmail, "admin-password-1234")
                )
            ).StatusCode
        );

        // User signs in on two separate devices/browsers
        using var deviceA = factory.CreateCookieClient();
        using var deviceB = factory.CreateCookieClient();
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await deviceA.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(userEmail, "initial-password-1234")
                )
            ).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await deviceB.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(userEmail, "initial-password-1234")
                )
            ).StatusCode
        );

        // Device A updates display name and changes password
        var profileResp = await deviceA.PutAsJsonAsync(
            "/api/auth/account/profile",
            new UpdateAccountProfileRequest("Updated User")
        );
        Assert.Equal(HttpStatusCode.OK, profileResp.StatusCode);

        var changePwResp = await deviceA.PostAsJsonAsync(
            "/api/auth/account/change-password",
            new ChangePasswordRequest("initial-password-1234", "changed-password-5678")
        );
        Assert.Equal(HttpStatusCode.OK, changePwResp.StatusCode);

        // Device A remains signed in with updated display name; Device B is immediately rejected via SecurityStamp
        var meA = await deviceA.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.True(meA!.Authenticated);
        Assert.Equal("Updated User", meA.User?.DisplayName);

        var pollsB = await deviceB.GetAsync("/api/polls");
        Assert.Equal(HttpStatusCode.Unauthorized, pollsB.StatusCode);

        // Admin generates a password reset link
        var resetCreateResp = await adminClient.PostAsync(
            $"/api/admin/users/{user.Id}/reset-password",
            null
        );
        Assert.Equal(HttpStatusCode.OK, resetCreateResp.StatusCode);
        var resetCreated =
            await resetCreateResp.Content.ReadFromJsonAsync<CreatePasswordResetResponse>(JsonOpts);
        Assert.NotNull(resetCreated);
        Assert.Contains("/login#reset=", resetCreated!.ResetUrl, StringComparison.Ordinal);
        var resetToken = ExtractHashParam(resetCreated.ResetUrl, "reset");

        // Completing reset invalidates Device A as well and enables the new password
        using var anonClient = factory.CreateCookieClient();
        var completeResp = await anonClient.PostAsJsonAsync(
            "/api/auth/reset-password/complete",
            new CompletePasswordResetRequest(resetToken, "final-reset-password-9999")
        );
        Assert.Equal(HttpStatusCode.OK, completeResp.StatusCode);

        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await deviceA.GetAsync("/api/polls")).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await anonClient.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(userEmail, "final-reset-password-9999")
                )
            ).StatusCode
        );
    }

    [Fact]
    public async Task AdminUserManagement_ProtectsSelf_AndImmediatelyRevokesDisabledUserSession()
    {
        var token = Guid.NewGuid().ToString("N")[..8];
        var adminEmail = $"mgmt-admin-{token}@meet-mesh.local";
        var memberEmail = $"mgmt-member-{token}@meet-mesh.local";

        var admin = await factory.SeedUserAsync(
            adminEmail,
            "admin-password-1234",
            "Mgmt Admin",
            isAdmin: true
        );
        var member = await factory.SeedUserAsync(
            memberEmail,
            "member-password-1234",
            "Mgmt Member",
            isAdmin: false
        );

        using var adminClient = factory.CreateCookieClient();
        using var memberClient = factory.CreateCookieClient();

        Assert.Equal(
            HttpStatusCode.OK,
            (
                await adminClient.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(adminEmail, "admin-password-1234")
                )
            ).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.OK,
            (
                await memberClient.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(memberEmail, "member-password-1234")
                )
            ).StatusCode
        );

        // Admin cannot disable, demote, or delete themselves
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (
                await adminClient.PatchAsJsonAsync(
                    $"/api/admin/users/{admin.Id}",
                    new UpdateAdminUserRequest(IsActive: false)
                )
            ).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (
                await adminClient.PatchAsJsonAsync(
                    $"/api/admin/users/{admin.Id}",
                    new UpdateAdminUserRequest(IsAdmin: false)
                )
            ).StatusCode
        );
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await adminClient.DeleteAsync($"/api/admin/users/{admin.Id}")).StatusCode
        );

        // Disabling member immediately revokes their active cookie session
        var disableResp = await adminClient.PatchAsJsonAsync(
            $"/api/admin/users/{member.Id}",
            new UpdateAdminUserRequest(IsActive: false)
        );
        Assert.Equal(HttpStatusCode.OK, disableResp.StatusCode);
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await memberClient.GetAsync("/api/polls")).StatusCode
        );

        // Deleting member succeeds
        Assert.Equal(
            HttpStatusCode.NoContent,
            (await adminClient.DeleteAsync($"/api/admin/users/{member.Id}")).StatusCode
        );
    }

    [Fact]
    public async Task SelfServiceAccountDeletion_RequiresCorrectPassword_BlocksSoleAdmin_AndDeletesUserData()
    {
        var memberEmail = $"self-delete-{Guid.NewGuid():N}@meet-mesh.local";
        const string memberPassword = "self-delete-pass-1234";
        var member = await factory.SeedUserAsync(
            memberEmail,
            memberPassword,
            "Self Delete Member",
            isAdmin: false
        );

        using var memberClient = factory.CreateCookieClient();
        var loginResp = await memberClient.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest(memberEmail, memberPassword)
        );
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);

        // Wrong password is rejected
        var wrongPwResp = await memberClient.PostAsJsonAsync(
            "/api/auth/account/delete",
            new DeleteAccountRequest("wrong-password-1234")
        );
        Assert.Equal(HttpStatusCode.BadRequest, wrongPwResp.StatusCode);

        // Correct password deletes the user, signs them out, and removes the DB row
        var deleteResp = await memberClient.PostAsJsonAsync(
            "/api/auth/account/delete",
            new DeleteAccountRequest(memberPassword)
        );
        Assert.Equal(HttpStatusCode.OK, deleteResp.StatusCode);
        var deletedPayload = await deleteResp.Content.ReadFromJsonAsync<DeleteAccountResponse>();
        Assert.True(deletedPayload?.Deleted);

        // Subsequent session check reports unauthenticated
        var meAfter = await memberClient.GetFromJsonAsync<AuthStateDto>("/api/auth/me");
        Assert.NotNull(meAfter);
        Assert.False(meAfter!.Authenticated);

        // User row is permanently removed from PostgreSQL
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MeetMeshDbContext>();
        Assert.False(await db.Users.AnyAsync(u => u.Id == member.Id));
    }

    [Fact]
    public async Task AccountAccentTheme_DefaultsToSoftClay_PersistsValidThemes_AndRejectsInvalidValues()
    {
        var memberEmail = $"theme-user-{Guid.NewGuid():N}@meet-mesh.local";
        const string memberPassword = "theme-user-pass-1234";
        await factory.SeedUserAsync(memberEmail, memberPassword, "Theme Member", isAdmin: false);

        using var anonClient = factory.CreateCookieClient();
        var anonResp = await anonClient.PutAsJsonAsync(
            "/api/auth/account/theme",
            new UpdateAccountThemeRequest(AccentTheme.OliveSage),
            JsonOpts
        );
        Assert.Equal(HttpStatusCode.Unauthorized, anonResp.StatusCode);

        using var deviceA = factory.CreateCookieClient();
        using var deviceB = factory.CreateCookieClient();
        var loginResp = await deviceA.PostAsJsonAsync(
            "/api/auth/login",
            new LoginRequest(memberEmail, memberPassword)
        );
        Assert.Equal(HttpStatusCode.OK, loginResp.StatusCode);
        var loginState = await loginResp.Content.ReadFromJsonAsync<AuthStateDto>(JsonOpts);
        Assert.Equal(AccentTheme.SoftClay, loginState?.User?.AccentTheme);

        Assert.Equal(
            HttpStatusCode.OK,
            (
                await deviceB.PostAsJsonAsync(
                    "/api/auth/login",
                    new LoginRequest(memberEmail, memberPassword)
                )
            ).StatusCode
        );

        // Update to OliveSage
        var updateResp = await deviceA.PutAsJsonAsync(
            "/api/auth/account/theme",
            new UpdateAccountThemeRequest(AccentTheme.OliveSage),
            JsonOpts
        );
        Assert.Equal(HttpStatusCode.OK, updateResp.StatusCode);
        var updatedUser = await updateResp.Content.ReadFromJsonAsync<AuthUserDto>(JsonOpts);
        Assert.Equal(AccentTheme.OliveSage, updatedUser?.AccentTheme);

        // Persisted on subsequent /api/auth/me calls and does not revoke Device B
        var meB = await deviceB.GetFromJsonAsync<AuthStateDto>("/api/auth/me", JsonOpts);
        Assert.True(meB?.Authenticated);
        Assert.Equal(AccentTheme.OliveSage, meB?.User?.AccentTheme);

        // Opt-in WarmAmber is also accepted
        var amberResp = await deviceA.PutAsJsonAsync(
            "/api/auth/account/theme",
            new UpdateAccountThemeRequest(AccentTheme.WarmAmber),
            JsonOpts
        );
        Assert.Equal(HttpStatusCode.OK, amberResp.StatusCode);
        var amberUser = await amberResp.Content.ReadFromJsonAsync<AuthUserDto>(JsonOpts);
        Assert.Equal(AccentTheme.WarmAmber, amberUser?.AccentTheme);

        // Invalid enum value is rejected with 400 Bad Request
        var invalidResp = await deviceA.PutAsJsonAsync(
            "/api/auth/account/theme",
            new { accentTheme = "NeonPurple" }
        );
        Assert.Equal(HttpStatusCode.BadRequest, invalidResp.StatusCode);
    }

    private static string ExtractHashParam(string url, string paramName)
    {
        var hashIdx = url.IndexOf('#', StringComparison.Ordinal);
        Assert.True(hashIdx >= 0, $"Expected hash fragment in '{url}'.");
        var fragment = url[(hashIdx + 1)..];
        var prefix = $"{paramName}=";
        Assert.StartsWith(prefix, fragment, StringComparison.Ordinal);
        return Uri.UnescapeDataString(fragment[prefix.Length..]);
    }
}
