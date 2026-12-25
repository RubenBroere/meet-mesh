using System.Globalization;
using System.Text.RegularExpressions;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Entities;
using Microsoft.Extensions.Logging;
using Microsoft.Playwright;
using NodaTime;

namespace MeetMesh.SyncWorker.Connectors;

public sealed partial class DatumprikkerConnector(
    IPlaywrightBrowserPool browserPool,
    IAvailabilityEngine availabilityEngine,
    NodaTime.IClock clock,
    ILogger<DatumprikkerConnector> logger
) : IPollConnector
{
    private static readonly string[] AntiBotIndicators =
    [
        "iframe[src*='turnstile']",
        "iframe[src*='recaptcha']",
        "iframe[src*='hcaptcha']",
        "#challenge-running",
        ".cf-browser-verification",
        "[data-sitekey]",
    ];

    private static readonly string[] CookieConsentDismissSelectors =
    [
        "button:has-text('Accepteren')",
        "button:has-text('Alles accepteren')",
        "button:has-text('Accept all')",
        "button:has-text('Accept')",
        "button[id*='cookie' i][id*='accept' i]",
    ];

    private static readonly string[] ClosedPollIndicators =
    [
        "text=/definitieve datum|afspraak is gepland|poll is closed|final date|evenement is afgelopen/i",
    ];

    private static readonly string[] CandidateOptionSelectors =
    [
        "[data-testid='date-option']",
        "[data-option-date]",
        ".date-option",
        ".dp-option-row",
        "tr[data-date]",
        "[role='group'][aria-label*='20']",
    ];

    private static readonly string[] SubmitErrorSelectors =
    [
        "[role='alert']",
        ".error-message",
        ".invalid-feedback",
        "[aria-invalid='true']",
    ];

    public PollProvider Provider => PollProvider.Datumprikker;

    public async Task<PollSyncResult> SyncAsync(
        PollSyncContext context,
        CancellationToken ct = default
    )
    {
        try
        {
            return await browserPool.ExecuteInIsolatedContextAsync(
                browserContext => ExecuteSyncInContextAsync(browserContext, context, ct),
                ct
            );
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (TimeoutException ex)
        {
            logger.LogWarning(
                ex,
                "Playwright timed out syncing Datumprikker poll {PollId}",
                context.Poll.Id
            );
            return PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                $"Timed out loading Datumprikker page: {ex.Message}",
                transient: true
            );
        }
        catch (PlaywrightException ex)
        {
            logger.LogError(
                ex,
                "Playwright error syncing Datumprikker poll {PollId}",
                context.Poll.Id
            );
            return PollSyncResult.Failure(
                PollSyncErrorCode.SelectorMismatch,
                $"Playwright automation error on Datumprikker: {ex.Message}",
                transient: false
            );
        }
    }

    private async Task<PollSyncResult> ExecuteSyncInContextAsync(
        IBrowserContext browserContext,
        PollSyncContext context,
        CancellationToken ct
    )
    {
        var page = await browserContext.NewPageAsync();
        var response = await page.GotoAsync(
            context.Poll.PollUrl,
            new PageGotoOptions { WaitUntil = WaitUntilState.DOMContentLoaded }
        );

        if (response is null)
        {
            return PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                "Datumprikker returned no HTTP response.",
                transient: true
            );
        }

        var httpError = ClassifyInitialHttpStatus(response.Status);
        if (httpError is not null)
        {
            return httpError;
        }

        // Wait briefly for SPA hydration to render either options, anti-bot gate, or closed state
        await WaitForInitialContentAsync(page);
        await TryDismissCookieBannerAsync(page);

        // Detect CAPTCHA / anti-bot / login gate — never attempt to bypass
        foreach (var indicator in AntiBotIndicators)
        {
            if (await page.Locator(indicator).CountAsync() > 0)
            {
                return PollSyncResult.ActionRequired(
                    PollSyncErrorCode.AntiBotChallenge,
                    "Datumprikker presented a CAPTCHA or bot-verification gate. Please update this poll manually or retry later."
                );
            }
        }

        var pageTitle = await page.TitleAsync();

        // Check if poll is already finalized/closed
        foreach (var closedSelector in ClosedPollIndicators)
        {
            if (await page.Locator(closedSelector).CountAsync() > 0)
            {
                return PollSyncResult.Archived(
                    pageTitle,
                    reason: "Datumprikker poll has been finalized or closed."
                );
            }
        }

        // Locate candidate date/time nodes
        ILocator? optionNodes = null;
        var count = 0;
        foreach (var selector in CandidateOptionSelectors)
        {
            var locator = page.Locator(selector);
            count = await locator.CountAsync();
            if (count > 0)
            {
                optionNodes = locator;
                break;
            }
        }

        if (optionNodes is null || count == 0)
        {
            return PollSyncResult.Failure(
                PollSyncErrorCode.SelectorMismatch,
                "Could not locate candidate date/time options on Datumprikker. Datumprikker may have updated its DOM layout or requires participant sign-in."
            );
        }

        var hostZone = DateTimeZoneProviders.Tzdb.GetZoneOrNull(context.Settings.TimeZoneId)
            ?? DateTimeZoneProviders.Tzdb.GetZoneOrNull("Europe/Amsterdam")
            ?? DateTimeZone.Utc;

        var parsedNodes = new List<(int Index, Interval Slot, LocalDate? WholeDayDate)>();
        for (var i = 0; i < count; i++)
        {
            ct.ThrowIfCancellationRequested();
            var node = optionNodes.Nth(i);
            var rawDateAttr = await node.GetAttributeAsync("data-option-date")
                ?? await node.GetAttributeAsync("data-date");
            var text = (await node.InnerTextAsync()).Trim();

            if (
                TryParseCandidateOption(
                    rawDateAttr,
                    text,
                    hostZone,
                    context.Settings,
                    context.RespectWorkingHours,
                    out var interval,
                    out var wholeDayDate
                )
            )
            {
                parsedNodes.Add((i, interval, wholeDayDate));
            }
        }

        if (parsedNodes.Count == 0)
        {
            return PollSyncResult.Failure(
                PollSyncErrorCode.SelectorMismatch,
                $"Found {count} Datumprikker option node(s), but could not parse date/time values from their DOM attributes or text."
            );
        }

        var latestEnd = parsedNodes.Max(n => n.Slot.End);
        if (latestEnd <= clock.GetCurrentInstant())
        {
            return PollSyncResult.Archived(
                pageTitle,
                latestEnd,
                "All Datumprikker candidate dates are in the past."
            );
        }

        var window = new Interval(
            parsedNodes.Min(n => n.Slot.Start) - Duration.FromHours(1),
            latestEnd + Duration.FromHours(1)
        );

        var busyIntervals = await context.FetchBusyIntervalsAsync(window, ct);

        var timedIndices = new List<int>();
        var timedSlots = new List<Interval>();
        var statuses = new SlotEvaluationStatus[parsedNodes.Count];

        for (var i = 0; i < parsedNodes.Count; i++)
        {
            if (parsedNodes[i].WholeDayDate.HasValue)
            {
                statuses[i] = availabilityEngine.EvaluateWholeDay(
                    parsedNodes[i].WholeDayDate!.Value,
                    busyIntervals,
                    context.Settings,
                    context.RespectWorkingHours
                );
            }
            else
            {
                timedIndices.Add(i);
                timedSlots.Add(parsedNodes[i].Slot);
            }
        }

        if (timedSlots.Count > 0)
        {
            var timedEvaluations = availabilityEngine.EvaluateCandidateSlots(
                timedSlots,
                busyIntervals,
                context.Settings,
                context.RespectWorkingHours
            );

            for (var t = 0; t < timedIndices.Count; t++)
            {
                statuses[timedIndices[t]] = timedEvaluations[t].Status;
            }
        }

        var availableCount = 0;
        var maybeCount = 0;
        var rawEvaluatedSlots = new List<SyncedPollSlot>(parsedNodes.Count);

        for (var i = 0; i < parsedNodes.Count; i++)
        {
            var node = optionNodes.Nth(parsedNodes[i].Index);
            var eval = statuses[i];

            var targetChoice = eval switch
            {
                SlotEvaluationStatus.Available => DatumprikkerChoice.Yes,
                SlotEvaluationStatus.WorkingHoursMaybe => DatumprikkerChoice.Maybe,
                SlotEvaluationStatus.BufferConflict when context.MarkBufferOverlapAsMaybe =>
                    DatumprikkerChoice.Maybe,
                _ => DatumprikkerChoice.No,
            };

            if (targetChoice == DatumprikkerChoice.Yes)
                availableCount++;
            else if (targetChoice == DatumprikkerChoice.Maybe)
                maybeCount++;

            var vote = targetChoice switch
            {
                DatumprikkerChoice.Yes => PollSlotVote.Available,
                DatumprikkerChoice.Maybe => PollSlotVote.Maybe,
                _ => PollSlotVote.Unavailable,
            };

            rawEvaluatedSlots.Add(
                new SyncedPollSlot(
                    parsedNodes[i].Slot.Start,
                    parsedNodes[i].Slot.End,
                    IsAllDay: parsedNodes[i].WholeDayDate.HasValue,
                    eval,
                    vote
                )
            );

            var clicked = await SelectOptionChoiceAsync(node, targetChoice);
            if (!clicked)
            {
                return PollSyncResult.Failure(
                    PollSyncErrorCode.SelectorMismatch,
                    $"Failed to select '{targetChoice}' control for Datumprikker option #{i + 1}. DOM selectors may have changed."
                );
            }
        }

        // Fill participant name if an input is present and empty
        var nameInput = page.Locator(
            "input[name*='name' i], input[placeholder*='naam' i], input[placeholder*='name' i]"
        ).First;
        if (await nameInput.CountAsync() > 0 && await nameInput.IsVisibleAsync())
        {
            var currentVal = await nameInput.InputValueAsync();
            if (string.IsNullOrWhiteSpace(currentVal))
            {
                await nameInput.FillAsync(context.ParticipantName);
            }
        }

        // Fill participant email if an input is present and empty
        if (!string.IsNullOrWhiteSpace(context.ParticipantEmail))
        {
            var emailInput = page.Locator(
                "input[type='email'], input[name*='email' i], input[placeholder*='e-mail' i], input[placeholder*='email' i]"
            ).First;
            if (await emailInput.CountAsync() > 0 && await emailInput.IsVisibleAsync())
            {
                var currentEmail = await emailInput.InputValueAsync();
                if (string.IsNullOrWhiteSpace(currentEmail))
                {
                    await emailInput.FillAsync(context.ParticipantEmail);
                }
            }
        }

        var submitButton = page.Locator(
            "button[type='submit'], button:has-text('Opslaan'), button:has-text('Versturen'), button:has-text('Save'), button:has-text('Submit')"
        ).First;
        if (await submitButton.CountAsync() == 0)
        {
            return PollSyncResult.Failure(
                PollSyncErrorCode.SelectorMismatch,
                "Could not find the Datumprikker submit/save button after selecting availability."
            );
        }

        // Verify submission outcome via intercepted mutating HTTP response + DOM validation checks
        IResponse? submitResponse = null;
        try
        {
            submitResponse = await page.RunAndWaitForResponseAsync(
                () => submitButton.ClickAsync(),
                resp => resp.Request.Method is "POST" or "PUT" or "PATCH",
                new PageRunAndWaitForResponseOptions { Timeout = 10_000 }
            );
        }
        catch (TimeoutException)
        {
            // Some Datumprikker flows navigate via GET or update client-side; fall through to DOM verification
        }

        if (submitResponse is not null && submitResponse.Status >= 400)
        {
            if (submitResponse.Status == 429)
            {
                return PollSyncResult.Failure(
                    PollSyncErrorCode.RateLimited,
                    "Datumprikker rate-limited the submission (HTTP 429).",
                    transient: true
                );
            }

            if (submitResponse.Status is 401 or 403)
            {
                return PollSyncResult.ActionRequired(
                    PollSyncErrorCode.AuthRequired,
                    $"Datumprikker rejected the submission (HTTP {submitResponse.Status})."
                );
            }

            return PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                $"Datumprikker submission failed with HTTP {submitResponse.Status}.",
                transient: submitResponse.Status >= 500
            );
        }

        // Check for visible client-side validation or submission errors
        foreach (var errSelector in SubmitErrorSelectors)
        {
            var errLocator = page.Locator(errSelector).First;
            if (await errLocator.CountAsync() > 0 && await errLocator.IsVisibleAsync())
            {
                var errText = (await errLocator.InnerTextAsync()).Trim();
                if (!string.IsNullOrWhiteSpace(errText))
                {
                    return PollSyncResult.Failure(
                        PollSyncErrorCode.UnexpectedError,
                        $"Datumprikker displayed a validation/submission error: {errText}"
                    );
                }
            }
        }

        var mergedSlots = PollSlotSnapshotBuilder.BuildMergedSlots(rawEvaluatedSlots);

        return PollSyncResult.Success(
            evaluated: parsedNodes.Count,
            available: availableCount,
            maybe: maybeCount,
            title: pageTitle,
            latestEnd: latestEnd,
            evaluatedSlots: mergedSlots
        );
    }

    internal static PollSyncResult? ClassifyInitialHttpStatus(int statusCode)
    {
        return statusCode switch
        {
            404 => PollSyncResult.Failure(
                PollSyncErrorCode.PollNotFound,
                "Datumprikker poll returned HTTP 404 (not found)."
            ),
            429 => PollSyncResult.Failure(
                PollSyncErrorCode.RateLimited,
                "Datumprikker rate-limited the request (HTTP 429).",
                transient: true
            ),
            401 or 403 => PollSyncResult.ActionRequired(
                PollSyncErrorCode.AntiBotChallenge,
                $"Datumprikker blocked automated access or requires authentication (HTTP {statusCode})."
            ),
            >= 500 => PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                $"Datumprikker returned a server error (HTTP {statusCode}).",
                transient: true
            ),
            >= 400 => PollSyncResult.Failure(
                PollSyncErrorCode.NetworkError,
                $"Datumprikker returned HTTP {statusCode}.",
                transient: false
            ),
            _ => null,
        };
    }

    private static async Task WaitForInitialContentAsync(IPage page)
    {
        var combinedSelector = string.Join(
            ", ",
            CandidateOptionSelectors.Concat(AntiBotIndicators)
        );
        try
        {
            await page.Locator(combinedSelector)
                .First.WaitForAsync(
                    new LocatorWaitForOptions
                    {
                        State = WaitForSelectorState.Attached,
                        Timeout = 8_000,
                    }
                );
        }
        catch (TimeoutException)
        {
            // Proceed to explicit anti-bot / closed-poll / selector checks
        }
    }

    private static async Task TryDismissCookieBannerAsync(IPage page)
    {
        foreach (var selector in CookieConsentDismissSelectors)
        {
            try
            {
                var button = page.Locator(selector).First;
                if (await button.CountAsync() > 0 && await button.IsVisibleAsync())
                {
                    await button.ClickAsync(new LocatorClickOptions { Timeout = 2_000 });
                    return;
                }
            }
            catch
            {
                // Best-effort dismissal only
            }
        }
    }

    private static async Task<bool> SelectOptionChoiceAsync(
        ILocator optionNode,
        DatumprikkerChoice choice
    )
    {
        var selector = choice switch
        {
            DatumprikkerChoice.Yes =>
                "button[data-choice='yes'], input[value='yes'], button[aria-label*='Beschikbaar' i], button[aria-label*='Available' i], button:has-text('Ja'), button:has-text('Yes')",
            DatumprikkerChoice.Maybe =>
                "button[data-choice='maybe'], input[value='maybe'], button[aria-label*='Indien nodig' i], button[aria-label*='Maybe' i], button:has-text('Indien nodig'), button:has-text('Maybe')",
            _ =>
                "button[data-choice='no'], input[value='no'], button[aria-label*='Niet beschikbaar' i], button[aria-label*='Unavailable' i], button:has-text('Nee'), button:has-text('No')",
        };

        var target = optionNode.Locator(selector).First;
        if (await target.CountAsync() == 0)
        {
            return false;
        }

        await target.ClickAsync();
        return true;
    }

    internal bool TryParseCandidateOption(
        string? rawDateAttr,
        string innerText,
        DateTimeZone zone,
        UserSettings settings,
        bool respectWorkingHours,
        out Interval interval,
        out LocalDate? wholeDayDate
    )
    {
        interval = default;
        wholeDayDate = null;
        var source = $"{rawDateAttr} {innerText}".Trim();

        var dateMatch = IsoDateRegex().Match(source);
        if (
            !dateMatch.Success
            || !DateOnly.TryParseExact(
                dateMatch.Value,
                "yyyy-MM-dd",
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var dateOnly
            )
        )
        {
            return false;
        }

        var localDate = new LocalDate(dateOnly.Year, dateOnly.Month, dateOnly.Day);
        var timeRangeMatch = TimeRangeRegex().Match(source);

        if (timeRangeMatch.Success)
        {
            var startTime = new LocalTime(
                int.Parse(timeRangeMatch.Groups[1].Value, CultureInfo.InvariantCulture),
                int.Parse(timeRangeMatch.Groups[2].Value, CultureInfo.InvariantCulture)
            );
            var endTime = new LocalTime(
                int.Parse(timeRangeMatch.Groups[3].Value, CultureInfo.InvariantCulture),
                int.Parse(timeRangeMatch.Groups[4].Value, CultureInfo.InvariantCulture)
            );
            var startInstant = zone.AtLeniently(localDate + startTime).ToInstant();
            var endDate = endTime < startTime ? localDate.PlusDays(1) : localDate;
            var endInstant =
                endTime == startTime
                    ? startInstant + Duration.FromHours(1)
                    : zone.AtLeniently(endDate + endTime).ToInstant();
            interval = new Interval(startInstant, endInstant);
            return true;
        }

        wholeDayDate = localDate;
        if (respectWorkingHours)
        {
            var dayWindows = availabilityEngine.GetWorkingIntervalsForLocalDate(
                localDate,
                zone,
                settings.WeeklyWindows
            );
            if (dayWindows.Count > 0)
            {
                interval = new Interval(dayWindows.Min(w => w.Start), dayWindows.Max(w => w.End));
                return true;
            }
        }

        var dayStart = zone.AtStartOfDay(localDate).ToInstant();
        var dayEnd = zone.AtStartOfDay(localDate.PlusDays(1)).ToInstant();
        interval = new Interval(dayStart, dayEnd);
        return true;
    }

    [GeneratedRegex(@"\b(\d{4}-\d{2}-\d{2})\b")]
    private static partial Regex IsoDateRegex();

    [GeneratedRegex(@"\b([01]?\d|2[0-3]):([0-5]\d)\s*[-–]\s*([01]?\d|2[0-3]):([0-5]\d)\b")]
    private static partial Regex TimeRangeRegex();

    private enum DatumprikkerChoice
    {
        Yes,
        Maybe,
        No,
    }
}
