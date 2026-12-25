using System.Net;
using System.Text;
using MeetMesh.Core.Availability;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using MeetMesh.SyncWorker.Connectors;
using MeetMesh.SyncWorker.Notifications;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NodaTime;
using Xunit;

namespace MeetMesh.SyncWorker.Tests;

public sealed class ConnectorAndNotifierTests
{
    [Fact]
    public async Task FailureWebhookNotifier_SendTestNotification_RejectsRedirectsAndSanitizesNetworkErrors()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var opts = Options.Create(new MeetMeshOptions { AllowPrivateFailureWebhooks = true });

        using var redirectHttp = new HttpClient(
            new StubHttpMessageHandler(_ =>
            {
                var resp = new HttpResponseMessage(HttpStatusCode.Found);
                resp.Headers.Location = new Uri("http://169.254.169.254/latest/meta-data");
                return Task.FromResult(resp);
            })
        );
        var redirectNotifier = new FailureWebhookNotifier(
            redirectHttp,
            opts,
            fixedClock,
            NullLogger<FailureWebhookNotifier>.Instance
        );

        var (redirectOk, redirectMsg) = await redirectNotifier.SendTestNotificationAsync(
            "http://example.test/hook",
            "alice@meet-mesh.local"
        );
        Assert.False(redirectOk);
        Assert.Contains("redirect", redirectMsg, StringComparison.OrdinalIgnoreCase);

        using var errorHttp = new HttpClient(
            new StubHttpMessageHandler(_ =>
                throw new HttpRequestException(
                    "Sensitive internal DNS host db-secret.internal:5432 failed"
                )
            )
        );
        var errorNotifier = new FailureWebhookNotifier(
            errorHttp,
            opts,
            fixedClock,
            NullLogger<FailureWebhookNotifier>.Instance
        );

        var (errOk, errMsg) = await errorNotifier.SendTestNotificationAsync(
            "http://example.test/hook",
            "alice@meet-mesh.local"
        );
        Assert.False(errOk);
        Assert.DoesNotContain("db-secret.internal", errMsg, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(5, "*/5 * * * *")]
    [InlineData(30, "*/30 * * * *")]
    [InlineData(59, "*/59 * * * *")]
    [InlineData(60, "0 */1 * * *")]
    [InlineData(120, "0 */2 * * *")]
    [InlineData(90, "0 */1 * * *")]
    [InlineData(360, "0 */6 * * *")]
    public void BuildPeriodicSyncCron_ProducesValidCronForSubHourAndMultiHourIntervals(
        int minutes,
        string expected
    )
    {
        Assert.Equal(expected, ServiceCollectionExtensions.BuildPeriodicSyncCron(minutes));
    }

    [Theory]
    [InlineData(200, null, null, false)]
    [InlineData(401, PollSyncStatus.ActionRequired, PollSyncErrorCode.AntiBotChallenge, false)]
    [InlineData(403, PollSyncStatus.ActionRequired, PollSyncErrorCode.AntiBotChallenge, false)]
    [InlineData(404, PollSyncStatus.Failed, PollSyncErrorCode.PollNotFound, false)]
    [InlineData(429, PollSyncStatus.Failed, PollSyncErrorCode.RateLimited, true)]
    [InlineData(500, PollSyncStatus.Failed, PollSyncErrorCode.NetworkError, true)]
    [InlineData(503, PollSyncStatus.Failed, PollSyncErrorCode.NetworkError, true)]
    public void DatumprikkerConnector_ClassifyInitialHttpStatus_MapsStatusCodes(
        int statusCode,
        PollSyncStatus? expectedStatus,
        PollSyncErrorCode? expectedErrorCode,
        bool expectedTransient
    )
    {
        var result = DatumprikkerConnector.ClassifyInitialHttpStatus(statusCode);
        if (expectedStatus is null)
        {
            Assert.Null(result);
            return;
        }

        Assert.NotNull(result);
        Assert.Equal(expectedStatus, result.Status);
        Assert.Equal(expectedErrorCode, result.ErrorCode);
        Assert.Equal(expectedTransient, result.IsTransientFailure);
    }

    [Theory]
    [InlineData("https://datumprikker.nl/p/abc", true)]
    [InlineData("https://cdn.datumprikker.com/app.js", true)]
    [InlineData("data:image/png;base64,AAAA", true)]
    [InlineData("blob:https://datumprikker.nl/1234", true)]
    [InlineData("about:blank", true)]
    [InlineData("http://datumprikker.nl/p/abc", false)]
    [InlineData("https://localhost/secret", false)]
    [InlineData("https://127.0.0.1/secret", false)]
    [InlineData("https://169.254.169.254/latest/meta-data/", false)]
    [InlineData("https://10.0.0.1/admin", false)]
    [InlineData("https://metadata.google.internal/computeMetadata/v1/", false)]
    [InlineData("https://internal.local/admin", false)]
    [InlineData("https://user:pass@datumprikker.nl/p/abc", false)]
    public void PlaywrightBrowserPool_IsAllowedBrowserRequestUrl_EnforcesHttpsAndBlocksInternalHosts(
        string url,
        bool expectedAllowed
    )
    {
        Assert.Equal(expectedAllowed, PlaywrightBrowserPool.IsAllowedBrowserRequestUrl(url));
    }

