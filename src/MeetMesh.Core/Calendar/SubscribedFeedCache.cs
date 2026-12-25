using System.Collections.Concurrent;
using NodaTime;

namespace MeetMesh.Core.Calendar;

public sealed record SubscribedFeedCacheEntry(
    string Content,
    string? ETag,
    string? LastModified,
    Instant ExpiresAt,
    int ByteSize
);

public sealed record SubscribedFeedFetchOutcome(
    string? Content,
    string? ETag,
    string? LastModified,
    bool NotModified,
    string? ErrorMessage
);

public interface ISubscribedFeedCache
{
    ValueTask<SubscribedFeedCacheEntry?> GetFreshAsync(
        Guid subscriptionId,
        string feedUrl,
        CancellationToken ct = default
    );

    ValueTask<SubscribedFeedCacheEntry?> GetStaleAsync(
        Guid subscriptionId,
        string feedUrl,
        CancellationToken ct = default
    );

    ValueTask SetAsync(
        Guid subscriptionId,
        string feedUrl,
        string content,
        string? etag,
        string? lastModified,
        CancellationToken ct = default
    );

    ValueTask RefreshExpiryAsync(
        Guid subscriptionId,
        string feedUrl,
        string? etag,
        string? lastModified,
        CancellationToken ct = default
    );

    Task<SubscribedFeedFetchOutcome> GetOrFetchAsync(
        Guid subscriptionId,
        string feedUrl,
        bool bypassCache,
        Func<
            SubscribedFeedCacheEntry?,
            CancellationToken,
            Task<SubscribedFeedFetchOutcome>
        > fetcher,
        CancellationToken ct = default
    );

    ValueTask InvalidateAsync(Guid subscriptionId, CancellationToken ct = default);

    ValueTask InvalidateManyAsync(
        IEnumerable<Guid> subscriptionIds,
        CancellationToken ct = default
    );
}

public sealed class SubscribedFeedCache(IClock clock) : ISubscribedFeedCache
{
    public const int DefaultMaxEntries = 256;
    public const long DefaultMaxTotalBytes = 64L * 1024 * 1024; // 64 MB
    public static readonly Duration DefaultTtl = Duration.FromMinutes(5);

    private readonly record struct FeedCacheKey(Guid SubscriptionId, string FeedUrl);

    private readonly Lock _sync = new();
    private readonly Dictionary<FeedCacheKey, SubscribedFeedCacheEntry> _entries = [];
    private readonly ConcurrentDictionary<
        FeedCacheKey,
        Task<SubscribedFeedFetchOutcome>
    > _inFlight = new();
    private long _totalBytes;

    public int MaxEntries { get; init; } = DefaultMaxEntries;
    public long MaxTotalBytes { get; init; } = DefaultMaxTotalBytes;

    public ValueTask<SubscribedFeedCacheEntry?> GetFreshAsync(
        Guid subscriptionId,
        string feedUrl,
        CancellationToken ct = default
    )
    {
        var key = new FeedCacheKey(subscriptionId, feedUrl);
        var now = clock.GetCurrentInstant();
        lock (_sync)
        {
            if (_entries.TryGetValue(key, out var entry) && entry.ExpiresAt > now)
            {
                return ValueTask.FromResult<SubscribedFeedCacheEntry?>(entry);
            }
        }

        return ValueTask.FromResult<SubscribedFeedCacheEntry?>(null);
    }

    public ValueTask<SubscribedFeedCacheEntry?> GetStaleAsync(
        Guid subscriptionId,
        string feedUrl,
        CancellationToken ct = default
    )
    {
        var key = new FeedCacheKey(subscriptionId, feedUrl);
        lock (_sync)
        {
            return ValueTask.FromResult(_entries.GetValueOrDefault(key));
        }
    }

