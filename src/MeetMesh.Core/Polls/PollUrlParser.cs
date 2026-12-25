using System.Text.RegularExpressions;
using MeetMesh.Core.Entities;

namespace MeetMesh.Core.Polls;

public sealed record ParsedPollUrl(
    PollProvider Provider,
    string NormalizedUrl,
    string ExternalPollId
);

public static partial class PollUrlParser
{
    public const int MaxPollUrlLength = 2048;
    public const int MaxExternalPollIdLength = 256;

    [GeneratedRegex(@"^/(?:l|event)/([A-Za-z0-9_-]{1,256})$", RegexOptions.IgnoreCase)]
    private static partial Regex LettuceMeetPathRegex();

    [GeneratedRegex(
        @"^/(?:p|afspraak|event|poll)/([A-Za-z0-9_-]{1,256})$",
        RegexOptions.IgnoreCase
    )]
    private static partial Regex DatumprikkerPathRegex();

    [GeneratedRegex(@"^[A-Za-z0-9_-]{1,256}$", RegexOptions.IgnoreCase)]
    private static partial Regex SafePollIdRegex();

    [GeneratedRegex(@"^/e/([A-Za-z0-9_-]{1,256})(?:/responded)?$", RegexOptions.IgnoreCase)]
    private static partial Regex TimefulPathRegex();

    public static bool TryParse(string? rawUrl, out ParsedPollUrl? parsed, out string? error)
    {
        parsed = null;
        error = null;

        if (string.IsNullOrWhiteSpace(rawUrl))
        {
            error = "Poll URL is required.";
            return false;
        }

        var trimmed = rawUrl.Trim();
        if (trimmed.Length > MaxPollUrlLength)
        {
            error = $"Poll URL exceeds the maximum length of {MaxPollUrlLength} characters.";
            return false;
        }

        if (!Uri.TryCreate(trimmed, UriKind.Absolute, out var uri))
        {
            error = "Poll URL must be a valid HTTPS URL.";
            return false;
        }

        if (uri.Scheme != Uri.UriSchemeHttps)
        {
            error = "Poll URL must use HTTPS.";
            return false;
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            error = "Poll URL must not contain embedded credentials.";
            return false;
        }

        if (!uri.IsDefaultPort)
        {
            error = "Poll URL must use the standard HTTPS port.";
            return false;
        }

        var host = uri.DnsSafeHost.ToLowerInvariant();
        var path = uri.AbsolutePath.TrimEnd('/');

        if (host is "lettucemeet.com" or "www.lettucemeet.com")
        {
            var match = LettuceMeetPathRegex().Match(path);
            if (!match.Success)
            {
                error = "Could not extract a LettuceMeet poll ID from the URL (expected /l/<id>).";
                return false;
            }

            var pollId = match.Groups[1].Value;
            var normalizedUrl = $"https://{host}{path}";
            return ValidateLengthsAndReturn(
                PollProvider.LettuceMeet,
                normalizedUrl,
                pollId,
                out parsed,
                out error
            );
        }

        if (
            host
            is "datumprikker.nl"
                or "www.datumprikker.nl"
                or "datumprikker.com"
                or "www.datumprikker.com"
        )
        {
            var match = DatumprikkerPathRegex().Match(path);
            string pollId;
            if (match.Success)
            {
                pollId = match.Groups[1].Value;
            }
            else
            {
                var segments = path.Split('/', StringSplitOptions.RemoveEmptyEntries);
                if (segments.Length == 0 || !SafePollIdRegex().IsMatch(segments[^1]))
                {
                    error = "Could not extract a valid Datumprikker poll identifier from the URL.";
                    return false;
                }

                pollId = segments[^1];
            }

            // Preserve query parameters (some Datumprikker invite links use query tokens), strip fragments
            var normalizedUrl = $"https://{host}{path}{uri.Query}";
            return ValidateLengthsAndReturn(
                PollProvider.Datumprikker,
                normalizedUrl,
                pollId,
                out parsed,
                out error
            );
        }

        if (host is "timeful.app" or "www.timeful.app" or "schej.it" or "www.schej.it")
        {
            var match = TimefulPathRegex().Match(path);
            if (!match.Success)
            {
                if (path.StartsWith("/g/", StringComparison.OrdinalIgnoreCase))
                {
                    error =
                        "Timeful availability groups (/g/) are not supported. Paste an event poll URL (/e/<id>).";
                }
                else if (path.StartsWith("/s/", StringComparison.OrdinalIgnoreCase))
                {
                    error =
                        "Timeful sign-up forms (/s/) are not supported. Paste an event poll URL (/e/<id>).";
                }
                else
                {
                    error = "Could not extract a Timeful poll ID from the URL (expected /e/<id>).";
                }

                return false;
            }

            var pollId = match.Groups[1].Value;
            var normalizedUrl = $"https://{host}/e/{pollId}";
            return ValidateLengthsAndReturn(
                PollProvider.Timeful,
                normalizedUrl,
                pollId,
                out parsed,
                out error
            );
        }

        error =
            "Unsupported poll provider. Paste a LettuceMeet (lettucemeet.com), Datumprikker (datumprikker.nl), or Timeful (timeful.app) URL.";
        return false;
    }

    private static bool ValidateLengthsAndReturn(
        PollProvider provider,
        string normalizedUrl,
        string pollId,
        out ParsedPollUrl? parsed,
        out string? error
    )
    {
        if (pollId.Length > MaxExternalPollIdLength)
        {
            parsed = null;
            error =
                $"Poll identifier exceeds maximum length of {MaxExternalPollIdLength} characters.";
            return false;
        }

        if (normalizedUrl.Length > MaxPollUrlLength)
        {
            parsed = null;
            error = $"Poll URL exceeds maximum length of {MaxPollUrlLength} characters.";
            return false;
        }

        parsed = new ParsedPollUrl(provider, normalizedUrl, pollId);
        error = null;
        return true;
    }
}
