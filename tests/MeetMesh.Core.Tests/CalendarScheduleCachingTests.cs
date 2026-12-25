using System.Net;
using System.Net.Http.Headers;
using System.Text;
using MeetMesh.Core.Calendar;
using MeetMesh.Core.Entities;
using MeetMesh.Core.Options;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NodaTime;
using Xunit;

namespace MeetMesh.Core.Tests;

public sealed class CalendarScheduleCachingTests
{
    private sealed class MutableClock(Instant initial) : IClock
    {
        public Instant Now { get; set; } = initial;

        public Instant GetCurrentInstant() => Now;

        public void Advance(Duration delta) => Now += delta;
    }

    private sealed class StubCalendarProvider(
        Func<
            Guid,
            string,
            IReadOnlyList<GoogleCalendarBucketRequest>,
            CancellationToken,
            Task<IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>>
        > handler
    ) : ICalendarProvider
    {
        public int CallCount { get; private set; }
        public List<GoogleCalendarBucketRequest> ReceivedRequests { get; } = [];

        public Task<
            IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
        > GetCalendarEventsAsync(
            Guid userId,
            string fallbackTimeZoneId,
            IReadOnlyList<GoogleCalendarBucketRequest> requests,
            CancellationToken ct = default
        )
        {
            CallCount++;
            lock (ReceivedRequests)
            {
                ReceivedRequests.AddRange(requests);
            }

            return handler(userId, fallbackTimeZoneId, requests, ct);
        }

        public Uri BuildAuthorizationUrl(string state, Uri redirectUri) =>
            throw new NotImplementedException();

        public Task<UserConnection> CompleteAuthorizationAsync(
            Guid userId,
            string code,
            Uri redirectUri,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task<IReadOnlyList<MonitoredCalendar>> RefreshCalendarListAsync(
            Guid userId,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task<IReadOnlyList<MonitoredCalendar>> UpdateCalendarSelectionAsync(
            Guid userId,
            IReadOnlyCollection<string> enabledCalendarIds,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task SyncWatchChannelsAsync(
            Guid userId,
            Uri? webhookCallbackUrl,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task<int> RenewExpiringWatchesAsync(
            Guid? userId,
            Uri? webhookCallbackUrl,
            Duration renewBeforeExpiry,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task DisconnectAsync(Guid userId, CancellationToken ct = default) =>
            throw new NotImplementedException();

        public Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
            Guid userId,
            Interval window,
            string fallbackTimeZoneId,
            IReadOnlyList<GoogleCalendarQuery> calendarQueries,
            CancellationToken ct = default
        ) => throw new NotImplementedException();
    }

    private sealed class StubSubscribedCalendarService(
        Func<
            Guid,
            string,
            IReadOnlyList<SubscribedCalendarBucketRequest>,
            bool,
            CancellationToken,
            Task<IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>>
        > handler
    ) : ISubscribedCalendarService
    {
        public int CallCount { get; private set; }
        public List<bool> BypassFlags { get; } = [];

        public Task<
            IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
        > GetCalendarEventsAsync(
            Guid userId,
            string fallbackTimeZoneId,
            IReadOnlyList<SubscribedCalendarBucketRequest> requests,
            bool bypassFeedCache = false,
            CancellationToken ct = default
        )
        {
            CallCount++;
            lock (BypassFlags)
            {
                BypassFlags.Add(bypassFeedCache);
            }

            return handler(userId, fallbackTimeZoneId, requests, bypassFeedCache, ct);
        }

        public Task<SubscribedCalendar> SubscribeAsync(
            Guid userId,
            string name,
            string rawFeedUrl,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task<SubscribedCalendar> RefreshAsync(
            Guid userId,
            Guid subscriptionId,
            CancellationToken ct = default
        ) => throw new NotImplementedException();

        public Task<IReadOnlyList<Interval>> GetBusyIntervalsAsync(
            Guid userId,
            Interval window,
            string fallbackTimeZoneId,
            IReadOnlyList<SubscribedCalendarQuery> calendarQueries,
            CancellationToken ct = default
        ) => throw new NotImplementedException();
    }

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> responder
    ) : HttpMessageHandler
    {
        public int RequestCount { get; private set; }
        public List<string?> SeenIfNoneMatch { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken
        )
        {
            RequestCount++;
            SeenIfNoneMatch.Add(
                request.Headers.TryGetValues("If-None-Match", out var vals)
                    ? vals.FirstOrDefault()
                    : null
            );
            return responder(request, cancellationToken);
        }
    }

    [Fact]
    public void EnumerateUtcMonthBuckets_HandlesSingleMultiAndExactBoundaryWindows()
    {
        var intraMonth = CalendarScheduleService.EnumerateUtcMonthBuckets(
            new Interval(Instant.FromUtc(2026, 12, 13, 0, 0), Instant.FromUtc(2026, 12, 22, 0, 0))
        );
        var single = Assert.Single(intraMonth);
        Assert.Equal((2026, 12), (single.Year, single.Month));
        Assert.Equal(Instant.FromUtc(2026, 12, 1, 0, 0), single.Interval.Start);
        Assert.Equal(Instant.FromUtc(2027, 1, 1, 0, 0), single.Interval.End);

        // Exact month boundary should not pull in January
        var exactMonth = CalendarScheduleService.EnumerateUtcMonthBuckets(
            new Interval(Instant.FromUtc(2026, 12, 1, 0, 0), Instant.FromUtc(2027, 1, 1, 0, 0))
        );
        Assert.Single(exactMonth);

        var crossYear = CalendarScheduleService.EnumerateUtcMonthBuckets(
            new Interval(Instant.FromUtc(2026, 12, 27, 0, 0), Instant.FromUtc(2027, 1, 5, 0, 0))
        );
        Assert.Equal([(2026, 12), (2027, 1)], crossYear.Select(b => (b.Year, b.Month)).ToList());

        var monthGrid = CalendarScheduleService.EnumerateUtcMonthBuckets(
            new Interval(Instant.FromUtc(2026, 11, 29, 0, 0), Instant.FromUtc(2027, 1, 5, 0, 0))
        );
        Assert.Equal(
            [(2026, 11), (2026, 12), (2027, 1)],
            monthGrid.Select(b => (b.Year, b.Month)).ToList()
        );
    }

    [Fact]
    public async Task CalendarScheduleCache_EnforcesTtlsStaleFallbackInvalidationAndEviction()
    {
        var clock = new MutableClock(Instant.FromUtc(2026, 12, 14, 10, 0));
        var cache = new CalendarScheduleCache(clock) { MaxEntries = 3 };
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();

        var keyWork = CalendarScheduleCacheKey.Create(
            userA,
            ScheduleEventSource.Google,
            "Work@Example.com",
            "UTC",
            2026,
            12
        );
        var keyPersonal = CalendarScheduleCacheKey.Create(
            userA,
            ScheduleEventSource.Google,
            "personal@example.com",
            "UTC",
            2026,
            12
        );
        var keyOtherUser = CalendarScheduleCacheKey.Create(
            userB,
            ScheduleEventSource.Google,
            "primary",
            "UTC",
            2026,
            12
        );

        var ev = new CalendarEventSnapshot(
            "ev-1",
            "Standup",
            null,
            null,
            Instant.FromUtc(2026, 12, 14, 9, 0),
            Instant.FromUtc(2026, 12, 14, 9, 30),
            false,
            ScheduleEventSource.Google,
            "work@example.com",
            "Work"
        );

        await cache.SetAsync(keyWork, [ev], warning: null, hasLastKnownGoodEvents: true);
        await cache.SetAsync(
            keyPersonal,
            [],
            warning: "Failed once",
            hasLastKnownGoodEvents: false
        );

        Assert.NotNull(await cache.GetFreshAsync(keyWork));
        Assert.NotNull(await cache.GetFreshAsync(keyPersonal));

        // After 50s, warning entry expires (>45s) while healthy entry stays fresh (<5m)
        clock.Advance(Duration.FromSeconds(50));
        Assert.NotNull(await cache.GetFreshAsync(keyWork));
        Assert.Null(await cache.GetFreshAsync(keyPersonal));
        Assert.Null(await cache.GetStaleEventsAsync(keyPersonal));

        // After 5m total, healthy entry expires for fresh reads but remains available for stale fallback
        clock.Advance(Duration.FromMinutes(5));
        Assert.Null(await cache.GetFreshAsync(keyWork));
        var stale = await cache.GetStaleEventsAsync(keyWork);
        Assert.NotNull(stale);
        Assert.Single(stale);

        // MarkUserStaleAsync marks healthy entries stale while keeping last-known-good events
        await cache.SetAsync(keyWork, [ev], warning: null, hasLastKnownGoodEvents: true);
        await cache.SetAsync(keyOtherUser, [ev], warning: null, hasLastKnownGoodEvents: true);
        await cache.MarkUserStaleAsync(userA);
        Assert.Null(await cache.GetFreshAsync(keyWork));
        Assert.NotNull(await cache.GetStaleEventsAsync(keyWork));
        Assert.NotNull(await cache.GetFreshAsync(keyOtherUser));

        // InvalidateCalendarAsync hard-removes only the targeted calendar (case-insensitive)
        await cache.InvalidateCalendarAsync(userA, ScheduleEventSource.Google, "WORK@EXAMPLE.COM");
        Assert.Null(await cache.GetStaleEventsAsync(keyWork));
        Assert.NotNull(await cache.GetFreshAsync(keyOtherUser));

        // Eviction respects MaxEntries=3
        var k1 = CalendarScheduleCacheKey.Create(
            userA,
            ScheduleEventSource.Google,
            "c1",
            "UTC",
            2026,
            1
        );
        var k2 = CalendarScheduleCacheKey.Create(
            userA,
            ScheduleEventSource.Google,
            "c2",
            "UTC",
            2026,
            2
        );
        var k3 = CalendarScheduleCacheKey.Create(
            userA,
            ScheduleEventSource.Google,
            "c3",
            "UTC",
            2026,
            3
        );
        clock.Advance(Duration.FromSeconds(1));
        await cache.SetAsync(k1, [], null, true);
        clock.Advance(Duration.FromSeconds(1));
        await cache.SetAsync(k2, [], null, true);
        clock.Advance(Duration.FromSeconds(1));
        await cache.SetAsync(k3, [], null, true);

        // Oldest entry (keyOtherUser) should have been evicted
        Assert.Null(await cache.GetFreshAsync(keyOtherUser));
        Assert.NotNull(await cache.GetFreshAsync(k3));
    }

    [Fact]
    public async Task SubscribedFeedCache_Supports304RevalidationSingleFlightAndByteEviction()
    {
        var clock = new MutableClock(Instant.FromUtc(2026, 12, 14, 10, 0));
        var cache = new SubscribedFeedCache(clock) { MaxEntries = 10, MaxTotalBytes = 1024 };
        var subId = Guid.NewGuid();
        const string feedUrl = "https://example.com/cal.ics";
        const string icsBody = "BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR";

        var fetchCount = 0;
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        // Two concurrent calls should coalesce into a single fetch
        var t1 = cache.GetOrFetchAsync(subId, feedUrl, bypassCache: false, async (_, _) =>
        {
            Interlocked.Increment(ref fetchCount);
            await gate.Task;
            return new SubscribedFeedFetchOutcome(
                icsBody,
                "\"v1\"",
                "Mon, 14 Dec 2026 10:00:00 GMT",
                false,
                null
            );
        });
        var t2 = cache.GetOrFetchAsync(subId, feedUrl, bypassCache: false, (_, _) =>
        {
            Interlocked.Increment(ref fetchCount);
            return Task.FromResult(
                new SubscribedFeedFetchOutcome(icsBody, "\"v1\"", null, false, null)
            );
        });

        gate.SetResult();
        var results = await Task.WhenAll(t1, t2);
        Assert.Equal(1, fetchCount);
        Assert.All(results, r => Assert.Equal(icsBody, r.Content));

        // Subsequent call within TTL hits cache without calling fetcher
        var cached = await cache.GetOrFetchAsync(subId, feedUrl, bypassCache: false, (_, _) =>
        {
            Interlocked.Increment(ref fetchCount);
            throw new InvalidOperationException("Should not have fetched");
        });
        Assert.Equal(1, fetchCount);
        Assert.Equal(icsBody, cached.Content);

        // After TTL expires, fetcher receives stale validators and 304 reuses body + refreshes expiry
        clock.Advance(Duration.FromMinutes(6));
        string? seenEtag = null;
        var revalidated = await cache.GetOrFetchAsync(
            subId,
            feedUrl,
            bypassCache: false,
            (stale, _) =>
            {
                Interlocked.Increment(ref fetchCount);
                seenEtag = stale?.ETag;
                return Task.FromResult(
                    new SubscribedFeedFetchOutcome(
                        null,
                        "\"v1\"",
                        null,
                        NotModified: true,
                        ErrorMessage: null
                    )
                );
            }
        );
        Assert.Equal(2, fetchCount);
        Assert.Equal("\"v1\"", seenEtag);
        Assert.True(revalidated.NotModified);
        Assert.Equal(icsBody, revalidated.Content);

        // Byte-budget eviction: adding a larger entry pushes out the older entry
        var subId2 = Guid.NewGuid();
        var bigBody = new string('A', 480); // 960 bytes UTF-16 -> exceeds 1024 combined with first entry
        await cache.SetAsync(subId2, "https://example.com/big.ics", bigBody, null, null);
        Assert.Null(await cache.GetFreshAsync(subId, feedUrl));
        Assert.NotNull(await cache.GetFreshAsync(subId2, "https://example.com/big.ics"));
    }

    [Fact]
    public async Task FetchOrReadCachedEvents_ReusesMonthBucketsAcrossWeeks_DeduplicatesCrossMonth_AndFallsBackOnPartialFailure()
    {
        var clock = new MutableClock(Instant.FromUtc(2026, 12, 14, 10, 0));
        var scheduleCache = new CalendarScheduleCache(clock);
        var userId = Guid.NewGuid();

        var workCal = new MonitoredCalendar
        {
            Id = Guid.NewGuid(),
            GoogleCalendarId = "work@example.com",
            Summary = "Work",
            IsEnabled = true,
        };
        var flakyCal = new MonitoredCalendar
        {
            Id = Guid.NewGuid(),
            GoogleCalendarId = "flaky@example.com",
            Summary = "Flaky",
            IsEnabled = true,
        };

        var failFlaky = false;
        var provider = new StubCalendarProvider(
            (_, _, requests, _) =>
            {
                var dict = new Dictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>();
                foreach (var req in requests)
                {
                    var key = new CalendarBucketFetchKey(req.Calendar.GoogleCalendarId, req.Bucket);
                    if (req.Calendar.GoogleCalendarId == "flaky@example.com" && failFlaky)
                    {
                        dict[key] = new CalendarBucketEventsResult(
                            [],
                            "Could not load Google calendar \"Flaky\"."
                        );
                        continue;
                    }

                    var events = new List<CalendarEventSnapshot>();
                    if (req.Calendar.GoogleCalendarId == "work@example.com")
                    {
                        // Multi-day event spanning Dec 31 -> Jan 2 appears in both Dec and Jan buckets
                        var crossYearStart = Instant.FromUtc(2026, 12, 31, 22, 0);
                        var crossYearEnd = Instant.FromUtc(2027, 1, 2, 10, 0);
                        if (crossYearStart < req.Bucket.End && req.Bucket.Start < crossYearEnd)
                        {
                            events.Add(
                                new CalendarEventSnapshot(
                                    "new-year-trip",
                                    "New Year Trip",
                                    null,
                                    null,
                                    crossYearStart,
                                    crossYearEnd,
                                    false,
                                    ScheduleEventSource.Google,
                                    workCal.GoogleCalendarId,
                                    workCal.Summary
                                )
                            );
                        }

                        // Mid-December week 1 and week 2 events
                        var w1Start = Instant.FromUtc(2026, 12, 14, 9, 0);
                        var w1End = Instant.FromUtc(2026, 12, 14, 10, 0);
                        if (w1Start < req.Bucket.End && req.Bucket.Start < w1End)
                        {
                            events.Add(
                                new CalendarEventSnapshot(
                                    "w1",
                                    "Week 1 Event",
                                    null,
                                    null,
                                    w1Start,
                                    w1End,
                                    false,
                                    ScheduleEventSource.Google,
                                    workCal.GoogleCalendarId,
                                    workCal.Summary
                                )
                            );
                        }

                        var w2Start = Instant.FromUtc(2026, 12, 22, 14, 0);
                        var w2End = Instant.FromUtc(2026, 12, 22, 15, 0);
                        if (w2Start < req.Bucket.End && req.Bucket.Start < w2End)
                        {
                            events.Add(
                                new CalendarEventSnapshot(
                                    "w2",
                                    "Week 2 Event",
                                    null,
                                    null,
                                    w2Start,
                                    w2End,
                                    false,
                                    ScheduleEventSource.Google,
                                    workCal.GoogleCalendarId,
                                    workCal.Summary
                                )
                            );
                        }
                    }
                    else
                    {
                        var fStart = Instant.FromUtc(2026, 12, 15, 11, 0);
                        var fEnd = Instant.FromUtc(2026, 12, 15, 12, 0);
                        if (fStart < req.Bucket.End && req.Bucket.Start < fEnd)
                        {
                            events.Add(
                                new CalendarEventSnapshot(
                                    "flaky-ev",
                                    "Flaky Event",
                                    null,
                                    null,
                                    fStart,
                                    fEnd,
                                    false,
                                    ScheduleEventSource.Google,
                                    flakyCal.GoogleCalendarId,
                                    flakyCal.Summary
                                )
                            );
                        }
                    }

                    dict[key] = new CalendarBucketEventsResult(events, null);
                }

                return Task.FromResult<
                    IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
                >(dict);
            }
        );

        var subService = new StubSubscribedCalendarService(
            (_, _, _, _, _) =>
                Task.FromResult<
                    IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
                >(new Dictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>())
        );

        var service = new CalendarScheduleService(null!, provider, subService, scheduleCache);
        var monitored = new List<MonitoredCalendar> { workCal, flakyCal };

        // 1. Fetch Week 1 in December -> populates December bucket for both calendars
        var week1 = new Interval(
            Instant.FromUtc(2026, 12, 13, 0, 0),
            Instant.FromUtc(2026, 12, 22, 0, 0)
        );
        var (w1Events, w1Warnings) = await service.FetchOrReadCachedEventsAsync(
            userId,
            week1,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: false,
            CancellationToken.None
        );
        Assert.Empty(w1Warnings);
        Assert.Equal(2, w1Events.Count); // Week 1 Event + Flaky Event
        Assert.Equal(1, provider.CallCount);

        // 2. Move to Week 2 in December -> 100% cache hit, ZERO provider calls!
        var week2 = new Interval(
            Instant.FromUtc(2026, 12, 20, 0, 0),
            Instant.FromUtc(2026, 12, 29, 0, 0)
        );
        var (w2Events, w2Warnings) = await service.FetchOrReadCachedEventsAsync(
            userId,
            week2,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: false,
            CancellationToken.None
        );
        Assert.Empty(w2Warnings);
        Assert.Single(w2Events, e => e.EventId == "w2");
        Assert.Equal(1, provider.CallCount);

        // 3. Cross month boundary (Dec 27 - Jan 5) -> Dec is cached, only Jan is fetched, and cross-year event is deduplicated!
        var crossWeek = new Interval(
            Instant.FromUtc(2026, 12, 27, 0, 0),
            Instant.FromUtc(2027, 1, 5, 0, 0)
        );
        var (crossEvents, _) = await service.FetchOrReadCachedEventsAsync(
            userId,
            crossWeek,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: false,
            CancellationToken.None
        );
        Assert.Equal(2, provider.CallCount);
        Assert.Single(crossEvents, e => e.EventId == "new-year-trip");

        // 4. Advance past 5m TTL, break Flaky calendar -> Work caches fresh, Flaky returns last-known event alongside warning!
        clock.Advance(Duration.FromMinutes(6));
        failFlaky = true;
        var (degradedEvents, degradedWarnings) = await service.FetchOrReadCachedEventsAsync(
            userId,
            week1,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: false,
            CancellationToken.None
        );
        Assert.Single(degradedWarnings);
        Assert.Contains(degradedEvents, e => e.EventId == "w1");
        Assert.Contains(degradedEvents, e => e.EventId == "flaky-ev"); // Stale fallback preserved!
        Assert.Equal(3, provider.CallCount);

        // 5. Navigating within 45s negative-cache window does NOT re-hit provider even though there was a warning
        clock.Advance(Duration.FromSeconds(15));
        var (cachedDegraded, cachedWarnings) = await service.FetchOrReadCachedEventsAsync(
            userId,
            week1,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: false,
            CancellationToken.None
        );
        Assert.Single(cachedWarnings);
        Assert.Contains(cachedDegraded, e => e.EventId == "flaky-ev");
        Assert.Equal(3, provider.CallCount);

        // 6. Manual Refresh (bypassCache=true) retries immediately and recovers once Flaky is healthy again
        failFlaky = false;
        var (recoveredEvents, recoveredWarnings) = await service.FetchOrReadCachedEventsAsync(
            userId,
            week1,
            "UTC",
            monitored,
            [],
            [],
            bypassCache: true,
            CancellationToken.None
        );
        Assert.Empty(recoveredWarnings);
        Assert.Contains(recoveredEvents, e => e.EventId == "flaky-ev");
        Assert.Equal(4, provider.CallCount);
    }

    [Fact]
    public async Task FetchOrReadCachedEvents_CoalescesConcurrentRequestsForSameUncachedMonth()
    {
        var clock = new MutableClock(Instant.FromUtc(2026, 12, 14, 10, 0));
        var scheduleCache = new CalendarScheduleCache(clock);
        var userId = Guid.NewGuid();
        var cal = new MonitoredCalendar
        {
            Id = Guid.NewGuid(),
            GoogleCalendarId = "primary",
            Summary = "Primary",
            IsEnabled = true,
        };

        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var provider = new StubCalendarProvider(
            async (_, _, requests, _) =>
            {
                await gate.Task;
                return requests.ToDictionary(
                    r => new CalendarBucketFetchKey(r.Calendar.GoogleCalendarId, r.Bucket),
                    _ => new CalendarBucketEventsResult([], null)
                );
            }
        );
        var subService = new StubSubscribedCalendarService(
            (_, _, _, _, _) =>
                Task.FromResult<
                    IReadOnlyDictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>
                >(new Dictionary<CalendarBucketFetchKey, CalendarBucketEventsResult>())
        );

        var service = new CalendarScheduleService(null!, provider, subService, scheduleCache);
        var week1 = new Interval(
            Instant.FromUtc(2026, 12, 7, 0, 0),
            Instant.FromUtc(2026, 12, 16, 0, 0)
        );
        var week2 = new Interval(
            Instant.FromUtc(2026, 12, 14, 0, 0),
            Instant.FromUtc(2026, 12, 23, 0, 0)
        );

        var t1 = service.FetchOrReadCachedEventsAsync(
            userId,
            week1,
            "UTC",
            [cal],
            [],
            [],
            false,
            CancellationToken.None
        );
        var t2 = service.FetchOrReadCachedEventsAsync(
            userId,
            week2,
            "UTC",
            [cal],
            [],
            [],
            false,
            CancellationToken.None
        );

        gate.SetResult();
        await Task.WhenAll(t1, t2);

        Assert.Equal(1, provider.CallCount);
    }

    [Fact]
    public async Task SubscribedCalendarService_FetchesFeedOnceAcrossMultipleBuckets_AndRevalidatesWith304()
    {
        const string ics = """
            BEGIN:VCALENDAR
            VERSION:2.0
            PRODID:-//Test//Test//EN
            BEGIN:VEVENT
            UID:dec-ev
            DTSTART:20261220T100000Z
            DTEND:20261220T110000Z
            SUMMARY:Dec Event
            END:VEVENT
            BEGIN:VEVENT
            UID:jan-ev
            DTSTART:20270105T100000Z
            DTEND:20270105T110000Z
            SUMMARY:Jan Event
            END:VEVENT
            END:VCALENDAR
            """;

        var clock = new MutableClock(Instant.FromUtc(2026, 12, 14, 10, 0));
        var feedCache = new SubscribedFeedCache(clock);
        var handler = new StubHttpMessageHandler(
            (req, _) =>
            {
                if (
                    req.Headers.TryGetValues("If-None-Match", out var etags)
                    && etags.Contains("\"etag-1\"")
                )
                {
                    var notMod = new HttpResponseMessage(HttpStatusCode.NotModified);
                    notMod.Headers.ETag = new EntityTagHeaderValue("\"etag-1\"");
                    return Task.FromResult(notMod);
                }

                var ok = new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(ics, Encoding.UTF8, "text/calendar"),
                };
                ok.Headers.ETag = new EntityTagHeaderValue("\"etag-1\"");
                return Task.FromResult(ok);
            }
        );

        using var httpClient = new HttpClient(handler);
        var subService = new SubscribedCalendarService(
            null!,
            httpClient,
            feedCache,
            Microsoft.Extensions.Options.Options.Create(
                new MeetMeshOptions { AllowPrivateCalendarFeeds = true }
            ),
            clock,
            NullLogger<SubscribedCalendarService>.Instance
        );

        var sub = new SubscribedCalendar
        {
            Id = Guid.NewGuid(),
            UserId = Guid.NewGuid(),
            Name = "Team Feed",
            FeedUrl = "http://127.0.0.1/team.ics",
            IsEnabled = true,
        };

        var decBucket = new Interval(
            Instant.FromUtc(2026, 12, 1, 0, 0),
            Instant.FromUtc(2027, 1, 1, 0, 0)
        );
        var janBucket = new Interval(
            Instant.FromUtc(2027, 1, 1, 0, 0),
            Instant.FromUtc(2027, 2, 1, 0, 0)
        );

        // Requesting both Dec and Jan downloads the .ics HTTP feed only ONCE
        var first = await subService.GetCalendarEventsAsync(
            sub.UserId,
            "UTC",
            [
                new SubscribedCalendarBucketRequest(sub, decBucket),
                new SubscribedCalendarBucketRequest(sub, janBucket),
            ],
            bypassFeedCache: false
        );

        Assert.Equal(1, handler.RequestCount);
        Assert.Single(
            first[new CalendarBucketFetchKey(sub.Id.ToString("D"), decBucket)].Events,
            e => e.Summary == "Dec Event"
        );
        Assert.Single(
            first[new CalendarBucketFetchKey(sub.Id.ToString("D"), janBucket)].Events,
            e => e.Summary == "Jan Event"
        );

        // Manual refresh sends If-None-Match and handles 304 Not Modified without losing events
        var refreshed = await subService.GetCalendarEventsAsync(
            sub.UserId,
            "UTC",
            [new SubscribedCalendarBucketRequest(sub, decBucket)],
            bypassFeedCache: true
        );

        Assert.Equal(2, handler.RequestCount);
        Assert.Equal("\"etag-1\"", handler.SeenIfNoneMatch[1]);
        Assert.Single(
            refreshed[new CalendarBucketFetchKey(sub.Id.ToString("D"), decBucket)].Events,
            e => e.Summary == "Dec Event"
        );
    }
}
