using System.Net;
using MeetMesh.Core.Options;
using MeetMesh.Core.Security;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.Playwright;

namespace MeetMesh.SyncWorker.Connectors;

public sealed record PlaywrightPoolHealthSnapshot(
    bool IsDisposed,
    bool IsBrowserConnected,
    int ActiveContexts,
    int MaxConcurrentContexts,
    bool IsChromiumInstalled
);

public interface IPlaywrightBrowserPool : IAsyncDisposable
{
    PlaywrightPoolHealthSnapshot GetHealthSnapshot();

    Task<TResult> ExecuteInIsolatedContextAsync<TResult>(
        Func<IBrowserContext, Task<TResult>> action,
        CancellationToken ct = default
    );
}

public sealed class PlaywrightBrowserPool : IPlaywrightBrowserPool
{
    private const int RecycleAfterContexts = 50;

    private readonly int _maxConcurrent;
    private readonly SemaphoreSlim _concurrencyGate;
    private readonly SemaphoreSlim _initLock = new(1, 1);
    private readonly ILogger<PlaywrightBrowserPool> _logger;

    private IPlaywright? _playwright;
    private IBrowser? _browser;
    private int _contextsSinceLaunch;
    private int _activeContexts;
    private int _disposed;
    private int _chromiumInstalled;

    public PlaywrightBrowserPool(
        IOptions<MeetMeshOptions> options,
        ILogger<PlaywrightBrowserPool> logger
    )
    {
        _logger = logger;
        _maxConcurrent = Math.Clamp(options.Value.MaxConcurrentBrowserJobs, 1, 8);
        _concurrencyGate = new SemaphoreSlim(_maxConcurrent, _maxConcurrent);
    }

    public PlaywrightPoolHealthSnapshot GetHealthSnapshot()
    {
        var isDisposed = Volatile.Read(ref _disposed) != 0;
        var isConnected = !isDisposed && Volatile.Read(ref _browser) is { IsConnected: true };
        var active = Volatile.Read(ref _activeContexts);

        var isInstalled = isConnected || Volatile.Read(ref _chromiumInstalled) == 1;
        if (!isInstalled && !isDisposed && IsChromiumExecutablePresent())
        {
            Interlocked.Exchange(ref _chromiumInstalled, 1);
            isInstalled = true;
        }

        return new PlaywrightPoolHealthSnapshot(
            IsDisposed: isDisposed,
            IsBrowserConnected: isConnected,
            ActiveContexts: active,
            MaxConcurrentContexts: _maxConcurrent,
            IsChromiumInstalled: isInstalled
        );
    }

    private static bool IsChromiumExecutablePresent()
    {
        var configuredPath = Environment.GetEnvironmentVariable("PLAYWRIGHT_BROWSERS_PATH");
        if (
            !string.IsNullOrWhiteSpace(configuredPath)
            && !string.Equals(configuredPath, "0", StringComparison.Ordinal)
        )
        {
            return HasChromiumInstallationInDirectory(configuredPath);
        }

        foreach (var candidate in GetDefaultBrowserCacheDirectories())
        {
            if (HasChromiumInstallationInDirectory(candidate))
            {
                return true;
            }
        }

        return false;
    }

    internal static bool HasChromiumInstallationInDirectory(string? directory)
    {
        if (string.IsNullOrWhiteSpace(directory) || !Directory.Exists(directory))
        {
            return false;
        }

        try
        {
            return Directory.EnumerateDirectories(directory, "chromium-*").Any()
                || Directory.EnumerateDirectories(directory, "chromium_headless_shell-*").Any();
        }
        catch (Exception)
        {
            return false;
        }
    }

    private static IEnumerable<string> GetDefaultBrowserCacheDirectories()
    {
        if (OperatingSystem.IsWindows())
        {
            var localAppData = Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData
            );
            if (!string.IsNullOrWhiteSpace(localAppData))
            {
                yield return Path.Combine(localAppData, "ms-playwright");
            }
            yield break;
        }

        if (OperatingSystem.IsMacOS())
        {
            var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (!string.IsNullOrWhiteSpace(home))
            {
                yield return Path.Combine(home, "Library", "Caches", "ms-playwright");
            }
            yield break;
        }

        var xdgCache = Environment.GetEnvironmentVariable("XDG_CACHE_HOME");
        if (!string.IsNullOrWhiteSpace(xdgCache))
        {
            yield return Path.Combine(xdgCache, "ms-playwright");
        }

