using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;

internal static class HostTests
{
    private const string Map = "osu file format v14\r\n[General]\r\nMode: 0\r\n[Metadata]\r\nBeatmapSetID: 7\r\n";
    private static void Main()
    {
        var root = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        try
        {
            var hash = new string('a', 64);
            var library = Path.Combine(root, "files", "a", "aa");
            Directory.CreateDirectory(library);
            var stored = Path.Combine(library, hash);
            File.WriteAllText(stored, Map);
            Check(ImportHost.ExistingIds(root, new HashSet<int> {7, 42}).SequenceEqual(new[] {7}));
            Check(File.ReadAllText(stored) == Map);

            var staging = Path.Combine(root, "osu-ranked-maps");
            Directory.CreateDirectory(staging);
            var path = Path.Combine(staging, "7(1).osz");
            using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
            {
                using (var output = new StreamWriter(zip.CreateEntry("map.osu").Open())) output.Write(Map);
                using (var output = new StreamWriter(zip.CreateEntry("alt.osu").Open())) output.Write(Map.Replace("Mode: 0", "Mode: 3"));
            }
            Check(ImportHost.ArchivePath(path, 7) == path);
            ImportHost.ValidateArchive(path, 7);
            Reject(() => ImportHost.ValidateArchive(path, 42));
            Reject(() => ImportHost.ArchivePath(stored, 7));

            var wrongMode = Path.Combine(staging, "7.osz");
            using (var zip = ZipFile.Open(wrongMode, ZipArchiveMode.Create))
            using (var output = new StreamWriter(zip.CreateEntry("map.osu").Open())) output.Write(Map.Replace("Mode: 0", "Mode: 3"));
            Reject(() => ImportHost.ValidateArchive(wrongMode, 7));
            File.WriteAllText(wrongMode, "<html>Please sign in</html>");
            Reject(() => ImportHost.ValidateArchive(wrongMode, 7));
            Console.WriteLine("Native archive validation and read-only lazer duplicate detection passed.");
        }
        finally
        {
            Directory.Delete(root, true);
        }
    }

    private static void Check(bool condition)
    {
        if (!condition) throw new Exception("Fixture assertion failed.");
    }

    private static void Reject(Action action)
    {
        try { action(); }
        catch (InvalidDataException) { return; }
        throw new Exception("Invalid input was accepted.");
    }
}