    [Fact]
    public void PlaywrightBrowserPool_HasChromiumInstallationInDirectory_DetectsChromiumSubfolders()
    {
        var tempRoot = Path.Combine(Path.GetTempPath(), $"meet-mesh-pw-test-{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempRoot);
        try
        {
            Assert.False(PlaywrightBrowserPool.HasChromiumInstallationInDirectory(null));
            Assert.False(
                PlaywrightBrowserPool.HasChromiumInstallationInDirectory(
                    Path.Combine(tempRoot, "missing")
                )
            );
            Assert.False(PlaywrightBrowserPool.HasChromiumInstallationInDirectory(tempRoot));

            Directory.CreateDirectory(Path.Combine(tempRoot, "chromium-1234"));
            Assert.True(PlaywrightBrowserPool.HasChromiumInstallationInDirectory(tempRoot));
        }
        finally
        {
            Directory.Delete(tempRoot, recursive: true);
        }
    }

    [Fact]
    public async Task LettuceMeetConnector_QueriesGraphQlEvaluatesBusyAndSubmitsAvailability()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-123",
                          "title": "Architecture Review",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "11:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-999" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-123",
            ExternalPollId = "lm-123",
            ParticipantName = "Alice",
            ParticipantEmail = "alice@meet-mesh.local",
            RespectWorkingHours = true,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        // Busy 09:30–10:00 UTC -> out of 4 x 30m slots (09:00, 09:30, 10:00, 10:30), 3 should be available
        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 14, 9, 30),
                Instant.FromUtc(2026, 12, 14, 10, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("Architecture Review", result.PollTitle);
        Assert.Equal("resp-999", result.ExternalResponseId);
        Assert.Equal(4, result.SlotsEvaluated);
        Assert.Equal(3, result.SlotsMarkedAvailable);
        Assert.NotNull(result.EvaluatedSlots);
        Assert.Equal(3, result.EvaluatedSlots!.Count);
        Assert.Equal(PollSlotVote.Available, result.EvaluatedSlots[0].SubmittedVote);
        Assert.Equal(SlotEvaluationStatus.BusyConflict, result.EvaluatedSlots[1].EvaluationStatus);
        Assert.Equal(PollSlotVote.Available, result.EvaluatedSlots[2].SubmittedVote);
        Assert.Equal(Instant.FromUtc(2026, 12, 14, 11, 0), result.EvaluatedSlots[2].End);
        Assert.Equal(2, calls.Count);
        Assert.Contains("CreatePollResponse", calls[1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task LettuceMeetConnector_MidnightEndTime_PreservesFinalHalfHourSlot()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-midnight",
                          "title": "Late Night Call",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "23:00:00",
                          "pollEndTime": "00:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-mid" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-midnight",
            ExternalPollId = "lm-midnight",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        // 23:00-23:30 and 23:30-00:00 (2 slots)
        Assert.Equal(2, result.SlotsEvaluated);
        Assert.Equal(2, result.SlotsMarkedAvailable);
    }

    [Fact]
    public async Task LettuceMeetConnector_DeletedExternalResponseId_FallsBackToCreate()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-recreate",
                          "title": "Sync",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            if (body.Contains("UpdatePollResponse", StringComparison.Ordinal))
            {
                return JsonResponse("""{"errors":[{"message":"Poll response not found"}]}""");
            }

            return JsonResponse(
                """{"data":{"createPollResponse":{"pollResponse":{"id":"resp-new"}}}}"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-recreate",
            ExternalPollId = "lm-recreate",
            ExternalResponseId = "deleted-resp-id",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("resp-new", result.ExternalResponseId);
        Assert.Equal(3, calls.Count);
        Assert.Contains("UpdatePollResponse", calls[1], StringComparison.Ordinal);
        Assert.Contains("CreatePollResponse", calls[2], StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Cannot set property 'availabilities' of null")]
    [InlineData("Cannot set properties of null (setting 'availabilities')")]
    [InlineData("Cannot read properties of null (reading 'user')")]
    public async Task LettuceMeetConnector_DeletedExternalResponseId_NullDereferenceError_FallsBackToCreate(
        string graphQlErrorMessage
    )
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-tuco",
                          "title": "TuCo vergadering",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": [
                            {
                              "id": "deleted-resp-id",
                              "user": {
                                "__typename": "AnonymousUser",
                                "name": "Alice",
                                "email": null
                              }
                            }
                          ]
                        }
                      }
                    }
                    """
                );
            }

            if (body.Contains("UpdatePollResponse", StringComparison.Ordinal))
            {
                return JsonResponse($$"""{"errors":[{"message":"{{graphQlErrorMessage}}"}]}""");
            }

            return JsonResponse(
                """{"data":{"createPollResponse":{"pollResponse":{"id":"resp-recreated"}}}}"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-tuco",
            ExternalPollId = "lm-tuco",
            ExternalResponseId = "deleted-resp-id",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("resp-recreated", result.ExternalResponseId);
        Assert.Equal(3, calls.Count);
        Assert.Contains("UpdatePollResponse", calls[1], StringComparison.Ordinal);
        Assert.Contains("CreatePollResponse", calls[2], StringComparison.Ordinal);
    }

    [Fact]
    public async Task LettuceMeetConnector_DeletedExternalResponseId_ReusesReplacementMatchingResponseInsteadOfDuplicating()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-replaced",
                          "title": "TuCo vergadering",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": [
                            {
                              "id": "manual-resp-id",
                              "user": {
                                "__typename": "AnonymousUser",
                                "name": "Alice",
                                "email": "alice@meet-mesh.local"
                              }
                            }
                          ]
                        }
                      }
                    }
                    """
                );
            }

            if (body.Contains("\"deleted-resp-id\"", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """{"errors":[{"message":"Cannot set property 'availabilities' of null"}]}"""
                );
            }

