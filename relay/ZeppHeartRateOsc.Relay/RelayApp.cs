using System.Diagnostics;
using System.Diagnostics.CodeAnalysis;
using System.Net.Sockets;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace ZeppHeartRateOsc.Relay;

/// <summary>Receives heart rates over HTTP and forwards them as OSC.</summary>
internal static class RelayApp
{
    /// <summary>OSC address of the avatar parameter.</summary>
    public const string OscAddress = "/avatar/parameters/HR";

    /// <summary>File name of the watch records, next to the relay.</summary>
    public const string LogFileName = "watch-records.log";

    /// <summary>Builds the web application.</summary>
    /// <param name="port">HTTP port to listen on, on all interfaces.</param>
    /// <param name="oscHost">OSC destination host.</param>
    /// <param name="oscPort">OSC destination port.</param>
    /// <param name="silence">How long without a reading before 0 is sent; 150 seconds if omitted.</param>
    /// <param name="vrchat">Whether VRChat is running; looks for its process on this PC if omitted.</param>
    /// <param name="lostAfter">How long without any message from the watch before it counts as lost; 25 minutes if omitted.</param>
    /// <param name="alert">Told once when the watch is lost and once when it is back.</param>
    /// <returns>The application, not yet started.</returns>
    [SuppressMessage("Maintainability", "CA1506:Avoid excessive class coupling", Justification = "This method wires up the whole server.")]
    public static WebApplication Create(int port, string oscHost, int oscPort, TimeSpan? silence = null, Func<bool>? vrchat = null, TimeSpan? lostAfter = null, Func<string, Task>? alert = null)
    {
        WebApplicationBuilder builder = WebApplication.CreateSlimBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.ListenAnyIP(port);
            kestrel.Limits.MaxRequestBodySize = 1024;
        });

        WebApplication app = builder.Build();
        var udp = new UdpClient(AddressFamily.InterNetwork);

        // The avatar keeps the last value it got, so send 0 once when readings stop arriving.
        TimeSpan timeout = silence ?? TimeSpan.FromSeconds(150);
        var idle = new Timer(_ => SendZero(udp, oscHost, oscPort));
        app.Lifetime.ApplicationStopping.Register(idle.Dispose);
        app.Lifetime.ApplicationStopped.Register(udp.Dispose);
        Reading? last = null;

        // Without VRChat the watch reports only every 10 minutes, so it takes much longer to call it lost.
        TimeSpan patience = lostAfter ?? TimeSpan.FromMinutes(25);
        var isLost = false;
        void Tell(string message)
        {
            Log(message);
            _ = alert?.Invoke(message);
        }

        var watchdog = new Timer(_ =>
        {
            isLost = true;
            Tell($"ALERT: nothing from the watch for {patience.TotalMinutes:0.##} minutes");
        });
        app.Lifetime.ApplicationStarted.Register(() => watchdog.Change(patience, Timeout.InfiniteTimeSpan));
        app.Lifetime.ApplicationStopping.Register(watchdog.Dispose);
        void Contact()
        {
            watchdog.Change(patience, Timeout.InfiniteTimeSpan);
            if (isLost)
            {
                isLost = false;
                Tell("RECOVERED: the watch is sending again");
            }
        }

        // The watch only keeps sending while this says so. VRChat on another PC cannot be seen, so it counts as running.
        Func<bool> running = vrchat ?? (() => oscHost is not ("127.0.0.1" or "localhost") || IsProcessRunning("VRChat"));
        bool? seen = null;
        bool VrChat()
        {
            var now = running();
            if (now != seen)
            {
                Log(now ? "VRChat is running: the watch is asked to send" : "VRChat is not running: the watch is asked to pause");
                seen = now;
            }

            return now;
        }

        app.MapGet("/health", (HttpContext context, long? run, long? missed, long? battery, string? diag) =>
        {
            // A check without `run` is the connection test on the phone, not the watch
            if (run is not null)
            {
                // The person stopped the watch: no alert until it reports again.
                if (diag?.EndsWith("end=stop", StringComparison.Ordinal) == true)
                {
                    watchdog.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
                    isLost = false;
                }
                else
                {
                    Contact();
                }
            }

            Log($"health check from {context.Connection.RemoteIpAddress}{Source(run, missed, battery)}{Diag(diag)}");
            return Results.Json(new { ok = true, vrchat = VrChat(), last });
        });

        app.MapPost("/hr", async (HttpRequest request) =>
        {
            // Only JSON is accepted, so that other web sites cannot post with a "simple" browser request.
            if (request.ContentType?.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) != true)
            {
                return Error(415, "content-type must be application/json");
            }

            int hr;
            long? ts = null;
            long? run = null;
            long? missed = null;
            long? battery = null;
            string? diag = null;
            try
            {
                using JsonDocument body = await JsonDocument.ParseAsync(request.Body).ConfigureAwait(false);
                JsonElement root = body.RootElement;
                if (root.ValueKind != JsonValueKind.Object
                    || !root.TryGetProperty("hr", out JsonElement value)
                    || value.ValueKind != JsonValueKind.Number
                    || !IsHeartRate(value.GetDouble()))
                {
                    Log("rejected: hr is missing or out of range");
                    return Error(400, "hr must be an integer from 1 to 254");
                }

                hr = (int)root.GetProperty("hr").GetDouble();
                ts = Integer(root, "ts");
                run = Integer(root, "run");
                missed = Integer(root, "missed");
                battery = Integer(root, "battery");
                diag = root.TryGetProperty("diag", out JsonElement text) && text.ValueKind == JsonValueKind.String ? text.GetString() : null;
            }
            catch (JsonException)
            {
                Log("rejected: invalid JSON");
                return Error(400, "hr must be an integer from 1 to 254");
            }

            try
            {
                var packet = Osc.EncodeInt(OscAddress, hr);
                await udp.SendAsync(packet, oscHost, oscPort).ConfigureAwait(false);
            }
            catch (SocketException exception)
            {
                Log($"OSC send failed: {exception.Message}");
                return Error(502, "osc send failed");
            }

            idle.Change(timeout, Timeout.InfiniteTimeSpan);
            Contact();
            last = new Reading(hr, ts, DateTimeOffset.UtcNow, battery);
            Log($"hr={hr} ts={ts?.ToString() ?? "-"}{Source(run, missed, battery)}{Diag(diag)}");
            return Results.Json(new { ok = true, vrchat = VrChat() });
        });

        app.MapPost("/log", SaveLogAsync);

        return app;
    }

    /// <summary>Writes a timestamped line to standard output.</summary>
    /// <param name="message">Text to write.</param>
    public static void Log(string message) =>
        Console.WriteLine($"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}");

    /// <summary>Formats the diagnostics text of the watch for a log line.</summary>
    /// <param name="diag">Text from the request; logged only if it is at most 120 ASCII letters, digits, spaces, <c>=</c> and <c>-</c>.</param>
    /// <returns>Text to append to a log line; empty for anything else.</returns>
    private static string Diag(string? diag) =>
        diag is { Length: > 0 and <= 120 } && diag.All(c => char.IsAsciiLetterOrDigit(c) || c is ' ' or '=' or '-')
            ? $" {diag}"
            : string.Empty;

    /// <summary>Looks for a process on this PC.</summary>
    /// <param name="name">Process name without the extension.</param>
    /// <returns><see langword="true"/> if at least one is running.</returns>
    private static bool IsProcessRunning(string name)
    {
        Process[] found = Process.GetProcessesByName(name);
        Array.ForEach(found, process => process.Dispose());
        return found.Length > 0;
    }

    /// <summary>Reads an optional integer property; anything else is ignored.</summary>
    /// <param name="root">JSON object of the request.</param>
    /// <param name="name">Property name.</param>
    /// <returns>The value, or <see langword="null"/>.</returns>
    private static long? Integer(JsonElement root, string name) =>
        root.TryGetProperty(name, out JsonElement value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt64(out var number)
            ? number
            : null;

    /// <summary>Describes which run of the watch service a request came from.</summary>
    /// <param name="run">Start time of the run in Unix milliseconds.</param>
    /// <param name="missed">Minutes without a message from that run before this one.</param>
    /// <param name="battery">Battery level of the watch in percent.</param>
    /// <returns>Text to append to a log line; empty for what the request did not say.</returns>
    private static string Source(long? run, long? missed, long? battery)
    {
        var started = run is >= 0 and <= 253_402_300_799_999
            ? $" run={DateTimeOffset.FromUnixTimeMilliseconds(run.Value).ToLocalTime():HH:mm:ss}"
            : string.Empty;
        var silent = missed is null ? started : $"{started} missed={missed}";
        return battery is null ? silent : $"{silent} battery={battery}";
    }

    /// <summary>Saves the debug records of the mini program to a text file.</summary>
    /// <param name="request">Request with a JSON body of the form <c>{"log": "..."}</c>.</param>
    /// <returns>The response.</returns>
    private static async Task<IResult> SaveLogAsync(HttpRequest request)
    {
        if (request.ContentType?.StartsWith("application/json", StringComparison.OrdinalIgnoreCase) != true)
        {
            return Error(415, "content-type must be application/json");
        }

        // A day of records is far larger than a reading.
        request.HttpContext.Features.GetRequiredFeature<IHttpMaxRequestBodySizeFeature>().MaxRequestBodySize = 2 * 1024 * 1024;
        try
        {
            using JsonDocument body = await JsonDocument.ParseAsync(request.Body).ConfigureAwait(false);
            if (body.RootElement.ValueKind != JsonValueKind.Object
                || !body.RootElement.TryGetProperty("log", out JsonElement text)
                || text.ValueKind != JsonValueKind.String)
            {
                return Error(400, "log must be a string");
            }

            // The name is fixed, so a request can only replace this one file.
            var path = Path.Combine(AppContext.BaseDirectory, LogFileName);
            await File.WriteAllTextAsync(path, text.GetString()).ConfigureAwait(false);
            Log($"watch records saved to {path}");
            return Results.Json(new { ok = true });
        }
        catch (JsonException)
        {
            return Error(400, "log must be a string");
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            Log($"cannot save the watch records: {exception.Message}");
            return Error(500, "cannot save the records");
        }
    }

    /// <summary>Sends a heart rate of 0, meaning that there is no current reading.</summary>
    /// <param name="udp">OSC socket.</param>
    /// <param name="oscHost">OSC destination host.</param>
    /// <param name="oscPort">OSC destination port.</param>
    private static void SendZero(UdpClient udp, string oscHost, int oscPort)
    {
        try
        {
            var packet = Osc.EncodeInt(OscAddress, 0);
            _ = udp.Send(packet, packet.Length, oscHost, oscPort);
            Log("no readings, sent hr=0");
        }
        catch (Exception exception) when (exception is SocketException or ObjectDisposedException)
        {
            Log($"OSC send failed: {exception.Message}");
        }
    }

    /// <summary>Checks that a value is a plausible heart rate.</summary>
    /// <param name="value">Value from the request.</param>
    /// <returns><see langword="true"/> for an integer from 1 to 254.</returns>
    private static bool IsHeartRate(double value) => value is > 0 and < 255 && value == Math.Floor(value);

    /// <summary>Builds a JSON error response.</summary>
    /// <param name="status">HTTP status code.</param>
    /// <param name="error">Error message.</param>
    /// <returns>The response.</returns>
    private static IResult Error(int status, string error) =>
        Results.Json(new { ok = false, error }, statusCode: status);

    /// <summary>The last forwarded reading, shown by the health check.</summary>
    /// <param name="Hr">Heart rate.</param>
    /// <param name="Ts">Send time reported by the phone, in Unix milliseconds.</param>
    /// <param name="ReceivedAt">Time the relay received it.</param>
    /// <param name="Battery">Battery level of the watch in percent, if it was sent.</param>
    private sealed record Reading(int Hr, long? Ts, DateTimeOffset ReceivedAt, long? Battery);
}
