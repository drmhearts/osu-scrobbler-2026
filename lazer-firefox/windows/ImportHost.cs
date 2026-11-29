using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static class ImportHost
{
    private const int MaxMapBytes = 2 * 1024 * 1024;
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024, RecursionLimit = 8 };

    private static void Main()
    {
        object result;
        try
        {
            // Firefox native messages use a little-endian length followed by UTF-8 JSON.
            var input = new BinaryReader(Console.OpenStandardInput());
            var size = input.ReadInt32();
            if (size < 2 || size > Json.MaxJsonLength) return;
            var bytes = input.ReadBytes(size);
            if (bytes.Length != size) return;
            result = Handle(Json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes)));
        }
        catch (InvalidDataException)
        {
            result = new { ok = false, error = "Firefox did not save a valid archive for this ranked osu!standard set. Check the download and remove it from Firefox Downloads before retrying." };
        }
        catch (Exception)
        {
            result = new { ok = false, error = "Could not read the lazer library or send the archive. Check that lazer and the download folder are available." };
        }
        var response = Encoding.UTF8.GetBytes(Json.Serialize(result));
        var output = new BinaryWriter(Console.OpenStandardOutput());
        output.Write(response.Length);
        output.Write(response);
        output.Flush();
    }

    private static object Handle(Dictionary<string, object> request)
    {
        object value;
        var action = request["action"] as string;
        if (action == "library" && request.TryGetValue("ids", out value))
        {
            var raw = value as System.Collections.IList;
            if (raw == null || raw.Count > 200 || raw.Cast<object>().Any(id => !(id is int) || (int)id <= 0))
                throw new FormatException();
            if (FindLazer() == null) return MissingLazer();
            return new { ok = true, ids = ExistingIds(StoragePath(), new HashSet<int>(raw.Cast<int>())).ToArray() };
        }

        if (action == "import" && request["id"] is int && (int)request["id"] > 0)
        {
            var id = (int)request["id"];
            var path = ArchivePath(request["path"] as string, id);
            ValidateArchive(path, id);
            var lazer = FindLazer();
            if (lazer == null) return MissingLazer();
            // No shell, file associations or arguments supplied by osu!web.
            using (var process = Process.Start(new ProcessStartInfo(lazer, "\"" + path + "\"")
            {
                UseShellExecute = false,
                WorkingDirectory = Path.GetDirectoryName(lazer),
                CreateNoWindow = true
            }))
            {
                if (process == null || (process.WaitForExit(1500) && process.ExitCode != 0))
                    throw new IOException();
            }
            return new { ok = true };
        }
        throw new FormatException();
    }

    private static object MissingLazer()
    {
        return new { ok = false, error = "osu!lazer was not found. Install or open the Windows version of lazer and try again." };
    }

    private static string FindLazer()
    {
        // This is lazer's own ProgID, even when Stable is the .osz default.
        using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Classes\osu.File.osz\Shell\Open\Command"))
        {
            var command = key == null ? "" : key.GetValue("", "") as string;
            var match = Regex.Match(command ?? "", "^\\s*\"([^\"]+\\.exe)\"", RegexOptions.IgnoreCase);
            if (match.Success && File.Exists(match.Groups[1].Value)) return match.Groups[1].Value;
        }
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "osulazer");
        return new[] { Path.Combine(root, "current", "osu!.exe"), Path.Combine(root, "osu!.exe") }.FirstOrDefault(File.Exists);
    }

    internal static string StoragePath()
    {
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "osu");
        var ini = Path.Combine(root, "storage.ini");
        if (!File.Exists(ini)) return root;
        foreach (var line in File.ReadLines(ini))
        {
            var setting = line.Split(new[] {'='}, 2);
            if (setting.Length != 2 || !setting[0].Trim().Equals("FullPath", StringComparison.OrdinalIgnoreCase)) continue;
            var path = setting[1].Trim().Trim('"');
            if (path.Length == 0) return root;
            if (!Path.IsPathRooted(path) || !Directory.Exists(path))
                throw new IOException("The relocated library is unavailable.");
            return path;
        }
        return root;
    }

    internal static IEnumerable<int> ExistingIds(string root, HashSet<int> wanted)
    {
        var found = new HashSet<int>();
        var files = Path.Combine(root, "files");
        if (!Directory.Exists(files)) return found;
        foreach (var first in Directory.EnumerateDirectories(files).Where(p => PlainHashPath(p, 1)))
        foreach (var second in Directory.EnumerateDirectories(first).Where(p => PlainHashPath(p, 2)))
        foreach (var path in Directory.EnumerateFiles(second).Where(p => PlainHashPath(p, 64)))
        {
            var file = new FileInfo(path);
            if (file.Length < 24 || file.Length > MaxMapBytes) continue;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                var id = InspectMap(stream).Item1;
                if (wanted.Contains(id)) found.Add(id);
            }
            if (found.Count == wanted.Count) return found;
        }
        return found;
    }

    private static bool PlainHashPath(string path, int length)
    {
        var name = Path.GetFileName(path);
        return name.Length == length && name.All(Uri.IsHexDigit) &&
            (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
    }

    internal static string ArchivePath(string filename, int id)
    {
        if (String.IsNullOrEmpty(filename) || !Regex.IsMatch(filename, @"^[a-z]:\\", RegexOptions.IgnoreCase))
            throw new InvalidDataException();
        var path = Path.GetFullPath(filename);
        var name = "^" + id.ToString(CultureInfo.InvariantCulture) + @"(?:\s*\([0-9]+\))?\.osz$";
        if (!String.Equals(Path.GetFileName(Path.GetDirectoryName(path)), "osu-ranked-maps", StringComparison.OrdinalIgnoreCase) ||
            !Regex.IsMatch(Path.GetFileName(path), name, RegexOptions.IgnoreCase) ||
            !File.Exists(path) || (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException();
        return path;
    }

    internal static void ValidateArchive(string path, int id)
    {
        var info = new FileInfo(path);
        if (info.Length == 0 || info.Length > 2L * 1024 * 1024 * 1024)
            throw new InvalidDataException();
        using (var archive = ZipFile.OpenRead(path))
        {
            if (archive.Entries.Count > 20000) throw new InvalidDataException();
            var hasStandard = false;
            var mapCount = 0;
            long expanded = 0;
            foreach (var entry in archive.Entries)
            {
                var parts = entry.FullName.Replace('\\', '/').Split('/');
                if (parts[0].Length == 0 || parts.Any(p => p == ".." || p.Contains(":"))) throw new InvalidDataException();
                expanded = checked(expanded + entry.Length);
                if (expanded > 4L * 1024 * 1024 * 1024) throw new InvalidDataException();
                if (!entry.Name.EndsWith(".osu", StringComparison.OrdinalIgnoreCase)) continue;
                if (++mapCount > 100 || entry.Length > MaxMapBytes) throw new InvalidDataException();
                using (var stream = entry.Open())
                {
                    var map = InspectMap(stream);
                    if (map.Item1 != id) throw new InvalidDataException();
                    if (map.Item2 == 0) hasStandard = true;
                }
            }
            if (!hasStandard) throw new InvalidDataException();
        }
    }

    private static Tuple<int, int> InspectMap(Stream stream)
    {
        using (var reader = new StreamReader(stream, Encoding.UTF8, true, 1024))
        {
            // A file store also contains arbitrary binary assets. Check a small prefix.
            var prefix = new char[16];
            if (reader.ReadBlock(prefix, 0, prefix.Length) != prefix.Length ||
                new string(prefix) != "osu file format ")
                return Tuple.Create(0, -1);
            reader.ReadLine();
            var id = 0;
            var mode = 0;
            string section = "";
            for (var lines = 0; lines < 256; lines++)
            {
                var line = reader.ReadLine();
                if (line == null) break;
                line = line.Trim();
                if (line.StartsWith("["))
                {
                    section = line;
                    if (section == "[Events]" || section == "[HitObjects]") break;
                }
                if (section == "[General]" && line.StartsWith("Mode:", StringComparison.Ordinal))
                {
                    if (!Int32.TryParse(line.Substring(5), out mode)) mode = -1;
                }
                if (section == "[Metadata]" && line.StartsWith("BeatmapSetID:", StringComparison.Ordinal))
                {
                    Int32.TryParse(line.Substring(13), out id);
                    break;
                }
            }
            return Tuple.Create(id, mode);
        }
    }
}
