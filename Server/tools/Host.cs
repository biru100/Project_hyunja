using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

class Host {
    // The console, game and Quick Tunnel share a lifetime even on window close.
    [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr data, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    static void AttachConsoleJob() {
        var job = CreateJobObject(IntPtr.Zero, null);
        // x64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, BasicLimitInformation.LimitFlags
        var limits = new byte[144];
        BitConverter.GetBytes(0x2000).CopyTo(limits, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        var data = Marshal.AllocHGlobal(limits.Length);
        try {
            Marshal.Copy(limits,0,data,limits.Length);
            if (!SetInformationJobObject(job,9,data,limits.Length) ||
                !AssignProcessToJobObject(job,Process.GetCurrentProcess().Handle))
                throw new Exception("방장 프로그램을 일반 Windows 데스크톱에서 실행하세요.");
        } finally { Marshal.FreeHGlobal(data); }
    }

    static bool Verified(string path, string digest) {
        if (!File.Exists(path)) return false;
        using (var file = File.OpenRead(path))
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(file)).Replace("-","") == digest;
    }

    static string Runtime(string root, string name, string url, string digest) {
        string path = Path.Combine(root,name + "-" + digest.Substring(0,12) + ".exe");
        if (Verified(path,digest)) return path;
        Console.WriteLine(name + " 다운로드 중 (최초 1회)");
        string temp = path + Guid.NewGuid().ToString("N") + ".part";
        try {
            using (var client = new WebClient()) {
                client.Headers[HttpRequestHeader.UserAgent] = "HyunjaHost/1";
                client.DownloadFile(url,temp);
            }
            if (!Verified(temp,digest)) throw new Exception(name + " 다운로드 검증 실패");
            if (!Verified(path,digest)) {
                if (File.Exists(path)) File.Delete(path);
                File.Move(temp,path);
            }
            return path;
        } finally { File.Delete(temp); }
    }

    static int Main(string[] args) {
        Console.OutputEncoding = Encoding.UTF8;
        try {
            AttachConsoleJob();
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"HyunjaHost");
            Directory.CreateDirectory(root);
            string node = Runtime(root,"Node","https://nodejs.org/dist/v24.24.0/win-x64/node.exe",
                "48D1892809AC34D21AED7B21B3FBF6D6A4273B34A6637215E02F2D8FCEFCB38E");
            string tunnel = Runtime(root,"Cloudflare","https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-windows-amd64.exe",
                "6957105ACAF646BD45A85F651057BDE93738A7124DC41D6324F8ABFE530A7264");
            string dir = Path.Combine(root,"game-__VERSION__");
            // Extract from the embedded archive before each launch to restore missing files.
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("game.zip"))
            using (var zip = new ZipArchive(stream,ZipArchiveMode.Read)) {
                foreach (var entry in zip.Entries) {
                    if (entry.Name.Length == 0) continue;
                    var target = Path.Combine(dir,entry.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    entry.ExtractToFile(target,true);
                }
            }
            var info = new ProcessStartInfo(node,"src/portable.js") { WorkingDirectory=dir, UseShellExecute=false };
            if (Array.IndexOf(args,"--no-browser") >= 0) info.Arguments += " --no-browser";
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("NODE_PATH");
            info.EnvironmentVariables["HYUNJA_TUNNEL"] = tunnel;
            using (var server = Process.Start(info)) {
                server.WaitForExit();
                if (server.ExitCode == 0) return 0;
            }
        } catch (Exception e) { Console.Error.WriteLine(e.Message); }
        Console.Error.WriteLine("인터넷 연결을 확인하고 다시 실행하세요. Enter 키를 누르면 종료합니다.");
        Console.ReadLine();
        return 1;
    }
}
