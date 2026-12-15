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
}

public sealed class KeycloakOptions
{
    public const string SectionName = "Keycloak";

    public string Authority { get; set; } = string.Empty;
    public string? MetadataAddress { get; set; }
    public string ClientId { get; set; } = "meet-mesh-api";
    public string ClientSecret { get; set; } = string.Empty;
    public string AdminRole { get; set; } = "meet-mesh-admin";
    public bool RequireHttpsMetadata { get; set; } = true;
    public bool AllowVerifiedEmailRelink { get; set; }
}

public sealed class GoogleOAuthOptions
{
    public const string SectionName = "Google";

    public string ClientId { get; set; } = string.Empty;
    public string ClientSecret { get; set; } = string.Empty;
}
