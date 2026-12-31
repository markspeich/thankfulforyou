// The helper's icon by the clock: shows what happened last, opens the log, quits.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("LightBurn Helper")]
[assembly: AssemblyProduct("Thankful For You LightBurn Helper")]
[assembly: AssemblyVersion("2.0.0.0")]

namespace ThankfulForYou.LightBurnHelper
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            bool first;
            using (new Mutex(true, "ThankfulForYou.LightBurnHelper", out first))
            {
                if (!first)
                {
                    MessageBox.Show("The LightBurn Helper is already running. Look for its icon by the clock.", "LightBurn Helper");
                    return;
                }
                var options = new HelperOptions();
                using (var server = new HelperServer(options))
                using (var tray = new Tray(server, Path.Combine(options.DataFolder, "helper.log")))
                {
                    try
                    {
                        server.Start();
                    }
                    catch (HttpListenerException error)
                    {
                        MessageBox.Show("The LightBurn Helper could not start, because another program is using its connection. If the older helper window is open, close it and try again.\n\n" + error.Message,
                            "LightBurn Helper", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return;
                    }
                    Application.Run();
                }
            }
        }
    }

    class Tray : IDisposable
    {
        const long MaxLogBytes = 1024 * 1024;

        readonly string logPath;
        readonly NotifyIcon icon = new NotifyIcon();
        readonly ToolStripMenuItem lastEvent = new ToolStripMenuItem("Starting...") { Enabled = false };
        // Server events arrive on its own thread; this control moves them to the window thread.
        readonly Control window = new Control();

        public Tray(HelperServer server, string logPath)
        {
            this.logPath = logPath;
            Directory.CreateDirectory(Path.GetDirectoryName(logPath));
            if (File.Exists(logPath) && new FileInfo(logPath).Length > MaxLogBytes) File.Delete(logPath);
            var handle = window.Handle;

            var menu = new ContextMenuStrip();
            menu.Items.Add(new ToolStripMenuItem("LightBurn Helper is running") { Enabled = false });
            menu.Items.Add(lastEvent);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Show Log", null, delegate { if (File.Exists(logPath)) Process.Start("notepad.exe", "\"" + logPath + "\""); });
            menu.Items.Add("Quit", null, delegate { Application.Exit(); });

            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = "LightBurn Helper";
            icon.ContextMenuStrip = menu;
            icon.Visible = true;

            server.Logged += text => OnWindowThread(() => Record(text));
            server.PairingStarted += () => OnWindowThread(() =>
                icon.ShowBalloonTip(30000, "Approve the pop-up in LightBurn", "LightBurn is asking whether Thankful For You may send it files. You have 30 seconds.", ToolTipIcon.Info));
        }

        void OnWindowThread(Action action)
        {
            try { window.BeginInvoke(action); } catch (InvalidOperationException) { }
        }

        void Record(string text)
        {
            lastEvent.Text = DateTime.Now.ToString("h:mm tt") + "  " + (text.Length > 80 ? text.Substring(0, 77) + "..." : text);
            try { File.AppendAllText(logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + text + Environment.NewLine); } catch (IOException) { }
        }

        public void Dispose()
        {
            icon.Visible = false;
            icon.Dispose();
            window.Dispose();
        }
    }
}
