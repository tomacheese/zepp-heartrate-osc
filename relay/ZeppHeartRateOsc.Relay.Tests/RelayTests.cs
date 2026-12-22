using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Text;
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