        var userHome = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (!string.IsNullOrWhiteSpace(userHome))
        {
            yield return Path.Combine(userHome, ".cache", "ms-playwright");
        }
    }

    public async Task<TResult> ExecuteInIsolatedContextAsync<TResult>(
        Func<IBrowserContext, Task<TResult>> action,
        CancellationToken ct = default
    )
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);

        await _concurrencyGate.WaitAsync(ct);
        Interlocked.Increment(ref _activeContexts);
        try
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);

            var browser = await EnsureBrowserAsync(ct);
            await using var context = await browser.NewContextAsync(
                new BrowserNewContextOptions
                {
                    Locale = "nl-NL",
                    ViewportSize = new ViewportSize { Width = 1280, Height = 900 },
                    UserAgent =
                        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
                }
            );

            context.SetDefaultTimeout(20_000);
            context.SetDefaultNavigationTimeout(30_000);

            // Prevent Playwright pages/subresources from pivoting to internal/non-HTTPS network resources
            await context.RouteAsync("**/*", HandleRouteGuardAsync);

            // Propagate cooperative cancellation to Playwright operations that don't take CancellationToken
            using var cancelReg = ct.Register(() => _ = CloseContextQuietlyAsync(context));

            var result = await action(context);
            ct.ThrowIfCancellationRequested();
            return result;
        }
        finally
        {
            var remaining = Interlocked.Decrement(ref _activeContexts);
            var used = Interlocked.Increment(ref _contextsSinceLaunch);
            if (remaining == 0 && used >= RecycleAfterContexts && Volatile.Read(ref _disposed) == 0)
            {
                await TryRecycleBrowserWhenIdleAsync();
            }

            _concurrencyGate.Release();
        }
    }

    internal static bool IsAllowedBrowserRequestUrl(string rawUrl)
    {
        if (!Uri.TryCreate(rawUrl, UriKind.Absolute, out var uri))
        {
            return false;
        }

        // Allow harmless in-page data/blob/about URLs used by browser rendering
        if (uri.Scheme is "data" or "blob" or "about")
        {
            return true;
        }

        if (uri.Scheme != Uri.UriSchemeHttps)
        {
            return false;
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            return false;
        }

        var host = uri.DnsSafeHost.TrimEnd('.');
        if (
            string.IsNullOrWhiteSpace(host)
            || uri.IsLoopback
            || string.Equals(host, "localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            || host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase)
        )
        {
            return false;
        }

        if (IPAddress.TryParse(host, out var ip) && OutboundUrlValidator.IsRestrictedAddress(ip))
        {
            return false;
        }

        return true;
    }

    private static Task HandleRouteGuardAsync(IRoute route)
    {
        if (!IsAllowedBrowserRequestUrl(route.Request.Url))
        {
            return route.AbortAsync("blockedbyclient");
        }

        return route.ContinueAsync();
    }

    private async Task<IBrowser> EnsureBrowserAsync(CancellationToken ct)
    {
        var current = Volatile.Read(ref _browser);
        if (current is { IsConnected: true })
        {
            return current;
        }

        await _initLock.WaitAsync(ct);
        try
        {
            ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);

            if (_browser is { IsConnected: true })
            {
                return _browser;
            }

            if (_browser is not null)
            {
                try
                {
                    await _browser.DisposeAsync();
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(
                        ex,
                        "Error disposing crashed Chromium instance; launching replacement."
                    );
                }
                finally
                {
                    _browser = null;
                }
            }

            _playwright ??= await Playwright.CreateAsync();
            _logger.LogInformation(
                "Launching headless Chromium instance for MeetMesh Playwright pool..."
            );
            var launched = await _playwright.Chromium.LaunchAsync(
                new BrowserTypeLaunchOptions
                {
                    Headless = true,
                    Args =
                    [
                        "--no-sandbox",
                        "--disable-setuid-sandbox",
                        "--disable-dev-shm-usage",
                        "--disable-gpu",
                    ],
                }
            );

            Volatile.Write(ref _browser, launched);
            Interlocked.Exchange(ref _contextsSinceLaunch, 0);
            return launched;
        }
        finally
        {
            _initLock.Release();
        }
    }

    private async Task TryRecycleBrowserWhenIdleAsync()
    {
        if (!await _initLock.WaitAsync(0))
        {
            return;
        }

        try
        {
            if (Volatile.Read(ref _activeContexts) == 0 && _browser is not null)
            {
                _logger.LogInformation(
                    "Recycling idle Chromium instance after {Count} contexts to reclaim memory.",
                    _contextsSinceLaunch
                );
                try
                {
                    await _browser.DisposeAsync();
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Error disposing Chromium during scheduled recycle.");
                }
                finally
                {
                    Volatile.Write(ref _browser, null);
                    Interlocked.Exchange(ref _contextsSinceLaunch, 0);
                }
            }
        }
        finally
        {
            _initLock.Release();
        }
    }

    private static async Task CloseContextQuietlyAsync(IBrowserContext context)
    {
        try
        {
            await context.CloseAsync();
        }
        catch
        {
            // Ignore disposal races on cancellation
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        await _initLock.WaitAsync();
        try
        {
            if (_browser is not null)
            {
                try
                {
                    await _browser.DisposeAsync();
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Error disposing Chromium during pool shutdown.");
                }
                finally
                {
                    Volatile.Write(ref _browser, null);
                }
            }

            _playwright?.Dispose();
            _playwright = null;
        }
        finally
        {
            _initLock.Release();
        }

        // Only dispose semaphores if no contexts are still draining; otherwise let GC reclaim them safely
        if (Volatile.Read(ref _activeContexts) == 0)
        {
            _concurrencyGate.Dispose();
            _initLock.Dispose();
        }
    }
}
