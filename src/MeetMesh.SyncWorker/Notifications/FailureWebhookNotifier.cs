using System.Net.Http.Json;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NodaTime;
using NodaTime.Text;

namespace MeetMesh.SyncWorker.Notifications;

public interface IFailureWebhookNotifier
{
    Task<(bool IsValid, string? Error)> ValidateWebhookUrlAsync(
        string? url,
        CancellationToken ct = default
    );

    Task NotifyPollFailureAsync(
        string webhookUrl,
        SyncedPoll poll,
        PollSyncErrorCode errorCode,
        string errorMessage,
        CancellationToken ct = default
    );

    Task<(bool Success, string Message)> SendTestNotificationAsync(
        string webhookUrl,
        string userEmail,
        CancellationToken ct = default
    );
}

public sealed class FailureWebhookNotifier(
    HttpClient httpClient,
    IOptions<MeetMeshOptions> options,
    IClock clock,
    ILogger<FailureWebhookNotifier> logger
) : IFailureWebhookNotifier
{
    public async Task<(bool IsValid, string? Error)> ValidateWebhookUrlAsync(
        string? url,
        CancellationToken ct = default
    )
    {
        if (string.IsNullOrWhiteSpace(url))
        {
            return (true, null);
        }

        var (isValid, _, error) = await OutboundUrlValidator.ValidateOutboundUrlAsync(
            url,
            allowPrivateAndHttp: options.Value.AllowPrivateFailureWebhooks,
            normalizeWebcal: false,
            ct
        );

        return (isValid, error);
    }

    public async Task NotifyPollFailureAsync(
        string webhookUrl,
        SyncedPoll poll,
        PollSyncErrorCode errorCode,
        string errorMessage,
        CancellationToken ct = default
    )
    {
        var (isValid, reason) = await ValidateWebhookUrlAsync(webhookUrl, ct);
        if (!isValid)
        {
            logger.LogWarning(
                "Skipping failure webhook dispatch for poll {PollId}: {Reason}",
                poll.Id,
                reason
            );
            return;
        }

        var summary =
            $"[MeetMesh] {poll.Provider} poll sync {poll.SyncStatus}: {poll.Title ?? poll.ExternalPollId} ({errorCode}) — {errorMessage}";
        var payload = new
        {
            title = $"MeetMesh Sync Alert ({poll.Provider})",
            content = summary, // Discord compatible
            text = summary, // Slack compatible
            message = summary, // ntfy / generic compatible
            pollId = poll.Id,
            provider = poll.Provider.ToString(),
            pollUrl = poll.PollUrl,
            status = poll.SyncStatus.ToString(),
            errorCode = errorCode.ToString(),
            errorMessage,
            occurredAt = InstantPattern.ExtendedIso.Format(clock.GetCurrentInstant()),
        };

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, webhookUrl)
            {
                Content = JsonContent.Create(payload),
            };

            // Use ResponseHeadersRead so untrusted webhook endpoints cannot cause OOM by streaming huge bodies
            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                ct
            );
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning(
                    "Failure webhook returned HTTP {StatusCode} for poll {PollId}",
                    (int)response.StatusCode,
                    poll.Id
                );
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Failed to dispatch failure webhook notification for poll {PollId}",
                poll.Id
            );
        }
    }

    public async Task<(bool Success, string Message)> SendTestNotificationAsync(
        string webhookUrl,
        string userEmail,
        CancellationToken ct = default
    )
    {
        var (isValid, error) = await ValidateWebhookUrlAsync(webhookUrl, ct);
        if (!isValid)
        {
            return (false, error ?? "Invalid webhook URL.");
        }

        var summary =
            $"[MeetMesh] Test alert for {userEmail}. Your failure notification webhook is configured correctly.";
        var payload = new
        {
            title = "MeetMesh Test Alert",
            content = summary,
            text = summary,
            message = summary,
            occurredAt = InstantPattern.ExtendedIso.Format(clock.GetCurrentInstant()),
        };

        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, webhookUrl)
            {
                Content = JsonContent.Create(payload),
            };

            using var response = await httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                ct
            );
            if (response.IsSuccessStatusCode)
            {
                return (true, $"Webhook accepted test alert (HTTP {(int)response.StatusCode}).");
            }

            if ((int)response.StatusCode is >= 300 and < 400)
            {
                return (
                    false,
                    $"Webhook endpoint returned a redirect (HTTP {(int)response.StatusCode}). Redirects are not followed for security."
                );
            }

            return (false, $"Webhook endpoint responded with HTTP {(int)response.StatusCode}.");
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Test failure webhook delivery failed for user {UserEmail}",
                userEmail
            );
            return (
                false,
                "Could not reach the webhook endpoint. Verify the URL, TLS certificate, and network availability."
            );
        }
    }
}
