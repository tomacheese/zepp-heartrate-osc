using System.Buffers.Binary;
using System.Text;

namespace ZeppHeartRateOsc.Relay;

/// <summary>Minimal OSC encoder for a message with a single Int32 argument.</summary>
internal static class Osc
{
    /// <summary>Encodes an OSC message carrying one Int32.</summary>
    /// <param name="address">OSC address pattern.</param>
    /// <param name="value">Argument value.</param>
    /// <returns>The packet bytes.</returns>
    public static byte[] EncodeInt(string address, int value)
    {
        var argument = new byte[4];
        BinaryPrimitives.WriteInt32BigEndian(argument, value);
        return [.. OscString(address), .. OscString(",i"), .. argument];
    }

    /// <summary>Encodes an OSC string: NUL-terminated and padded with NULs to a multiple of four bytes.</summary>
    /// <param name="text">Text to encode.</param>
    /// <returns>The padded bytes.</returns>
    private static byte[] OscString(string text)
    {
        var buffer = new byte[((Encoding.UTF8.GetByteCount(text) / 4) + 1) * 4];
        Encoding.UTF8.GetBytes(text, buffer);
        return buffer;
    }
}
