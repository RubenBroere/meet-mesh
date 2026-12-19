namespace MeetMesh.Core.Options;

public sealed class MeetMeshOptions
{
    public const string SectionName = "MeetMesh";

    public string PublicBaseUrl { get; set; } = string.Empty;
    public int MaxConcurrentBrowserJobs { get; set; } = 2;
    public int PeriodicSyncIntervalMinutes { get; set; } = 30;
    public bool AllowPrivateFailureWebhooks { get; set; }
    public bool AllowPrivateCalendarFeeds { get; set; }
    public string? DataProtectionMasterKey { get; set; }
    public string[] TrustedProxies { get; set; } = [];
    public string[] TrustedNetworks { get; set; } = [];

    // Initial admin seeding (applied only when the users table is empty)
    public string? BootstrapAdminEmail { get; set; }
    public string? BootstrapAdminPassword { get; set; }
    public string BootstrapAdminName { get; set; } = "Admin";

    // One-time action token lifetimes
    public int InviteTokenExpiryHours { get; set; } = 72;
    public int PasswordResetTokenExpiryHours { get; set; } = 24;

    // Optional contact email rendered on the public /privacy page (for Google OAuth verification)
    public string? SupportEmail { get; set; }
}

public sealed class GoogleOAuthOptions
{
    public const string SectionName = "Google";

    public string ClientId { get; set; } = string.Empty;
    public string ClientSecret { get; set; } = string.Empty;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(ClientId) && !string.IsNullOrWhiteSpace(ClientSecret);

    public bool IsPartiallyConfigured =>
        string.IsNullOrWhiteSpace(ClientId) != string.IsNullOrWhiteSpace(ClientSecret);
}
