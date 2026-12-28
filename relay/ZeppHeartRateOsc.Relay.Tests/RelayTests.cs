using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading.Channels;
using Microsoft.AspNetCore.Builder;

namespace ZeppHeartRateOsc.Relay.Tests;

/// <summary>End-to-end tests: HTTP in, OSC out.</summary>
public class RelayTests
{
    /// <summary>Valid readings reach OSC; everything else is rejected without sending.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task PostHrSendsOscIntAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        using var udp = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        var oscPort = ((IPEndPoint)udp.Client.LocalEndPoint!).Port;

        var port = FreePort();
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", oscPort);
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };

        Task<HttpResponseMessage> Post(string body, string type = "application/json")
        {
            return client.PostAsync(new Uri("/hr", UriKind.Relative), new StringContent(body, Encoding.UTF8, type), token);
        }

        foreach (var bad in new[] { "{\"hr\":0}", "{\"hr\":255}", "{\"hr\":\"72\"}", "{\"hr\":72.5}", "x", "null" })
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await Post(bad)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await Post("{\"hr\":72}", "text/plain")).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await Post($"{{\"hr\":72,\"pad\":\"{new string('a', 2000)}\"}}")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await Post("{\"hr\":123,\"ts\":1}")).StatusCode);

        // The first packet is the valid value, so none of the rejected requests sent anything.
        var packet = (await udp.ReceiveAsync(token)).Buffer;
        Assert.Equal(32, packet.Length);
        Assert.Equal("/avatar/parameters/HR", Encoding.UTF8.GetString(packet, 0, 21));
        Assert.Equal(",i", Encoding.UTF8.GetString(packet, 24, 2));
        Assert.Equal(123, BinaryPrimitives.ReadInt32BigEndian(packet.AsSpan(28)));

        // A ts that is not a number is ignored rather than failing the request
        Assert.Equal(HttpStatusCode.OK, (await Post("{\"hr\":123,\"ts\":{\"toString\":null}}")).StatusCode);

        var health = await client.GetStringAsync(new Uri("/health", UriKind.Relative), token);
        Assert.Contains("\"hr\":123", health);
    }

    /// <summary>Replies say whether VRChat runs, so that the watch can pause without it.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task RepliesSayWhetherVrChatRunsAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        var port = FreePort();
        var running = false;
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", 9, vrchat: () => running);
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        async Task<string> PostAsync()
        {
            using var body = new StringContent("{\"hr\":72}", Encoding.UTF8, "application/json");
            return await (await client.PostAsync(new Uri("/hr", UriKind.Relative), body, token)).Content.ReadAsStringAsync(token);
        }

        Assert.Contains("\"vrchat\":false", await PostAsync());
        Assert.Contains("\"vrchat\":false", await client.GetStringAsync(new Uri("/health", UriKind.Relative), token));
        running = true;
        Assert.Contains("\"vrchat\":true", await PostAsync());
    }

    /// <summary>The log names the run of the watch service and the minutes it was silent.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task LogNamesTheRunAndTheMissedMinutesAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        var port = FreePort();
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", 9);
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        var run = new DateTimeOffset(new DateTime(2026, 1, 1, 14, 12, 15, DateTimeKind.Local)).ToUnixTimeMilliseconds();
        TextWriter original = Console.Out;
        using var output = new StringWriter();
        Console.SetOut(output);
        try
        {
            using var body = new StringContent($"{{\"hr\":72,\"run\":{run},\"missed\":4,\"battery\":81,\"diag\":\"n=5 mode=2m-light\"}}", Encoding.UTF8, "application/json");
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/hr", UriKind.Relative), body, token)).StatusCode);
            Assert.Contains("\"battery\":81", await client.GetStringAsync(new Uri($"/health?run={run}&missed=0&battery=80", UriKind.Relative), token));

            // Anything that could forge a log line is dropped
            _ = await client.GetStringAsync(new Uri($"/health?run={run}&diag=end%3Dwatch", UriKind.Relative), token);
            _ = await client.GetStringAsync(new Uri("/health?diag=a%0Ahr%3D1", UriKind.Relative), token);
        }
        finally
        {
            Console.SetOut(original);
        }

        Assert.Contains("hr=72 ts=- run=14:12:15 missed=4 battery=81 n=5 mode=2m-light", output.ToString());
        Assert.Contains(" run=14:12:15 missed=0 battery=80", output.ToString());

        Assert.Contains(" run=14:12:15 end=watch", output.ToString());
        Assert.DoesNotContain("hr=1\n", output.ToString());
    }

    /// <summary>After the readings stop, the avatar parameter is reset to 0.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task SilenceSendsZeroAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        using var udp = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        var oscPort = ((IPEndPoint)udp.Client.LocalEndPoint!).Port;

        var port = FreePort();
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", oscPort, TimeSpan.FromMilliseconds(200));
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        using var body = new StringContent("{\"hr\":72}", Encoding.UTF8, "application/json");
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/hr", UriKind.Relative), body, token)).StatusCode);

        Assert.Equal(72, BinaryPrimitives.ReadInt32BigEndian((await udp.ReceiveAsync(token)).Buffer.AsSpan(28)));
        Assert.Equal(0, BinaryPrimitives.ReadInt32BigEndian((await udp.ReceiveAsync(token)).Buffer.AsSpan(28)));
    }

    /// <summary>A silent watch is reported once, and so is its return; the phone's connection test is not the watch.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task LostWatchIsReportedAndSoIsItsReturnAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        var port = FreePort();
        var alerts = Channel.CreateUnbounded<string>();
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", 9, lostAfter: TimeSpan.FromMilliseconds(200), alert: message => alerts.Writer.WriteAsync(message).AsTask());
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };

        Assert.StartsWith("ALERT", await alerts.Reader.ReadAsync(token), StringComparison.Ordinal);
        _ = await client.GetStringAsync(new Uri("/health", UriKind.Relative), token);
        Assert.False(alerts.Reader.TryRead(out _));
        _ = await client.GetStringAsync(new Uri("/health?run=1", UriKind.Relative), token);
        Assert.StartsWith("RECOVERED", await alerts.Reader.ReadAsync(token), StringComparison.Ordinal);
    }

    /// <summary>Debug records larger than a reading are saved next to the relay.</summary>
    /// <returns>A task.</returns>
    [Fact]
    public async Task PostLogSavesTheRecordsAsync()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        CancellationToken token = timeout.Token;
        var port = FreePort();
        await using WebApplication app = RelayApp.Create(port, "127.0.0.1", 9);
        await app.StartAsync(token);
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}") };
        var log = new string('a', 100_000);
        using var body = new StringContent($"{{\"log\":\"{log}\"}}", Encoding.UTF8, "application/json");

        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync(new Uri("/log", UriKind.Relative), body, token)).StatusCode);
        Assert.Equal(log, await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, RelayApp.LogFileName), token));

        using var wrong = new StringContent("{}", Encoding.UTF8, "application/json");
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsync(new Uri("/log", UriKind.Relative), wrong, token)).StatusCode);
    }

    /// <summary>Picks an unused TCP port.</summary>
    /// <returns>The port number.</returns>
    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }
}
