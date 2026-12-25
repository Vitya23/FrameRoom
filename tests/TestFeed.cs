// Included only in test builds. No local feed or override is compiled into releases.
using System;
using System.IO;
internal static class TestFeed {
    internal static byte[] Read(string address, int limit) {
        var name = address.EndsWith("/latest") ? "latest.json" : Path.GetFileName(address);
        var data = File.ReadAllBytes(Path.Combine(Environment.GetEnvironmentVariable("FR_TEST_FEED"),name));
        if (data.Length > limit) throw new InvalidDataException();
        return data;
    }
}
