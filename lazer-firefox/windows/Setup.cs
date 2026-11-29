using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    private const string HostName = "osu_ranked_maps";
    private const string Key = @"Software\Mozilla\NativeMessagingHosts\" + HostName;
    private const string Title = "osu! Ranked Maps for lazer";

    [STAThread]
    private static void Main(string[] args)
    {
        try
        {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "osu-ranked-maps");
            if (args.Length == 1 && args[0] == "--uninstall")
            {
                Registry.CurrentUser.DeleteSubKey(Key, false);
                foreach (var name in new[] {"host.exe", "host.json", "ranked-maps.xpi"})
                    File.Delete(Path.Combine(folder, name));
                MessageBox.Show("Windows helper removed. You can remove Ranked Maps in Firefox Add-ons and Themes.", Title);
                return;
            }

            var firefox = FindFirefox();
            if (firefox == null) throw new InvalidOperationException("Install Firefox for Windows first.");
            Directory.CreateDirectory(folder);
            var host = Path.Combine(folder, "host.exe");
            var xpi = Path.Combine(folder, "ranked-maps.xpi");
            var manifest = Path.Combine(folder, "host.json");
            Extract("host.exe", host);
            Extract("ranked-maps.xpi", xpi);
            File.WriteAllText(manifest, new JavaScriptSerializer().Serialize(new
            {
                name = HostName,
                description = "Send downloaded .osz archives to osu!lazer",
                path = host,
                type = "stdio",
                allowed_extensions = new[] {"ranked-maps@osu-life-hacks"}
            }), new UTF8Encoding(false));
            using (var key = Registry.CurrentUser.CreateSubKey(Key))
                key.SetValue("", manifest);

            // Firefox handles the local signed XPI with its normal install dialog.
            Process.Start(new ProcessStartInfo(firefox, "-new-tab \"" + new Uri(xpi).AbsoluteUri + "\"")
            {
                UseShellExecute = false,
                CreateNoWindow = true
            });
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static void Extract(string name, string target)
    {
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using (var destination = File.Create(target))
            source.CopyTo(destination);
    }

    private static string FindFirefox()
    {
        foreach (var hive in new[] {Registry.CurrentUser, Registry.LocalMachine})
        using (var key = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe"))
        {
            var path = key == null ? null : key.GetValue("") as string;
            if (File.Exists(path)) return path;
        }
        foreach (var root in new[] {Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                                     Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                                     Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)})
        {
            var path = Path.Combine(root, "Mozilla Firefox", "firefox.exe");
            if (File.Exists(path)) return path;
        }
        return null;
    }
}
