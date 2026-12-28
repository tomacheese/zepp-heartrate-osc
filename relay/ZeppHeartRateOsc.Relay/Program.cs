using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace ZeppHeartRateOsc.Relay;

/// <summary>Entry point of the relay.</summary>
internal static class Program
{
    /// <summary>Starts the relay and runs until it is stopped.</summary>
    /// <returns>0 on a clean stop, 1 if the port cannot be used.</returns>
    private static async Task<int> Main()
    {
        var port = Setting("PORT", 8787);
        var oscHost = Environment.GetEnvironmentVariable("OSC_HOST") is { Length: > 0 } host ? host : "127.0.0.1";
        var oscPort = Setting("OSC_PORT", 9000);

        var lostAfter = TimeSpan.FromMinutes(Math.Max(1, Setting("LOST_MINUTES", 25)));
        var webhook = Environment.GetEnvironmentVariable("ALERT_WEBHOOK");
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
        Func<string, Task>? alert = Uri.TryCreate(webhook, UriKind.Absolute, out Uri? target) && (target.Scheme == Uri.UriSchemeHttp || target.Scheme == Uri.UriSchemeHttps)
            ? message => PostAlertAsync(http, target, message)
            : null;
        if (alert is null && !string.IsNullOrEmpty(webhook))
        {
            // The URL holds a secret, so it is not logged
            RelayApp.Log("ALERT_WEBHOOK ignored: it must be an http or https URL");
        }

        WebApplication app = RelayApp.Create(port, oscHost, oscPort, lostAfter: lostAfter, alert: alert);
        try
        {
            await app.StartAsync().ConfigureAwait(false);
        }
        catch (IOException exception)
        {
            RelayApp.Log($"cannot listen on port {port}: {exception.Message}");
            return 1;
        }

        // PORT=0 picks a free port, so report the one actually bound.
        port = BindingAddress.Parse(app.Urls.First()).Port;
        RelayApp.Log($"listening on :{port} -> osc {oscHost}:{oscPort}");

        // Candidates for the URL to enter on the phone.
        IEnumerable<UnicastIPAddressInformation> addresses = NetworkInterface.GetAllNetworkInterfaces()
            .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
            .SelectMany(n => n.GetIPProperties().UnicastAddresses)
            .Where(a => a.Address.AddressFamily == AddressFamily.InterNetwork);
        foreach (UnicastIPAddressInformation address in addresses)
        {
            RelayApp.Log($"LAN URL: http://{address.Address}:{port}/hr");
        }

        await app.WaitForShutdownAsync().ConfigureAwait(false);
        return 0;
    }

    /// <summary>Posts an alert to a webhook; a failure is only logged.</summary>
    /// <param name="http">HTTP client.</param>
    /// <param name="target">Webhook URL.</param>
    /// <param name="message">Text of the alert.</param>
    /// <returns>A task.</returns>
    private static async Task PostAlertAsync(HttpClient http, Uri target, string message)
    {
        try
        {
            // Discord reads `content`, Slack reads `text`
            using HttpResponseMessage response = await http.PostAsJsonAsync(target, new { content = message, text = message }).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                RelayApp.Log($"alert not delivered: HTTP {(int)response.StatusCode}");
            }
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException)
        {
            RelayApp.Log($"alert not delivered: {exception.Message}");
        }
    }

    /// <summary>Reads an integer setting from the environment.</summary>
    /// <param name="name">Environment variable name.</param>
    /// <param name="fallback">Value used when unset or not a number.</param>
    /// <returns>The setting.</returns>
    private static int Setting(string name, int fallback) => int.TryParse(Environment.GetEnvironmentVariable(name), out var value) ? value : fallback;
}
