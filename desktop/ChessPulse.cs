using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ChessPulseDesktop
{
    static class Program
    {
        public const string AppVersion = "1.0.0";
        private static readonly string InstallRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "ChessPulse"
        );
        private static readonly string AppDir = Path.Combine(InstallRoot, "app");
        private static readonly string VersionFile = Path.Combine(InstallRoot, "version.txt");

        [STAThread]
        static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool createdNew;
            using (var mutex = new Mutex(true, "Local\\ChessPulse_Desktop_SingleInstance", out createdNew))
            {
                if (!createdNew)
                {
                    MessageBox.Show(
                        "ChessPulse is already running.\nCheck your taskbar or system tray.",
                        "ChessPulse",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                    return;
                }

                try
                {
                    EnsurePayloadExtracted();
                }
                catch (Exception ex)
                {
                    MessageBox.Show(
                        "Failed to install/extract ChessPulse files:\n\n" + ex.Message,
                        "ChessPulse Setup Error",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                using (var app = new ChessPulseContext(AppDir))
                {
                    Application.Run(app);
                }
            }
        }

        private static bool NeedsExtraction()
        {
            if (!File.Exists(VersionFile)) return true;
            if (!File.Exists(Path.Combine(AppDir, "index.html"))) return true;
            if (!File.Exists(Path.Combine(AppDir, "engine", "stockfish-19-single.wasm"))) return true;
            string current = File.ReadAllText(VersionFile).Trim();
            return !string.Equals(current, AppVersion, StringComparison.OrdinalIgnoreCase);
        }

        private static void EnsurePayloadExtracted()
        {
            if (!NeedsExtraction()) return;

            Directory.CreateDirectory(InstallRoot);
            if (Directory.Exists(AppDir))
            {
                try { Directory.Delete(AppDir, true); } catch { }
            }
            Directory.CreateDirectory(AppDir);

            using (var form = new Form())
            {
                form.Text = "ChessPulse — Installing";
                form.Size = new Size(420, 148);
                form.StartPosition = FormStartPosition.CenterScreen;
                form.FormBorderStyle = FormBorderStyle.FixedDialog;
                form.MaximizeBox = false;
                form.MinimizeBox = false;
                form.BackColor = Color.FromArgb(16, 21, 31);
                form.ForeColor = Color.FromArgb(237, 242, 247);

                var label = new Label
                {
                    Text = "Setting up ChessPulse & local Stockfish 19 engine...",
                    AutoSize = false,
                    Location = new Point(22, 22),
                    Size = new Size(364, 24),
                    Font = new Font("Segoe UI", 9.75f, FontStyle.Bold),
                    ForeColor = Color.FromArgb(237, 242, 247)
                };

                var subLabel = new Label
                {
                    Text = "Preparing files (first launch only)...",
                    AutoSize = false,
                    Location = new Point(22, 48),
                    Size = new Size(364, 20),
                    Font = new Font("Segoe UI", 8.5f),
                    ForeColor = Color.FromArgb(148, 163, 184)
                };

                var progress = new ProgressBar
                {
                    Location = new Point(22, 74),
                    Size = new Size(360, 18),
                    Minimum = 0,
                    Maximum = 100,
                    Value = 0,
                    Style = ProgressBarStyle.Continuous
                };

                form.Controls.Add(label);
                form.Controls.Add(subLabel);
                form.Controls.Add(progress);

                Exception extractError = null;
                form.Shown += (s, e) =>
                {
                    Task.Run(() =>
                    {
                        try
                        {
                            ExtractEmbeddedZip(AppDir, (fileName, pct) =>
                            {
                                form.BeginInvoke((Action)(() =>
                                {
                                    subLabel.Text = "Extracting " + fileName + "...";
                                    progress.Value = Math.Max(0, Math.Min(100, pct));
                                }));
                            });
                            File.WriteAllText(VersionFile, AppVersion);
                        }
                        catch (Exception ex)
                        {
                            extractError = ex;
                        }
                        finally
                        {
                            form.BeginInvoke((Action)(() => form.Close()));
                        }
                    });
                };

                form.ShowDialog();
                if (extractError != null) throw extractError;
            }
        }

        private static void ExtractEmbeddedZip(string targetDir, Action<string, int> onProgress)
        {
            var asm = Assembly.GetExecutingAssembly();
            using (var stream = asm.GetManifestResourceStream("ChessPulse.payload.zip"))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("Embedded payload resource 'ChessPulse.payload.zip' was not found.");
                }

                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    long totalBytes = 0;
                    foreach (var entry in archive.Entries)
                    {
                        totalBytes += entry.Length;
                    }
                    if (totalBytes <= 0) totalBytes = 1;

                    long doneBytes = 0;
                    var buffer = new byte[1024 * 128];

                    foreach (var entry in archive.Entries)
                    {
                        string relPath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        string destPath = Path.Combine(targetDir, relPath);
                        string destFolder = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(destFolder)) Directory.CreateDirectory(destFolder);

                        if (string.IsNullOrEmpty(entry.Name)) continue;

                        using (var src = entry.Open())
                        using (var dst = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            int read;
                            while ((read = src.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                dst.Write(buffer, 0, read);
                                doneBytes += read;
                                int pct = (int)Math.Min(100, (doneBytes * 100L) / totalBytes);
                                onProgress(entry.Name, pct);
                            }
                        }
                    }
                }
            }
        }
    }

    sealed class ChessPulseContext : ApplicationContext
    {
        private readonly string _appDir;
        private readonly HttpListener _listener;
        private readonly int _port;
        private readonly string _url;
        private readonly NotifyIcon _trayIcon;
        private readonly Form _controlForm;
        private volatile bool _running = true;

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".htm", "text/html; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" },
            { ".js", "application/javascript; charset=utf-8" },
            { ".mjs", "application/javascript; charset=utf-8" },
            { ".wasm", "application/wasm" },
            { ".json", "application/json; charset=utf-8" },
            { ".svg", "image/svg+xml" },
            { ".png", "image/png" },
            { ".jpg", "image/jpeg" },
            { ".jpeg", "image/jpeg" },
            { ".ico", "image/x-icon" },
            { ".md", "text/plain; charset=utf-8" }
        };

        public ChessPulseContext(string appDir)
        {
            _appDir = appDir;
            _port = GetFreeLoopbackPort();
            _url = "http://127.0.0.1:" + _port + "/";

            _listener = new HttpListener();
            _listener.Prefixes.Add(_url);
            _listener.Start();

            var serverThread = new Thread(ServerLoop) { IsBackground = true };
            serverThread.Start();

            // System tray icon with quick actions
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open ChessPulse", null, (s, e) => OpenAppWindow());
            menu.Items.Add("Copy Local URL", null, (s, e) => Clipboard.SetText(_url));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit", null, (s, e) => ExitApp());

            Icon appIcon = SystemIcons.Application;
            try
            {
                appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application;
            }
            catch { }

            _trayIcon = new NotifyIcon
            {
                Icon = appIcon,
                Text = "ChessPulse — Local Stockfish 19",
                ContextMenuStrip = menu,
                Visible = true
            };
            _trayIcon.DoubleClick += (s, e) => OpenAppWindow();

            // Compact dark control window so closing it cleanly shuts down the server
            _controlForm = BuildControlForm(appIcon);
            _controlForm.Show();

            OpenAppWindow();
        }

        private Form BuildControlForm(Icon appIcon)
        {
            var form = new Form
            {
                Text = "ChessPulse Launcher",
                Icon = appIcon,
                Size = new Size(340, 156),
                StartPosition = FormStartPosition.Manual,
                FormBorderStyle = FormBorderStyle.FixedSingle,
                MaximizeBox = false,
                BackColor = Color.FromArgb(16, 21, 31),
                ForeColor = Color.FromArgb(237, 242, 247)
            };

            var area = Screen.PrimaryScreen.WorkingArea;
            form.Location = new Point(area.Right - form.Width - 20, area.Bottom - form.Height - 20);

            var title = new Label
            {
                Text = "ChessPulse Running",
                Location = new Point(18, 16),
                Size = new Size(280, 22),
                Font = new Font("Segoe UI", 10.5f, FontStyle.Bold),
                ForeColor = Color.FromArgb(134, 239, 172)
            };

            var info = new Label
            {
                Text = "Local Stockfish 19 server: " + _url,
                Location = new Point(18, 42),
                Size = new Size(292, 20),
                Font = new Font("Segoe UI", 8.5f),
                ForeColor = Color.FromArgb(148, 163, 184)
            };

            var btnOpen = new Button
            {
                Text = "Open App Window",
                Location = new Point(18, 72),
                Size = new Size(146, 32),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(14, 165, 233),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                Cursor = Cursors.Hand
            };
            btnOpen.FlatAppearance.BorderSize = 0;
            btnOpen.Click += (s, e) => OpenAppWindow();

            var btnQuit = new Button
            {
                Text = "Quit Server",
                Location = new Point(174, 72),
                Size = new Size(132, 32),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(34, 43, 62),
                ForeColor = Color.FromArgb(226, 232, 240),
                Font = new Font("Segoe UI", 9f),
                Cursor = Cursors.Hand
            };
            btnQuit.FlatAppearance.BorderSize = 1;
            btnQuit.FlatAppearance.BorderColor = Color.FromArgb(71, 85, 105);
            btnQuit.Click += (s, e) => ExitApp();

            form.Controls.Add(title);
            form.Controls.Add(info);
            form.Controls.Add(btnOpen);
            form.Controls.Add(btnQuit);

            form.FormClosing += (s, e) =>
            {
                if (_running) ExitApp();
            };

            return form;
        }

        private void OpenAppWindow()
        {
            string edge = FindBrowser(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Microsoft", "Edge", "Application", "msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Microsoft", "Edge", "Application", "msedge.exe")
            });
            string chrome = FindBrowser(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe")
            });

            string browser = edge ?? chrome;
            if (browser != null)
            {
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = browser,
                        Arguments = "--app=" + _url + " --window-size=1420,900",
                        UseShellExecute = false
                    });
                    return;
                }
                catch { }
            }

            try
            {
                Process.Start(new ProcessStartInfo { FileName = _url, UseShellExecute = true });
            }
            catch { }
        }

        private static string FindBrowser(string[] candidates)
        {
            foreach (var p in candidates)
            {
                if (File.Exists(p)) return p;
            }
            return null;
        }

        private static int GetFreeLoopbackPort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            int port = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            return port;
        }

        private void ServerLoop()
        {
            while (_running && _listener.IsListening)
            {
                HttpListenerContext ctx = null;
                try
                {
                    ctx = _listener.GetContext();
                }
                catch
                {
                    break;
                }

                ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx));
            }
        }

        private void HandleRequest(HttpListenerContext ctx)
        {
            try
            {
                string rawPath = Uri.UnescapeDataString(ctx.Request.Url.AbsolutePath).TrimStart('/');
                if (string.IsNullOrEmpty(rawPath)) rawPath = "index.html";
                if (rawPath.Contains(".."))
                {
                    ctx.Response.StatusCode = 403;
                    return;
                }

                string fullPath = Path.GetFullPath(Path.Combine(_appDir, rawPath.Replace('/', Path.DirectorySeparatorChar)));
                if (!fullPath.StartsWith(_appDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
                {
                    ctx.Response.StatusCode = 404;
                    return;
                }

                string ext = Path.GetExtension(fullPath);
                string mime;
                if (!MimeTypes.TryGetValue(ext, out mime)) mime = "application/octet-stream";

                ctx.Response.ContentType = mime;
                ctx.Response.Headers["Cache-Control"] = ext.Equals(".wasm", StringComparison.OrdinalIgnoreCase)
                    ? "public, max-age=3600"
                    : "no-cache";

                using (var fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    ctx.Response.ContentLength64 = fs.Length;
                    fs.CopyTo(ctx.Response.OutputStream);
                }
            }
            catch
            {
                // Ignore client disconnects during navigation/reload
            }
            finally
            {
                try { ctx.Response.OutputStream.Close(); } catch { }
            }
        }

        private void ExitApp()
        {
            if (!_running) return;
            _running = false;
            try { _listener.Stop(); _listener.Close(); } catch { }
            try { _trayIcon.Visible = false; _trayIcon.Dispose(); } catch { }
            try { if (!_controlForm.IsDisposed) _controlForm.Close(); } catch { }
            ExitThread();
        }
    }
}