    public ValueTask SetAsync(
        Guid subscriptionId,
        string feedUrl,
        string content,
        string? etag,
        string? lastModified,
        CancellationToken ct = default
    )
    {
        var key = new FeedCacheKey(subscriptionId, feedUrl);
        var now = clock.GetCurrentInstant();
        var byteSize = checked(content.Length * sizeof(char));
        var entry = new SubscribedFeedCacheEntry(
            content,
            etag,
            lastModified,
            now + DefaultTtl,
            byteSize
        );

        lock (_sync)
        {
            if (_entries.TryGetValue(key, out var existing))
            {
                _totalBytes -= existing.ByteSize;
            }

            if (byteSize <= MaxTotalBytes)
            {
                _entries[key] = entry;
                _totalBytes += byteSize;
                EvictIfNeededLocked(now, protectKey: key);
            }
            else if (existing is not null)
            {
                _entries.Remove(key);
            }
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask RefreshExpiryAsync(
        Guid subscriptionId,
        string feedUrl,
        string? etag,
        string? lastModified,
        CancellationToken ct = default
    )
    {
        var key = new FeedCacheKey(subscriptionId, feedUrl);
        var now = clock.GetCurrentInstant();
        lock (_sync)
        {
            if (_entries.TryGetValue(key, out var existing))
            {
                _entries[key] = existing with
                {
                    ETag = etag ?? existing.ETag,
                    LastModified = lastModified ?? existing.LastModified,
                    ExpiresAt = now + DefaultTtl,
                };
            }
        }

        return ValueTask.CompletedTask;
    }

    public async Task<SubscribedFeedFetchOutcome> GetOrFetchAsync(
        Guid subscriptionId,
        string feedUrl,
        bool bypassCache,
        Func<
            SubscribedFeedCacheEntry?,
            CancellationToken,
            Task<SubscribedFeedFetchOutcome>
        > fetcher,
        CancellationToken ct = default
    )
    {
        var key = new FeedCacheKey(subscriptionId, feedUrl);

        while (true)
        {
            ct.ThrowIfCancellationRequested();

            if (!bypassCache)
            {
                var fresh = await GetFreshAsync(subscriptionId, feedUrl, ct);
                if (fresh is not null)
                {
                    return new SubscribedFeedFetchOutcome(
                        fresh.Content,
                        fresh.ETag,
                        fresh.LastModified,
                        NotModified: false,
                        ErrorMessage: null
                    );
                }

                if (_inFlight.TryGetValue(key, out var existingTask))
                {
                    try
                    {
                        return await existingTask.WaitAsync(ct);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        // The owning caller aborted; retry loop to check cache or claim ownership
                        continue;
                    }
                }
            }

            var tcs = new TaskCompletionSource<SubscribedFeedFetchOutcome>(
                TaskCreationOptions.RunContinuationsAsynchronously
            );
            var ownedTask = tcs.Task;

            if (!bypassCache)
            {
                var racedTask = _inFlight.GetOrAdd(key, ownedTask);
                if (!ReferenceEquals(racedTask, ownedTask))
                {
                    try
                    {
                        return await racedTask.WaitAsync(ct);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        continue;
                    }
                }
            }
            else
            {
                _inFlight[key] = ownedTask;
            }

            try
            {
                var stale = await GetStaleAsync(subscriptionId, feedUrl, ct);
                var outcome = await fetcher(stale, ct);

                SubscribedFeedFetchOutcome finalOutcome;
                if (outcome.NotModified && stale is not null)
                {
                    await RefreshExpiryAsync(
                        subscriptionId,
                        feedUrl,
                        outcome.ETag,
                        outcome.LastModified,
                        CancellationToken.None
                    );
                    finalOutcome = new SubscribedFeedFetchOutcome(
                        stale.Content,
                        outcome.ETag ?? stale.ETag,
                        outcome.LastModified ?? stale.LastModified,
                        NotModified: true,
                        ErrorMessage: null
                    );
                }
                else if (outcome.ErrorMessage is null && outcome.Content is not null)
                {
                    await SetAsync(
                        subscriptionId,
                        feedUrl,
                        outcome.Content,
                        outcome.ETag,
                        outcome.LastModified,
                        CancellationToken.None
                    );
                    finalOutcome = outcome;
                }
                else
                {
                    finalOutcome = outcome;
                }

                tcs.TrySetResult(finalOutcome);
                return finalOutcome;
            }
            catch (OperationCanceledException oce)
            {
                tcs.TrySetCanceled(oce.CancellationToken);
                throw;
            }
            catch (Exception ex)
            {
                tcs.TrySetException(ex);
                throw;
            }
            finally
            {
                _inFlight.TryRemove(
                    new KeyValuePair<FeedCacheKey, Task<SubscribedFeedFetchOutcome>>(key, ownedTask)
                );
            }
        }
    }

    public ValueTask InvalidateAsync(Guid subscriptionId, CancellationToken ct = default)
    {
        lock (_sync)
        {
            var keysToRemove = _entries
                .Keys.Where(k => k.SubscriptionId == subscriptionId)
                .ToList();
            foreach (var key in keysToRemove)
            {
                if (_entries.Remove(key, out var removed))
                {
                    _totalBytes -= removed.ByteSize;
                }
            }
        }

        return ValueTask.CompletedTask;
    }

    public ValueTask InvalidateManyAsync(
        IEnumerable<Guid> subscriptionIds,
        CancellationToken ct = default
    )
    {
        var idSet = subscriptionIds as HashSet<Guid> ?? [.. subscriptionIds];
        if (idSet.Count == 0)
        {
            return ValueTask.CompletedTask;
        }

        lock (_sync)
        {
            var keysToRemove = _entries.Keys.Where(k => idSet.Contains(k.SubscriptionId)).ToList();
            foreach (var key in keysToRemove)
            {
                if (_entries.Remove(key, out var removed))
                {
                    _totalBytes -= removed.ByteSize;
                }
            }
        }

        return ValueTask.CompletedTask;
    }

    private void EvictIfNeededLocked(Instant now, FeedCacheKey protectKey)
    {
        if (_entries.Count <= MaxEntries && _totalBytes <= MaxTotalBytes)
        {
            return;
        }

        // First evict expired entries (oldest first)
        var expired = _entries
            .Where(kv => kv.Key != protectKey && kv.Value.ExpiresAt <= now)
            .OrderBy(kv => kv.Value.ExpiresAt)
            .Select(kv => kv.Key)
            .ToList();

        foreach (var k in expired)
        {
            if (_entries.Count <= MaxEntries && _totalBytes <= MaxTotalBytes)
            {
                return;
            }

            if (_entries.Remove(k, out var removed))
            {
                _totalBytes -= removed.ByteSize;
            }
        }

        if (_entries.Count <= MaxEntries && _totalBytes <= MaxTotalBytes)
        {
            return;
        }

        // Still over budget: evict oldest ExpiresAt entries
        var oldest = _entries
            .Where(kv => kv.Key != protectKey)
            .OrderBy(kv => kv.Value.ExpiresAt)
            .Select(kv => kv.Key)
            .ToList();

        foreach (var k in oldest)
        {
            if (_entries.Count <= MaxEntries && _totalBytes <= MaxTotalBytes)
            {
                return;
            }

            if (_entries.Remove(k, out var removed))
            {
                _totalBytes -= removed.ByteSize;
            }
        }
    }
}
