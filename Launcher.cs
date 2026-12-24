using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace ApexDrift3D
{
    static class Program
    {
        private static HttpListener listener;
        private static string baseDir;
        private static bool isRunning = true;
        private static int activePort = 8080;
        private static NotifyIcon trayIcon;

        [STAThread]
        static void Main()
        {
            baseDir = AppDomain.CurrentDomain.BaseDirectory;

            // 1. Check if server is already running on port 8080
            if (IsAlreadyRunning(8080))
            {
                LaunchBrowser("http://127.0.0.1:8080/");
                return;
            }

            // 2. Start HTTP server
            activePort = 8080;
            listener = new HttpListener();
            while (activePort < 8150)
            {
                try
                {
                    listener.Prefixes.Clear();
                    listener.Prefixes.Add("http://127.0.0.1:" + activePort + "/");
                    listener.Start();
                    break;
                }
                catch
                {
                    activePort++;
                }
            }

            if (!listener.IsListening)
            {
                activePort = new Random().Next(10000, 50000);
                listener.Prefixes.Clear();
                listener.Prefixes.Add("http://127.0.0.1:" + activePort + "/");
                listener.Start();
            }

            // Start HTTP listener loop thread
            Thread serverThread = new Thread(ListenLoop);
            serverThread.IsBackground = true;
            serverThread.Start();

            string gameUrl = "http://127.0.0.1:" + activePort + "/";

            // 3. Create Tray Icon
            trayIcon = new NotifyIcon();
            string icoPath = Path.Combine(baseDir, "apex.ico");
            if (File.Exists(icoPath))
            {
                try { trayIcon.Icon = new Icon(icoPath); }
                catch { trayIcon.Icon = SystemIcons.Application; }
            }
            else
            {
                trayIcon.Icon = SystemIcons.Application;
            }

            trayIcon.Text = "APEX DRIFT 3D (Сервер запущен)";

            ContextMenu menu = new ContextMenu();
            MenuItem openItem = new MenuItem("Открыть игру", (s, e) => LaunchBrowser(gameUrl));
            MenuItem exitItem = new MenuItem("Выход", (s, e) => Shutdown());
            menu.MenuItems.Add(openItem);
            menu.MenuItems.Add("-");
            menu.MenuItems.Add(exitItem);

            trayIcon.ContextMenu = menu;
            trayIcon.DoubleClick += (s, e) => LaunchBrowser(gameUrl);
            trayIcon.Visible = true;

            // 4. Launch browser initial window
            LaunchBrowser(gameUrl);

            // 5. Run WinForms message loop
            Application.Run();
        }

        private static bool IsAlreadyRunning(int port)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/");
                req.Timeout = 400;
                req.Method = "HEAD";
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    return resp.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static void LaunchBrowser(string url)
        {
            string edge = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
            if (!File.Exists(edge))
                edge = @"C:\Program Files\Microsoft\Edge\Application\msedge.exe";

            string chrome = @"C:\Program Files\Google\Chrome\Application\chrome.exe";
            if (!File.Exists(chrome))
                chrome = @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe";

            string profileDir = Path.Combine(Path.GetTempPath(), "ApexDriftAppProfile");

            try
            {
                if (File.Exists(edge))
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = edge;
                    psi.Arguments = "--app=" + url + " --user-data-dir=\"" + profileDir + "\" --window-size=1280,760";
                    Process.Start(psi);
                }
                else if (File.Exists(chrome))
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = chrome;
                    psi.Arguments = "--app=" + url + " --user-data-dir=\"" + profileDir + "\" --window-size=1280,760";
                    Process.Start(psi);
                }
                else
                {
                    Process.Start(url);
                }
            }
            catch {}
        }

        private static void Shutdown()
        {
            isRunning = false;
            if (trayIcon != null)
            {
                trayIcon.Visible = false;
                trayIcon.Dispose();
            }
            try { if (listener != null && listener.IsListening) listener.Stop(); } catch {}
            Application.Exit();
        }

        private static void ListenLoop()
        {
            while (isRunning && listener != null && listener.IsListening)
            {
                try
                {
                    HttpListenerContext ctx = listener.GetContext();
                    ThreadPool.QueueUserWorkItem((state) => HandleRequest((HttpListenerContext)state), ctx);
                }
                catch
                {
                    if (!isRunning) break;
                }
            }
        }

        private static void HandleRequest(HttpListenerContext ctx)
        {
            try
            {
                string rawPath = ctx.Request.Url.AbsolutePath;
                string cleanPath = Uri.UnescapeDataString(rawPath).TrimStart('/');
                if (string.IsNullOrEmpty(cleanPath))
                {
                    cleanPath = "index.html";
                }

                cleanPath = cleanPath.Replace('/', Path.DirectorySeparatorChar);
                string fullPath = Path.GetFullPath(Path.Combine(baseDir, cleanPath));

                if (!fullPath.StartsWith(baseDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
                {
                    ctx.Response.StatusCode = 404;
                    byte[] notFound = System.Text.Encoding.UTF8.GetBytes("Not Found");
                    ctx.Response.OutputStream.Write(notFound, 0, notFound.Length);
                    ctx.Response.Close();
                    return;
                }

                string ext = Path.GetExtension(fullPath).ToLowerInvariant();
                string mime = "application/octet-stream";
                switch (ext)
                {
                    case ".html": mime = "text/html; charset=utf-8"; break;
                    case ".css": mime = "text/css; charset=utf-8"; break;
                    case ".js": mime = "application/javascript; charset=utf-8"; break;
                    case ".json": mime = "application/json; charset=utf-8"; break;
                    case ".svg": mime = "image/svg+xml"; break;
                    case ".png": mime = "image/png"; break;
                    case ".ico": mime = "image/x-icon"; break;
                    case ".mp3": mime = "audio/mpeg"; break;
                    case ".wav": mime = "audio/wav"; break;
                }

                byte[] bytes = File.ReadAllBytes(fullPath);
                ctx.Response.ContentType = mime;
                ctx.Response.ContentLength64 = bytes.Length;
                ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
                ctx.Response.Close();
            }
            catch
            {
                try { ctx.Response.Abort(); } catch {}
            }
        }
    }
}