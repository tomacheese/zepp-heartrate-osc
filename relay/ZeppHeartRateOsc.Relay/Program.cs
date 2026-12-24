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

        WebApplication app = RelayApp.Create(port, oscHost, oscPort);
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

    /// <summary>Reads an integer setting from the environment.</summary>
    /// <param name="name">Environment variable name.</param>
    /// <param name="fallback">Value used when unset or not a number.</param>
    /// <returns>The setting.</returns>
    private static int Setting(string name, int fallback) => int.TryParse(Environment.GetEnvironmentVariable(name), out var value) ? value : fallback;
}
