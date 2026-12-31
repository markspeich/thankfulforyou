// Passes acrylic designs from the Thankful For You app to LightBurn on this computer.
//
// LightBurn's local API sends no CORS headers, so a web page can't call it. This
// server listens on localhost only, accepts requests only from the app's own
// address, and forwards files to LightBurn. It cannot start the laser.
//
// Built with the C# compiler that comes with Windows, so keep to C# 5 syntax.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace ThankfulForYou.LightBurnHelper
{
    // A failure the operator should read. Code is for the app, Message is for people.
    class SendProblem : Exception
    {
        public readonly int Status;
        public readonly string Code;

        public SendProblem(int status, string code, string message) : base(message)
        {
            Status = status;
            Code = code;
        }
    }

    class HelperOptions
    {
        public int Port = 47613;
        public string LightBurnUrl = "http://127.0.0.1:19520";
        public List<string> AllowedOrigins = new List<string> { "https://app.thankfulforyou.net" };
        public string DataFolder = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ThankfulForYou", "LightBurnHelper");
        public int ImportWaitSeconds = 45;
    }

    class HelperServer : IDisposable
    {
        public const int Version = 2;
        const int MaxBytes = 50 * 1024 * 1024;

        readonly HelperOptions options;
        readonly HttpListener listener = new HttpListener();
        readonly HttpClient http;

        public event Action<string> Logged;
        // Raised just before LightBurn shows its approval pop-up.
        public event Action PairingStarted;

        public HelperServer(HelperOptions options)
        {
            this.options = options;
            http = new HttpClient(new HttpClientHandler { UseProxy = false });
            http.Timeout = TimeSpan.FromSeconds(40);
            // "localhost" needs no administrator rights and is never reachable from the network.
            listener.Prefixes.Add("http://localhost:" + options.Port + "/");
        }

        public void Start()
        {
            listener.Start();
            var thread = new Thread(Run);
            thread.IsBackground = true;
            thread.Start();
            Log("Ready.");
        }

        public void Dispose()
        {
            listener.Close();
        }

        // One request at a time, so two sends can't race for the same project.
        void Run()
        {
            while (listener.IsListening)
            {
                HttpListenerContext context;
                try
                {
                    context = listener.GetContext();
                }
                catch (Exception error)
                {
                    if (!listener.IsListening) return;
                    Log("Problem: " + error.Message);
                    Thread.Sleep(200);
                    continue;
                }
                Handle(context);
            }
        }

        void Handle(HttpListenerContext context)
        {
            var request = context.Request;
            var response = context.Response;
            try
            {
                // Browsers always state the page's origin here and pages can't fake it.
                var origin = request.Headers["Origin"];
                if (string.IsNullOrEmpty(origin) || !options.AllowedOrigins.Contains(origin))
                {
                    Log("Refused a request from " + (string.IsNullOrEmpty(origin) ? "an unknown source" : origin) + ".");
                    response.StatusCode = 403;
                    return;
                }
                response.Headers["Access-Control-Allow-Origin"] = origin;
                response.Headers["Vary"] = "Origin";
                response.Headers["Cache-Control"] = "no-store";

                var route = request.HttpMethod + " " + request.Url.AbsolutePath;
                if (request.HttpMethod == "OPTIONS")
                {
                    response.Headers["Access-Control-Allow-Methods"] = "GET, POST";
                    response.Headers["Access-Control-Allow-Headers"] = "Content-Type, X-Filename, X-Mode";
                    // Older Chrome asks for this; newer Chrome shows the person a prompt instead.
                    response.Headers["Access-Control-Allow-Private-Network"] = "true";
                    response.StatusCode = 204;
                }
                else if (route == "GET /status")
                {
                    WriteJson(response, 200, new Dictionary<string, object> {
                        { "helper", "lightburn" }, { "version", Version }, { "paired", LoadSecret() != null } });
                }
                else if (route == "POST /send")
                {
                    WriteJson(response, 200, new Dictionary<string, object> { { "status", HandleSend(request) } });
                }
                else
                {
                    throw new SendProblem(404, "not_found", "The LightBurn helper does not know this request. It may need an update.");
                }
            }
            catch (Exception error)
            {
                Log("Problem: " + error.Message);
                var problem = error as SendProblem
                    ?? new SendProblem(500, "helper_error", "The LightBurn helper hit a problem. Right-click its icon by the clock and choose Show Log for the details.");
                try
                {
                    WriteJson(response, problem.Status, new Dictionary<string, object> { { "code", problem.Code }, { "error", problem.Message } });
                }
                catch (Exception) { }
            }
            finally
            {
                try { response.Close(); } catch (Exception) { }
            }
        }

        string HandleSend(HttpListenerRequest request)
        {
            var fileName = request.Headers["X-Filename"] ?? "";
            if (!Regex.IsMatch(fileName, @"\A[A-Za-z0-9][A-Za-z0-9 ._-]{0,120}\.(svg|dxf|lbrn2)\z", RegexOptions.IgnoreCase))
                throw new SendProblem(400, "bad_name", "The app sent a file type or name that the LightBurn helper does not accept.");
            var mode = request.Headers["X-Mode"];
            if (string.IsNullOrEmpty(mode)) mode = "add";
            if (mode != "add" && mode != "replace")
                throw new SendProblem(400, "bad_mode", "The app asked for something the LightBurn helper does not do.");

            var bytes = ReadBody(request);
            Log("Sending " + fileName + " (" + (bytes.Length / 1024) + " KB) to LightBurn.");
            var outcome = SendFile(bytes, fileName, mode);
            Log(outcome == "imported" ? "LightBurn imported " + fileName + "." : "LightBurn received " + fileName + ". Check that it appeared.");
            return outcome;
        }

        // Mode "add" imports into the open project. Mode "replace" opens the file as the
        // project; LightBurn itself asks about unsaved changes first.
        string SendFile(byte[] bytes, string fileName, string mode)
        {
            var secret = LoadSecret() ?? Pair();

            // Listen before sending, so the import result can't arrive unheard.
            var events = OpenEvents(secret);
            if (events.StatusCode == HttpStatusCode.Unauthorized)
            {
                events.Dispose();
                Log("LightBurn no longer accepts the saved permission.");
                secret = Pair();
                events = OpenEvents(secret);
            }
            using (events)
            {
                if (!events.IsSuccessStatusCode)
                    throw new SendProblem(502, "lightburn_refused", "LightBurn refused the connection (code " + (int)events.StatusCode + ").");
                using (var reader = new StreamReader(events.Content.ReadAsStreamAsync().Result))
                {
                    var request = NewRequest(HttpMethod.Post, mode == "replace" ? "/api/file/open" : "/api/file/upload", secret);
                    request.Content = new ByteArrayContent(bytes);
                    request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
                    request.Headers.Add("X-Filename", fileName);
                    using (var response = Call(request, HttpCompletionOption.ResponseContentRead))
                    {
                        if (!response.IsSuccessStatusCode)
                            throw new SendProblem(502, "lightburn_refused", "LightBurn refused the file (code " + (int)response.StatusCode + ").");
                    }

                    var result = WaitForImport(reader);
                    // After "replace", LightBurn reports success correctly only for its own files.
                    var trusted = mode == "add" || fileName.EndsWith(".lbrn2", StringComparison.OrdinalIgnoreCase);
                    if (result == null || !trusted) return "sent";
                    object success;
                    if (!result.TryGetValue("success", out success) || !true.Equals(success))
                    {
                        object detail;
                        result.TryGetValue("error", out detail);
                        throw new SendProblem(502, "import_failed", ("LightBurn could not import the file. " + detail).Trim());
                    }
                    return "imported";
                }
            }
        }

        HttpResponseMessage OpenEvents(string secret)
        {
            return Call(NewRequest(HttpMethod.Get, "/api/events", secret), HttpCompletionOption.ResponseHeadersRead);
        }

        // Returns the file_imported result, or null when LightBurn says nothing in time.
        Dictionary<string, object> WaitForImport(StreamReader reader)
        {
            var deadline = DateTime.UtcNow.AddSeconds(options.ImportWaitSeconds);
            var eventName = "";
            while (true)
            {
                var left = (int)(deadline - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) return null;
                string line;
                try
                {
                    var read = reader.ReadLineAsync();
                    if (!read.Wait(left))
                    {
                        // Closing the stream makes the abandoned read fail; note that, or it is an unobserved error.
                        read.ContinueWith(task => { var ignored = task.Exception; });
                        return null;
                    }
                    line = read.Result;
                }
                catch (AggregateException)
                {
                    return null;
                }
                if (line == null) return null;
                if (line.StartsWith("event:")) eventName = line.Substring(6).Trim();
                else if (line.StartsWith("data:") && eventName == "file_imported") return ParseJson(line.Substring(5));
            }
        }

        string Pair()
        {
            Log("Asking LightBurn for permission. Approve the pop-up in LightBurn within 30 seconds.");
            if (PairingStarted != null) PairingStarted();
            var request = NewRequest(HttpMethod.Post, "/api/connect", null);
            // "upload" sends files. "state" is only for hearing whether the import worked.
            request.Content = new StringContent(
                "{\"application_name\":\"Thankful For You\",\"capabilities\":[\"state\",\"upload\"]}", Encoding.UTF8, "application/json");
            using (var response = Call(request, HttpCompletionOption.ResponseContentRead))
            {
                if (response.StatusCode == HttpStatusCode.Forbidden)
                    throw new SendProblem(403, "pairing_declined", "LightBurn did not get permission. Try again and approve the pop-up in LightBurn within 30 seconds.");
                object secret = null;
                if (response.IsSuccessStatusCode)
                {
                    var reply = ParseJson(response.Content.ReadAsStringAsync().Result);
                    if (reply != null) reply.TryGetValue("secret", out secret);
                }
                if (string.IsNullOrEmpty(secret as string))
                    throw new SendProblem(502, "pairing_failed", "LightBurn could not set up the connection (code " + (int)response.StatusCode + ").");
                SaveSecret((string)secret);
                Log("LightBurn approved the connection.");
                return (string)secret;
            }
        }

        HttpRequestMessage NewRequest(HttpMethod method, string path, string secret)
        {
            var request = new HttpRequestMessage(method, options.LightBurnUrl + path);
            if (secret != null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Token(secret));
            return request;
        }

        HttpResponseMessage Call(HttpRequestMessage request, HttpCompletionOption completion)
        {
            try
            {
                return http.SendAsync(request, completion).Result;
            }
            catch (AggregateException)
            {
                throw new SendProblem(503, "lightburn_unreachable", "LightBurn did not answer. Open LightBurn on this computer, then try again.");
            }
        }

        static string Token(string secret)
        {
            var minute = (long)Math.Floor((DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMinutes);
            using (var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret)))
                return ToHex(hmac.ComputeHash(Encoding.UTF8.GetBytes(minute.ToString())));
        }

        string SecretPath { get { return Path.Combine(options.DataFolder, "pairing.txt"); } }

        // The pairing secret works like a password. Windows encrypts it so that only this
        // user on this computer can read it. The hex format is the one PowerShell's
        // ConvertFrom-SecureString writes, because version 1 of the helper was a script.
        string LoadSecret()
        {
            try
            {
                if (!File.Exists(SecretPath)) return null;
                var hex = File.ReadAllText(SecretPath).Trim();
                var data = new byte[hex.Length / 2];
                for (var i = 0; i < data.Length; i++) data[i] = Convert.ToByte(hex.Substring(i * 2, 2), 16);
                var secret = Encoding.Unicode.GetString(ProtectedData.Unprotect(data, null, DataProtectionScope.CurrentUser));
                return secret.Length > 0 ? secret : null;
            }
            catch (Exception)
            {
                return null;
            }
        }

        void SaveSecret(string secret)
        {
            Directory.CreateDirectory(options.DataFolder);
            File.WriteAllText(SecretPath, ToHex(ProtectedData.Protect(Encoding.Unicode.GetBytes(secret), null, DataProtectionScope.CurrentUser)));
        }

        static byte[] ReadBody(HttpListenerRequest request)
        {
            var tooLarge = new SendProblem(413, "too_large", "The file is too large to send to LightBurn.");
            if (request.ContentLength64 > MaxBytes) throw tooLarge;
            using (var memory = new MemoryStream())
            {
                var buffer = new byte[65536];
                int count;
                while ((count = request.InputStream.Read(buffer, 0, buffer.Length)) > 0)
                {
                    memory.Write(buffer, 0, count);
                    if (memory.Length > MaxBytes) throw tooLarge;
                }
                if (memory.Length == 0) throw new SendProblem(400, "empty", "The app sent an empty file.");
                return memory.ToArray();
            }
        }

        static void WriteJson(HttpListenerResponse response, int status, Dictionary<string, object> value)
        {
            var bytes = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(value));
            response.StatusCode = status;
            response.ContentType = "application/json; charset=utf-8";
            response.ContentLength64 = bytes.Length;
            response.OutputStream.Write(bytes, 0, bytes.Length);
        }

        static Dictionary<string, object> ParseJson(string text)
        {
            try
            {
                return new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string, object>;
            }
            catch (Exception)
            {
                return null;
            }
        }

        static string ToHex(byte[] bytes)
        {
            return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        }

        void Log(string text)
        {
            if (Logged != null) Logged(text);
        }
    }
}
