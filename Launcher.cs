using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;

namespace ApexDrift3D
{
    static class Program
    {
        private static HttpListener listener;
        private static string baseDir;
        private static bool isRunning = true;

        [STAThread]
        static void Main()
        {
            baseDir = AppDomain.CurrentDomain.BaseDirectory;

            int port = 8080;
            listener = new HttpListener();
            while (port < 8150)
            {
                try
                {
                    listener.Prefixes.Clear();
                    listener.Prefixes.Add("http://127.0.0.1:" + port + "/");
                    listener.Start();
                    break;
                }
                catch
                {
                    port++;
                }
            }

            if (!listener.IsListening)
            {
                port = new Random().Next(10000, 50000);
                listener.Prefixes.Clear();
                listener.Prefixes.Add("http://127.0.0.1:" + port + "/");
                listener.Start();
            }

            Thread serverThread = new Thread(ListenLoop);
            serverThread.IsBackground = true;
            serverThread.Start();

            string gameUrl = "http://127.0.0.1:" + port + "/";

            string edge = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
            if (!File.Exists(edge))
                edge = @"C:\Program Files\Microsoft\Edge\Application\msedge.exe";

            string chrome = @"C:\Program Files\Google\Chrome\Application\chrome.exe";
            if (!File.Exists(chrome))
                chrome = @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe";

            string profileDir = Path.Combine(Path.GetTempPath(), "ApexDriftAppProfile");

            Process gameProc = null;
            if (File.Exists(edge))
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = edge;
                psi.Arguments = "--app=" + gameUrl + " --user-data-dir=\"" + profileDir + "\" --window-size=1280,760";
                gameProc = Process.Start(psi);
            }
            else if (File.Exists(chrome))
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = chrome;
                psi.Arguments = "--app=" + gameUrl + " --user-data-dir=\"" + profileDir + "\" --window-size=1280,760";
                gameProc = Process.Start(psi);
            }
            else
            {
                gameProc = Process.Start(gameUrl);
            }

            if (gameProc != null)
            {
                try
                {
                    gameProc.WaitForExit();
                }
                catch {}
            }

            isRunning = false;
            try { listener.Stop(); } catch {}
        }

        private static void ListenLoop()
        {
            while (isRunning && listener.IsListening)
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