            return JsonResponse(
                """{"data":{"updatePollResponse":{"pollResponse":{"id":"manual-resp-id"}}}}"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-replaced",
            ExternalPollId = "lm-replaced",
            ExternalResponseId = "deleted-resp-id",
            ParticipantName = "Alice",
            ParticipantEmail = "alice@meet-mesh.local",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("manual-resp-id", result.ExternalResponseId);
        Assert.Equal(3, calls.Count);
        Assert.Contains("\"deleted-resp-id\"", calls[1], StringComparison.Ordinal);
        Assert.Contains("\"manual-resp-id\"", calls[2], StringComparison.Ordinal);
        Assert.DoesNotContain("CreatePollResponse", calls[2], StringComparison.Ordinal);
    }

    [Fact]
    public async Task LettuceMeetConnector_ExistingResponseWithUnrelatedUpdateError_DoesNotCreateDuplicate()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-err",
                          "title": "TuCo vergadering",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": [
                            {
                              "id": "existing-resp-id",
                              "user": {
                                "__typename": "AnonymousUser",
                                "name": "Alice",
                                "email": null
                              }
                            }
                          ]
                        }
                      }
                    }
                    """
                );
            }

            return JsonResponse(
                """{"errors":[{"message":"Database timeout while saving response"}]}"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-err",
            ExternalPollId = "lm-err",
            ExternalResponseId = "existing-resp-id",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Equal(PollSyncErrorCode.UnexpectedError, result.ErrorCode);
        Assert.Equal(2, calls.Count);
    }

    [Fact]
    public async Task LettuceMeetConnector_DeletedExternalResponseId_AuthErrorDoesNotFallbackToCreate()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-auth",
                          "title": "Private Sync",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "09:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            return JsonResponse("""{"errors":[{"message":"Unauthorized"}]}""");
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-auth",
            ExternalPollId = "lm-auth",
            ExternalResponseId = "deleted-resp-id",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.ActionRequired, result.Status);
        Assert.Equal(PollSyncErrorCode.AuthRequired, result.ErrorCode);
        Assert.Equal(2, calls.Count);
    }

    [Fact]
    public async Task LettuceMeetConnector_NonObjectGraphQlErrorItem_DoesNotCrash()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(JsonResponse("""{"errors":["unexpected string error"]}"""))
        );

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-str-err",
            ExternalPollId = "lm-str-err",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Contains("unexpected string error", result.ErrorMessage, StringComparison.Ordinal);
    }

    [Fact]
    public async Task LettuceMeetConnector_ScheduledEvent_ReturnsArchived()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(
                JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-closed",
                          "title": "Done Meeting",
                          "isScheduled": true,
                          "pollDates": ["2026-12-14"]
                        }
                      }
                    }
                    """
                )
            )
        );

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-closed",
            ExternalPollId = "lm-closed",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Archived, result.Status);
    }

    [Fact]
    public async Task LettuceMeetConnector_HandlesNumericTypeAndIds_AndIsoDateTimePollTimes()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            calls.Add(body);

            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-num",
                          "title": "Team Sync",
                          "type": 0,
                          "pollStartTime": "1970-01-01T10:00:00.000Z",
                          "pollEndTime": "1970-01-01T11:30:00.000Z",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": null,
                          "pollResponses": [
                            {
                              "id": 4242,
                              "user": {
                                "__typename": "AnonymousUser",
                                "name": "Alice",
                                "email": "alice@meet-mesh.local"
                              }
                            }
                          ]
                        }
                      }
                    }
                    """
                );
            }

            return JsonResponse(
                """{ "data": { "updatePollResponse": { "pollResponse": { "id": 4242 } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-num",
            ExternalPollId = "lm-num",
            ParticipantName = "Alice",
            ParticipantEmail = "alice@meet-mesh.local",
            RespectWorkingHours = true,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("Team Sync", result.PollTitle);
        Assert.Equal("4242", result.ExternalResponseId);
        Assert.Equal(3, result.SlotsEvaluated);
        Assert.Equal(3, result.SlotsMarkedAvailable);
        Assert.Contains("UpdatePollResponse", calls[1], StringComparison.Ordinal);
        Assert.DoesNotContain("\"eventId\"", calls[1], StringComparison.Ordinal);
    }

    [Fact]
    public async Task LettuceMeetConnector_Http400GraphQlSchemaError_ReturnsSchemaChanged()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(
                JsonResponse(
                    """{"errors":[{"message":"Cannot query field \"id\" on type \"CreatePollResponsePayload\"."}]}""",
                    HttpStatusCode.BadRequest
                )
            )
        );

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-400",
            ExternalPollId = "lm-400",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Equal(PollSyncErrorCode.SchemaChanged, result.ErrorCode);
        Assert.False(result.IsTransientFailure);
    }

    [Fact]
    public async Task LettuceMeetConnector_UnexpectedJsonShape_ReturnsSchemaChangedNonTransient()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(
                JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-bad",
                          "title": { "nested": "unexpected" }
                        }
                      }
                    }
                    """
                )
            )
        );

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-bad",
            ExternalPollId = "lm-bad",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Equal(PollSyncErrorCode.SchemaChanged, result.ErrorCode);
        Assert.False(result.IsTransientFailure);
    }

    [Fact]
    public async Task LettuceMeetConnector_NonUtcEventTimeZone_SubmitsEventWallClockWithZSuffix_WhileKeepingTrueUtcEvaluatedSlots()
    {
        // Reproduces the reported CET (Europe/Amsterdam, UTC+1) bug where submitting true UTC instants
        // shifted 15:00 CET -> 14:00Z (outside 15:00-23:00 poll bounds), triggering LettuceMeet's null-index loop bug.
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-cet",
                          "title": "RvT x RvB Teambuilding",
                          "type": 0,
                          "pollStartTime": "15:00:00Z",
                          "pollEndTime": "23:00:00Z",
                          "timeZone": "Europe/Amsterdam",
                          "pollDates": ["2027-01-03", "2026-12-28", "2026-12-29", "2026-12-29"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-cet" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-cet",
            ExternalPollId = "lm-cet",
            ParticipantName = "Marcel van Laar",
            RespectWorkingHours = false,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "Europe/Amsterdam",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        // True UTC busy intervals:
        // - Dec 28: busy entire 15:00-23:00 CET (14:00-22:00 UTC)
        // - Dec 29: busy 15:00-20:00 CET (14:00-19:00 UTC) -> free 20:00-23:00 CET
        // - Jan 3: completely free 15:00-23:00 CET (starts right at pollStartTime 15:00!)
        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 28, 14, 0),
                Instant.FromUtc(2026, 12, 28, 22, 0)
            ),
            new Interval(
                Instant.FromUtc(2026, 12, 29, 14, 0),
                Instant.FromUtc(2026, 12, 29, 19, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        // 3 deduplicated dates x 16 half-hour slots = 48 evaluated; 6 (Dec 29 20-23) + 16 (Jan 3 15-23) = 22 available
        Assert.Equal(48, result.SlotsEvaluated);
        Assert.Equal(22, result.SlotsMarkedAvailable);
        Assert.NotNull(mutationBody);

        var blocks = ExtractLettuceMeetAvailabilities(mutationBody!);
        Assert.Equal(
            [
                ("2026-12-29T20:00:00Z", "2026-12-29T23:00:00Z"),
                ("2027-01-03T15:00:00Z", "2027-01-03T23:00:00Z"),
            ],
            blocks
        );

        // MeetMesh's own EvaluatedSlots snapshot must remain in true UTC Instants
        Assert.NotNull(result.EvaluatedSlots);
        var jan3Available = Assert.Single(result.EvaluatedSlots!, s =>
            s.SubmittedVote == PollSlotVote.Available
            && s.Start >= Instant.FromUtc(2027, 1, 3, 0, 0)
        );
        Assert.Equal(Instant.FromUtc(2027, 1, 3, 14, 0), jan3Available.Start);
        Assert.Equal(Instant.FromUtc(2027, 1, 3, 22, 0), jan3Available.End);
    }

    [Fact]
    public async Task LettuceMeetConnector_CrossTimeZoneUserAndEvent_SubmitsInEventWallClockTimeZone()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-ny",
                          "title": "Transatlantic Sync",
                          "type": 0,
                          "pollStartTime": "09:00:00Z",
                          "pollEndTime": "17:00:00Z",
                          "timeZone": "America/New_York",
                          "pollDates": ["2026-12-28"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-ny" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-ny",
            ExternalPollId = "lm-ny",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "Europe/Amsterdam",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        // User is busy 15:00-16:00 CET = 14:00-15:00 UTC = 09:00-10:00 EST -> available 10:00-17:00 EST
        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 28, 14, 0),
                Instant.FromUtc(2026, 12, 28, 15, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(16, result.SlotsEvaluated);
        Assert.Equal(14, result.SlotsMarkedAvailable);
        Assert.Equal(
            [("2026-12-28T10:00:00Z", "2026-12-28T17:00:00Z")],
            ExtractLettuceMeetAvailabilities(mutationBody!)
        );
    }

    [Fact]
    public async Task LettuceMeetConnector_TwentyFourHourPoll_DoesNotMergeAcrossPollDays()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-24h",
                          "title": "On-Call Coverage",
                          "type": 0,
                          "pollStartTime": "00:00:00Z",
                          "pollEndTime": "00:00:00Z",
                          "timeZone": "Europe/Amsterdam",
                          "pollDates": ["2026-12-28", "2026-12-29"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-24h" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-24h",
            ExternalPollId = "lm-24h",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "Europe/Amsterdam",
                    BufferBeforeMinutes = 0,
                    BufferAfterMinutes = 0,
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(96, result.SlotsEvaluated);
        Assert.Equal(96, result.SlotsMarkedAvailable);
        Assert.Equal(
            [
                ("2026-12-28T00:00:00Z", "2026-12-29T00:00:00Z"),
                ("2026-12-29T00:00:00Z", "2026-12-30T00:00:00Z"),
            ],
            ExtractLettuceMeetAvailabilities(mutationBody!)
        );
    }

    [Fact]
    public async Task LettuceMeetConnector_OvernightPollWindow_PreservesSlotsAfterMidnight()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-overnight",
                          "title": "Late Gaming Session",
                          "type": 0,
                          "pollStartTime": "22:00:00Z",
                          "pollEndTime": "02:00:00Z",
                          "timeZone": "Europe/Amsterdam",
                          "pollDates": ["2026-12-28"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-night" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-overnight",
            ExternalPollId = "lm-overnight",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        // Busy 23:00-00:00 CET (22:00-23:00 UTC) -> free 22:00-23:00 and 00:00-02:00 CET
        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 28, 22, 0),
                Instant.FromUtc(2026, 12, 28, 23, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "Europe/Amsterdam",
                    BufferBeforeMinutes = 0,
                    BufferAfterMinutes = 0,
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(8, result.SlotsEvaluated);
        Assert.Equal(6, result.SlotsMarkedAvailable);
        Assert.Equal(
            [
                ("2026-12-28T22:00:00Z", "2026-12-28T23:00:00Z"),
                ("2026-12-29T00:00:00Z", "2026-12-29T02:00:00Z"),
            ],
            ExtractLettuceMeetAvailabilities(mutationBody!)
        );
    }

    [Fact]
    public async Task LettuceMeetConnector_DstTransitions_KeepCleanThirtyMinuteWallClockGrid()
    {
        // Europe/Amsterdam springs forward on 2026-03-29 (02:00 -> 03:00) and falls back on 2026-10-25 (03:00 -> 02:00).
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 3, 1, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-dst",
                          "title": "DST Maintenance",
                          "type": 0,
                          "pollStartTime": "01:00:00Z",
                          "pollEndTime": "04:00:00Z",
                          "timeZone": "Europe/Amsterdam",
                          "pollDates": ["2026-03-29", "2026-10-25"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-dst" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-dst",
            ExternalPollId = "lm-dst",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        // On 2026-03-29: 01:00 CET = 00:00 UTC, 01:30 CET = 00:30 UTC, 03:00 CEST = 01:00 UTC.
        // Busy 01:00-02:00 UTC (03:00-04:00 CEST, which also covers AtLeniently(02:00) and AtLeniently(02:30)).
        // On 2026-10-25: 02:00 CEST = 00:00 UTC, 02:30 CEST = 00:30 UTC, 03:00 CET = 02:00 UTC.
        // Busy 00:00-00:30 UTC -> blocks 02:00-02:30 wall-clock slot cleanly.
        var busy = new[]
        {
            new Interval(Instant.FromUtc(2026, 3, 29, 1, 0), Instant.FromUtc(2026, 3, 29, 2, 0)),
            new Interval(Instant.FromUtc(2026, 10, 25, 0, 0), Instant.FromUtc(2026, 10, 25, 0, 30)),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "Europe/Amsterdam",
                    BufferBeforeMinutes = 0,
                    BufferAfterMinutes = 0,
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        // 2 days x 6 wall-clock half-hour slots (01:00..04:00) = 12 slots
        Assert.Equal(12, result.SlotsEvaluated);
        Assert.Equal(
            [
                ("2026-03-29T01:00:00Z", "2026-03-29T02:00:00Z"),
                ("2026-10-25T01:00:00Z", "2026-10-25T02:00:00Z"),
                ("2026-10-25T02:30:00Z", "2026-10-25T04:00:00Z"),
            ],
            ExtractLettuceMeetAvailabilities(mutationBody!)
        );
    }

    [Fact]
    public async Task LettuceMeetConnector_NullOrUnknownEventTimeZone_FallsBackToUserSettingsThenUtc()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-null-tz",
                          "title": "No TZ Poll",
                          "type": 0,
                          "pollStartTime": "15:00:00Z",
                          "pollEndTime": "17:00:00Z",
                          "timeZone": null,
                          "pollDates": ["2026-12-28"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-null-tz" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-null-tz",
            ExternalPollId = "lm-null-tz",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        // Busy 15:00-16:00 CET (14:00-15:00 UTC) -> should fall back to user's Europe/Amsterdam timezone
        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 28, 14, 0),
                Instant.FromUtc(2026, 12, 28, 15, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "Europe/Amsterdam",
                    BufferBeforeMinutes = 0,
                    BufferAfterMinutes = 0,
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(
            [("2026-12-28T16:00:00Z", "2026-12-28T17:00:00Z")],
            ExtractLettuceMeetAvailabilities(mutationBody!)
        );

        // Both invalid -> UTC
        Assert.Equal(
            DateTimeZone.Utc,
            LettuceMeetConnector.ResolveEventTimeZone("Invalid/Zone", "Also/Invalid")
        );
    }

    [Fact]
    public async Task LettuceMeetConnector_AllSlotsBusy_StillSubmitsEmptyAvailabilitiesArray()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 25, 10, 0));
        string? mutationBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-empty",
                          "title": "Busy Day",
                          "type": 0,
                          "pollStartTime": "15:00:00Z",
                          "pollEndTime": "17:00:00Z",
                          "timeZone": "Europe/Amsterdam",
                          "pollDates": ["2026-12-28"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }

            mutationBody = body;
            return JsonResponse(
                """{ "data": { "createPollResponse": { "pollResponse": { "id": "resp-empty" } } } }"""
            );
        });

        using var http = new HttpClient(handler);
        var connector = new LettuceMeetConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-empty",
            ExternalPollId = "lm-empty",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 28, 14, 0),
                Instant.FromUtc(2026, 12, 28, 16, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "Europe/Amsterdam",
                    BufferBeforeMinutes = 0,
                    BufferAfterMinutes = 0,
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(4, result.SlotsEvaluated);
        Assert.Equal(0, result.SlotsMarkedAvailable);
        Assert.Empty(ExtractLettuceMeetAvailabilities(mutationBody!));
    }

    private static List<(string Start, string End)> ExtractLettuceMeetAvailabilities(
        string graphQlBody
    )
    {
        using var doc = System.Text.Json.JsonDocument.Parse(graphQlBody);
        return doc
            .RootElement.GetProperty("variables")
            .GetProperty("input")
            .GetProperty("availabilities")
            .EnumerateArray()
            .Select(el =>
                (el.GetProperty("start").GetString()!, el.GetProperty("end").GetString()!)
            )
            .ToList();
    }

    [Fact]
    public async Task TimefulConnector_SpecificDates_SubmitsAvailabilityAndIfNeededForBufferOverlap()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var requests = new List<(HttpMethod Method, string Url, string? Body, string? Cookie)>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = req.Content is null ? null : await req.Content.ReadAsStringAsync();
            var cookie = req.Headers.TryGetValues("Cookie", out var cookieValues)
                ? string.Join("; ", cookieValues)
                : null;
            requests.Add((req.Method, req.RequestUri!.ToString(), body, cookie));

            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "65f1a2b3c4d5e6f7a8b9c0d1",
                      "shortId": "tf-123",
                      "name": "Roadmap Sync",
                      "type": "specific_dates",
                      "duration": 2,
                      "timeIncrement": 30,
                      "dates": ["2026-12-14T09:00:00Z"],
                      "daysOnly": false,
                      "isArchived": false
                    }
                    """
                );
            }

            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-123",
            ExternalPollId = "tf-123",
            ParticipantName = "Alice",
            ParticipantEmail = "alice@meet-mesh.local",
            RespectWorkingHours = true,
            MarkBufferOverlapAsMaybe = true,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 15,
            BufferAfterMinutes = 15,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 14, 9, 30),
                Instant.FromUtc(2026, 12, 14, 10, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("Roadmap Sync", result.PollTitle);
        Assert.Equal("guest:Alice", result.ExternalResponseId);
        Assert.Equal(4, result.SlotsEvaluated);
        Assert.Equal(1, result.SlotsMarkedAvailable);
        Assert.Equal(2, result.SlotsMarkedMaybe);
        Assert.Equal(2, requests.Count);
        Assert.Equal("https://timeful.app/api/events/tf-123", requests[0].Url);
        Assert.Null(requests[0].Cookie);
        Assert.Equal(
            "https://timeful.app/api/events/65f1a2b3c4d5e6f7a8b9c0d1/response",
            requests[1].Url
        );

        using var posted = System.Text.Json.JsonDocument.Parse(requests[1].Body!);
        Assert.True(posted.RootElement.GetProperty("guest").GetBoolean());
        Assert.Equal("Alice", posted.RootElement.GetProperty("name").GetString());
        Assert.Equal("alice@meet-mesh.local", posted.RootElement.GetProperty("email").GetString());
        var avail = posted
            .RootElement.GetProperty("availability")
            .EnumerateArray()
            .Select(e => e.GetString())
            .ToList();
        var ifNeeded = posted
            .RootElement.GetProperty("ifNeeded")
            .EnumerateArray()
            .Select(e => e.GetString())
            .ToList();
        Assert.Equal(["2026-12-14T10:30:00Z"], avail);
        Assert.Equal(["2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z"], ifNeeded);
    }

    [Fact]
    public async Task TimefulConnector_HasSpecificTimes_EvaluatesExplicitSlotListWithDefault15MinIncrement()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        string? postedBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-specific",
                      "name": "Office Hours",
                      "type": "specific_dates",
                      "duration": 0,
                      "hasSpecificTimes": true,
                      "dates": ["2026-12-14T09:00:00Z"],
                      "times": ["2026-12-14T09:00:00Z", "2026-12-14T14:15:00Z"]
                    }
                    """
                );
            }

            postedBody = await req.Content!.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-specific",
            ExternalPollId = "tf-specific",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 14, 14, 0),
                Instant.FromUtc(2026, 12, 14, 14, 30)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(2, result.SlotsEvaluated);
        Assert.Equal(1, result.SlotsMarkedAvailable);

        using var posted = System.Text.Json.JsonDocument.Parse(postedBody!);
        var avail = posted
            .RootElement.GetProperty("availability")
            .EnumerateArray()
            .Select(e => e.GetString())
            .ToList();
        Assert.Equal(["2026-12-14T09:00:00Z"], avail);
    }

    [Fact]
    public async Task TimefulConnector_DaysOnly_EvaluatesConfiguredWorkingWindowAndSubmitsUtcMidnight()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        string? postedBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-days",
                      "name": "Offsite Day",
                      "type": "specific_dates",
                      "duration": 0,
                      "daysOnly": true,
                      "dates": [
                        "2026-12-14T00:00:00Z",
                        "2026-12-15T00:00:00Z",
                        "2026-12-19T00:00:00Z"
                      ]
                    }
                    """
                );
            }

            postedBody = await req.Content!.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-days",
            ExternalPollId = "tf-days",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var windows = UserSettings.CreateDefaultWindows();
        foreach (var w in windows.Where(w => w.Enabled))
        {
            w.StartTime = "08:00";
            w.EndTime = "16:00";
        }

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = windows,
        };

        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 14, 11, 0),
                Instant.FromUtc(2026, 12, 14, 12, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, settings, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>(busy)
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(3, result.SlotsEvaluated);
        Assert.Equal(1, result.SlotsMarkedAvailable);

        using var posted = System.Text.Json.JsonDocument.Parse(postedBody!);
        var avail = posted
            .RootElement.GetProperty("availability")
            .EnumerateArray()
            .Select(e => e.GetString())
            .ToList();
        Assert.Equal(["2026-12-15T00:00:00Z"], avail);
    }

    [Fact]
    public async Task TimefulConnector_GuestRename_CallsRenameUserAndPersistsIdBeforeSubmittingResponse()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var calls = new List<(string Url, string? Body)>();
        var persistedIds = new List<string>();

        var handler = new StubHttpMessageHandler(async req =>
        {
            var body = req.Content is null ? null : await req.Content.ReadAsStringAsync();
            calls.Add((req.RequestUri!.ToString(), body));

            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-rename",
                      "name": "Sprint Planning",
                      "type": "specific_dates",
                      "duration": 1,
                      "timeIncrement": 30,
                      "dates": ["2026-12-14T10:00:00Z"]
                    }
                    """
                );
            }

            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-rename",
            ExternalPollId = "tf-rename",
            ParticipantName = "Alice New",
            ExternalResponseId = "guest:Alice Old",
            RespectWorkingHours = true,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows = UserSettings.CreateDefaultWindows(),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                settings,
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([]),
                persistExternalResponseIdAsync: (id, _) =>
                {
                    persistedIds.Add(id);
                    return Task.CompletedTask;
                }
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("guest:Alice New", result.ExternalResponseId);
        Assert.Equal(["guest:Alice New"], persistedIds);
        Assert.Equal(3, calls.Count);
        Assert.Equal("https://timeful.app/api/events/tf-rename/rename-user", calls[1].Url);
        Assert.Contains("\"oldName\":\"Alice Old\"", calls[1].Body, StringComparison.Ordinal);
        Assert.Contains("\"newName\":\"Alice New\"", calls[1].Body, StringComparison.Ordinal);
        Assert.Equal("https://timeful.app/api/events/tf-rename/response", calls[2].Url);
    }

    [Fact]
    public async Task TimefulConnector_SessionCookieWithControlChars_ReturnsActionRequired()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            throw new InvalidOperationException("HTTP should not be called")
        );

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-ctrl",
            ExternalPollId = "tf-ctrl",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings { UserId = poll.UserId },
                "abc\r\nX-Injected: evil",
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.ActionRequired, result.Status);
        Assert.Equal(PollSyncErrorCode.AuthRequired, result.ErrorCode);
    }

    [Fact]
    public async Task TimefulConnector_ExcessiveDuration_IsClampedToMaxCandidateSlots()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return Task.FromResult(
                    JsonResponse(
                        """
                        {
                          "_id": "tf-huge",
                          "name": "Huge Window",
                          "type": "specific_dates",
                          "duration": 999999,
                          "timeIncrement": 15,
                          "dates": ["2026-12-14T00:00:00Z"]
                        }
                        """
                    )
                );
            }

            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-huge",
            ExternalPollId = "tf-huge",
            ParticipantName = "Alice",
            RespectWorkingHours = false,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        // Duration clamped to 24h at 15m increments = 96 slots (not millions)
        Assert.Equal(96, result.SlotsEvaluated);
    }

    [Fact]
    public async Task TimefulConnector_GuestRenameCollision_ReturnsActionRequiredWithoutOverwriting()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var postResponseCalled = false;

        var handler = new StubHttpMessageHandler(req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return Task.FromResult(
                    JsonResponse(
                        """
                        {
                          "_id": "tf-rename-conflict",
                          "name": "Sprint Planning",
                          "type": "specific_dates",
                          "duration": 1,
                          "timeIncrement": 30,
                          "dates": ["2026-12-14T10:00:00Z"]
                        }
                        """
                    )
                );
            }

            if (req.RequestUri!.AbsolutePath.EndsWith("/rename-user", StringComparison.Ordinal))
            {
                return Task.FromResult(
                    JsonResponse(
                        """{"error":"A guest with this name already exists for this event"}""",
                        HttpStatusCode.BadRequest
                    )
                );
            }

            postResponseCalled = true;
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK));
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-rename-conflict",
            ExternalPollId = "tf-rename-conflict",
            ParticipantName = "Bob",
            ExternalResponseId = "guest:Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.ActionRequired, result.Status);
        Assert.False(postResponseCalled);
    }

    [Fact]
    public async Task TimefulConnector_WithSessionCookie_SendsCookieAndGuestFalse()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        string? seenCookie = null;
        string? postedBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            if (req.Headers.TryGetValues("Cookie", out var values))
            {
                seenCookie = string.Join("; ", values);
            }

            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-auth",
                      "name": "Private Sync",
                      "type": "specific_dates",
                      "duration": 1,
                      "timeIncrement": 60,
                      "dates": ["2026-12-14T10:00:00Z"]
                    }
                    """
                );
            }

            postedBody = await req.Content!.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-auth",
            ExternalPollId = "tf-auth",
            ParticipantName = "Alice",
            RespectWorkingHours = true,
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                new UserSettings
                {
                    UserId = poll.UserId,
                    TimeZoneId = "UTC",
                    WeeklyWindows = UserSettings.CreateDefaultWindows(),
                },
                "my-secret-session-value",
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal("session", result.ExternalResponseId);
        Assert.Equal("session=my-secret-session-value", seenCookie);

        using var posted = System.Text.Json.JsonDocument.Parse(postedBody!);
        Assert.False(posted.RootElement.GetProperty("guest").GetBoolean());
        Assert.False(posted.RootElement.TryGetProperty("name", out _));
    }

    [Theory]
    [InlineData(
        """{"_id":"tf-1","name":"Done","isArchived":true,"dates":["2026-12-14T10:00:00Z"]}"""
    )]
    [InlineData(
        """{"_id":"tf-2","name":"Booked","scheduledEvent":{"startDate":"2026-12-14T10:00:00Z"},"dates":["2026-12-14T10:00:00Z"]}"""
    )]
    [InlineData(
        """{"_id":"tf-3","name":"Past","type":"specific_dates","duration":1,"dates":["2026-12-01T10:00:00Z"]}"""
    )]
    public async Task TimefulConnector_ArchivedScheduledOrPastEvent_ReturnsArchived(
        string eventJson
    )
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ => Task.FromResult(JsonResponse(eventJson)));

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-arch",
            ExternalPollId = "tf-arch",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Archived, result.Status);
    }

    [Theory]
    [InlineData(
        """{"_id":"tf-dow","name":"Weekly","type":"dow","duration":2,"dates":["2018-06-18T09:00:00Z"]}"""
    )]
    [InlineData(
        """{"_id":"tf-grp","name":"Team","type":"group","duration":2,"dates":["2018-06-18T09:00:00Z"]}"""
    )]
    [InlineData(
        """{"_id":"tf-su","name":"SignUp","type":"specific_dates","isSignUpForm":true,"duration":2,"dates":["2026-12-14T09:00:00Z"]}"""
    )]
    public async Task TimefulConnector_UnsupportedPollKinds_ReturnNonTransientSchemaChanged(
        string eventJson
    )
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ => Task.FromResult(JsonResponse(eventJson)));

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-unsup",
            ExternalPollId = "tf-unsup",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Equal(PollSyncErrorCode.SchemaChanged, result.ErrorCode);
        Assert.False(result.IsTransientFailure);
    }

    [Theory]
    [InlineData(
        HttpStatusCode.NotFound,
        PollSyncStatus.Failed,
        PollSyncErrorCode.PollNotFound,
        false
    )]
    [InlineData(
        HttpStatusCode.Unauthorized,
        PollSyncStatus.ActionRequired,
        PollSyncErrorCode.AuthRequired,
        false
    )]
    [InlineData(
        HttpStatusCode.TooManyRequests,
        PollSyncStatus.Failed,
        PollSyncErrorCode.RateLimited,
        true
    )]
    public async Task TimefulConnector_HttpErrors_ClassifyCorrectly(
        HttpStatusCode statusCode,
        PollSyncStatus expectedStatus,
        PollSyncErrorCode expectedErrorCode,
        bool expectedTransient
    )
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(JsonResponse("""{"error":"test-error"}""", statusCode))
        );

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-err",
            ExternalPollId = "tf-err",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(expectedStatus, result.Status);
        Assert.Equal(expectedErrorCode, result.ErrorCode);
        Assert.Equal(expectedTransient, result.IsTransientFailure);
    }

    [Fact]
    public async Task TimefulConnector_MalformedJson_ReturnsSchemaChangedNonTransient()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        var handler = new StubHttpMessageHandler(_ =>
            Task.FromResult(JsonResponse("{not-valid-json"))
        );

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-bad-json",
            ExternalPollId = "tf-bad-json",
            ParticipantName = "Alice",
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(poll, new UserSettings { UserId = poll.UserId }, null, (_, _) =>
                Task.FromResult<IReadOnlyList<Interval>>([])
            )
        );

        Assert.Equal(PollSyncStatus.Failed, result.Status);
        Assert.Equal(PollSyncErrorCode.SchemaChanged, result.ErrorCode);
        Assert.False(result.IsTransientFailure);
    }

    [Fact]
    public async Task TimefulConnector_DaysOnly_MultipleWindowsPerDay_MarksAvailableWhenAnyWindowIsFree()
    {
        var fixedClock = new FakeClock(Instant.FromUtc(2026, 12, 10, 8, 0));
        string? postedBody = null;

        var handler = new StubHttpMessageHandler(async req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-multi-day",
                      "name": "Flexible Hangout",
                      "type": "specific_dates",
                      "duration": 0,
                      "daysOnly": true,
                      "dates": ["2026-12-18T00:00:00Z"]
                    }
                    """
                );
            }

            postedBody = await req.Content!.ReadAsStringAsync();
            return new HttpResponseMessage(HttpStatusCode.OK);
        });

        using var http = new HttpClient(handler);
        var connector = new TimefulConnector(
            http,
            new AvailabilityEngine(),
            fixedClock,
            NullLogger<TimefulConnector>.Instance
        );

        var poll = new SyncedPoll
        {
            UserId = Guid.NewGuid(),
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-multi-day",
            ExternalPollId = "tf-multi-day",
            ParticipantName = null,
            RespectWorkingHours = null,
        };

        var settings = new UserSettings
        {
            UserId = poll.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows =
            [
                new DailyWorkingWindow
                {
                    DayOfWeek = IsoDayOfWeek.Friday,
                    Enabled = true,
                    StartTime = "09:00",
                    EndTime = "12:00",
                },
                new DailyWorkingWindow
                {
                    DayOfWeek = IsoDayOfWeek.Friday,
                    Enabled = true,
                    StartTime = "18:00",
                    EndTime = "23:00",
                },
            ],
        };

        var busy = new[]
        {
            new Interval(
                Instant.FromUtc(2026, 12, 18, 10, 0),
                Instant.FromUtc(2026, 12, 18, 11, 0)
            ),
        };

        var result = await connector.SyncAsync(
            CreateSyncContext(
                poll,
                settings,
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>(busy),
                participantName: "Ruben Party",
                respectWorkingHours: true
            )
        );

        Assert.Equal(PollSyncStatus.Synced, result.Status);
        Assert.Equal(1, result.SlotsEvaluated);
        Assert.Equal(1, result.SlotsMarkedAvailable);
        Assert.Equal("guest:Ruben Party", result.ExternalResponseId);
        Assert.Contains("2026-12-18T00:00:00Z", postedBody!, StringComparison.Ordinal);
        Assert.Contains("\"name\":\"Ruben Party\"", postedBody!, StringComparison.Ordinal);
    }

    [Fact]
    public async Task TimefulAndLettuceMeet_HandleMaybeWorkingHoursAndPerPollBufferResolution()
    {
        // 1. Verify PollSyncJob.ResolveEffectiveSettings precedence: Poll > PollGroup > Global
        var globalSettings = new UserSettings
        {
            UserId = Guid.NewGuid(),
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 15,
            BufferAfterMinutes = 15,
            WeeklyWindows =
            [
                new DailyWorkingWindow
                {
                    DayOfWeek = IsoDayOfWeek.Monday,
                    Enabled = true,
                    StartTime = "09:00",
                    EndTime = "17:00",
                },
            ],
        };
        var group = new PollGroup
        {
            Name = "Custom Empty",
            UseCustomWorkingHours = true,
            WeeklyWindows = [],
            BufferBeforeMinutes = 20,
            BufferAfterMinutes = 25,
        };
        var pollWithOverride = new SyncedPoll
        {
            UserId = globalSettings.UserId,
            Provider = PollProvider.Timeful,
            PollUrl = "https://timeful.app/e/tf-maybe",
            ExternalPollId = "tf-maybe",
            PollGroup = group,
            BufferBeforeMinutes = 30,
            BufferAfterMinutes = null,
        };

        var resolved = MeetMesh.SyncWorker.Jobs.PollSyncJob.ResolveEffectiveSettings(
            globalSettings,
            pollWithOverride
        );
        Assert.Equal(30, resolved.BufferBeforeMinutes); // Poll override wins
        Assert.Equal(25, resolved.BufferAfterMinutes); // PollGroup override wins over global
        Assert.Empty(resolved.WeeklyWindows); // Custom empty schedule does NOT fall back to global

        // 2. Timeful submits WorkingHoursMaybe in ifNeeded even when MarkBufferOverlapAsMaybe is false
        string? timefulPosted = null;
        var timefulHandler = new StubHttpMessageHandler(async req =>
        {
            if (req.Method == HttpMethod.Get)
            {
                return JsonResponse(
                    """
                    {
                      "_id": "tf-maybe",
                      "name": "Maybe Test",
                      "type": "specific",
                      "daysOnly": false,
                      "hasSpecificTimes": true,
                      "timeIncrement": 30,
                      "times": [
                        "2026-12-14T08:30:00Z",
                        "2026-12-14T09:00:00Z"
                      ]
                    }
                    """
                );
            }
            timefulPosted = await req.Content!.ReadAsStringAsync();
            return JsonResponse("""{"ok":true}""");
        });

        var engine = new AvailabilityEngine();
        var clock = new FakeClock(Instant.FromUtc(2026, 12, 10, 0, 0));
        var timeful = new TimefulConnector(
            new HttpClient(timefulHandler),
            engine,
            clock,
            NullLogger<TimefulConnector>.Instance
        );

        var threeStateSettings = new UserSettings
        {
            UserId = globalSettings.UserId,
            TimeZoneId = "UTC",
            BufferBeforeMinutes = 0,
            BufferAfterMinutes = 0,
            WeeklyWindows =
            [
                new DailyWorkingWindow
                {
                    DayOfWeek = IsoDayOfWeek.Monday,
                    Enabled = true,
                    StartTime = "08:00",
                    EndTime = "09:00",
                    Availability = WorkingWindowAvailability.Maybe,
                },
                new DailyWorkingWindow
                {
                    DayOfWeek = IsoDayOfWeek.Monday,
                    Enabled = true,
                    StartTime = "09:00",
                    EndTime = "10:00",
                    Availability = WorkingWindowAvailability.Available,
                },
            ],
        };

        var tfResult = await timeful.SyncAsync(
            CreateSyncContext(
                pollWithOverride,
                threeStateSettings,
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([]),
                participantName: "Ruben",
                respectWorkingHours: true,
                markBufferOverlapAsMaybe: false
            )
        );

        Assert.Equal(PollSyncStatus.Synced, tfResult.Status);
        Assert.Equal(1, tfResult.SlotsMarkedAvailable);
        Assert.Equal(1, tfResult.SlotsMarkedMaybe);
        Assert.Contains(
            "\"availability\":[\"2026-12-14T09:00:00Z\"]",
            timefulPosted!,
            StringComparison.Ordinal
        );
        Assert.Contains(
            "\"ifNeeded\":[\"2026-12-14T08:30:00Z\"]",
            timefulPosted!,
            StringComparison.Ordinal
        );

        // 3. LettuceMeet (binary provider) excludes WorkingHoursMaybe slots conservatively
        string? lettucePosted = null;
        var lettuceHandler = new StubHttpMessageHandler(async req =>
        {
            var body = await req.Content!.ReadAsStringAsync();
            if (body.Contains("EventQuery", StringComparison.Ordinal))
            {
                return JsonResponse(
                    """
                    {
                      "data": {
                        "event": {
                          "id": "lm-maybe",
                          "title": "Binary Poll",
                          "type": "SPECIFIC_DATES",
                          "pollStartTime": "08:00:00",
                          "pollEndTime": "10:00:00",
                          "timeZone": "UTC",
                          "pollDates": ["2026-12-14"],
                          "isScheduled": false,
                          "pollResponses": []
                        }
                      }
                    }
                    """
                );
            }
            lettucePosted = body;
            return JsonResponse(
                """{"data":{"createPollResponse":{"pollResponse":{"id":"resp-1"}}}}"""
            );
        });

        var lettuce = new LettuceMeetConnector(
            new HttpClient(lettuceHandler),
            engine,
            clock,
            NullLogger<LettuceMeetConnector>.Instance
        );

        var lmPoll = new SyncedPoll
        {
            UserId = globalSettings.UserId,
            Provider = PollProvider.LettuceMeet,
            PollUrl = "https://lettucemeet.com/l/lm-maybe",
            ExternalPollId = "lm-maybe",
            ParticipantName = "Ruben",
        };

        var lmResult = await lettuce.SyncAsync(
            CreateSyncContext(
                lmPoll,
                threeStateSettings,
                null,
                (_, _) => Task.FromResult<IReadOnlyList<Interval>>([]),
                participantName: "Ruben",
                respectWorkingHours: true
            )
        );

        Assert.Equal(PollSyncStatus.Synced, lmResult.Status);
        Assert.Equal(2, lmResult.SlotsMarkedAvailable); // 09:00-09:30 and 09:30-10:00 only (not 08:00-09:00 Maybe)
        Assert.Equal(0, lmResult.SlotsMarkedMaybe);
        Assert.Contains("2026-12-14T09:00:00Z", lettucePosted!, StringComparison.Ordinal);
        Assert.DoesNotContain("2026-12-14T08:00:00Z", lettucePosted!, StringComparison.Ordinal);
    }

    private static PollSyncContext CreateSyncContext(
        SyncedPoll poll,
        UserSettings settings,
        string? decryptedProviderToken,
        Func<Interval, CancellationToken, Task<IReadOnlyList<Interval>>> fetchBusyIntervalsAsync,
        string? participantName = null,
        string? participantEmail = null,
        bool? respectWorkingHours = null,
        bool? markBufferOverlapAsMaybe = null,
        Func<string, CancellationToken, Task>? persistExternalResponseIdAsync = null
    ) =>
        new(
            poll,
            settings,
            decryptedProviderToken,
            fetchBusyIntervalsAsync,
            ParticipantName: participantName ?? poll.ParticipantName ?? string.Empty,
            ParticipantEmail: participantEmail ?? poll.ParticipantEmail,
            RespectWorkingHours: respectWorkingHours ?? poll.RespectWorkingHours ?? true,
            MarkBufferOverlapAsMaybe: markBufferOverlapAsMaybe
                ?? poll.MarkBufferOverlapAsMaybe
                ?? false,
            PersistExternalResponseIdAsync: persistExternalResponseIdAsync
        );

    private static HttpResponseMessage JsonResponse(
        string json,
        HttpStatusCode code = HttpStatusCode.OK
    ) => new(code) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class FakeClock(Instant now) : IClock
    {
        public Instant GetCurrentInstant() => now;
    }

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, Task<HttpResponseMessage>> responder
    ) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken
        ) => responder(request);
    }
}
