# Helper de DualMind para controlar raton y teclado (Computer Use) en Windows.
# Protocolo: una peticion JSON por linea en stdin, una respuesta JSON por linea en stdout.
# Los textos llegan en base64 (UTF-8) para no depender de la codificacion de la consola.
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

$src = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class DMInput {
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern short VkKeyScan(char ch);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint MOVE = 0x0001, LEFTDOWN = 0x0002, LEFTUP = 0x0004, RIGHTDOWN = 0x0008, RIGHTUP = 0x0010;
  const uint MIDDLEDOWN = 0x0020, MIDDLEUP = 0x0040, WHEEL = 0x0800, HWHEEL = 0x1000, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
  const uint KEYUP = 0x0002, UNICODE = 0x0004, EXTENDED = 0x0001;

  public static string Init() {
    bool ok = false;
    try { ok = SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
    if (!ok) { try { SetProcessDPIAware(); } catch { } }
    return "true";
  }

  public static string Json(string s) {
    if (s == null) return "null";
    StringBuilder sb = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"') sb.Append("\\\"");
      else if (c == '\\') sb.Append("\\\\");
      else if (c < 32 || c > 126) sb.Append("\\u").Append(((int)c).ToString("x4"));
      else sb.Append(c);
    }
    return sb.Append("\"").ToString();
  }

  static void Send(INPUT[] inputs) { SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT Mouse(uint flags, int dx, int dy, uint data) {
    INPUT i = new INPUT(); i.type = INPUT_MOUSE; i.U.mi.dx = dx; i.U.mi.dy = dy; i.U.mi.mouseData = data; i.U.mi.dwFlags = flags; return i;
  }
  static INPUT Key(ushort vk, ushort scan, uint flags) {
    INPUT i = new INPUT(); i.type = INPUT_KEYBOARD; i.U.ki.wVk = vk; i.U.ki.wScan = scan; i.U.ki.dwFlags = flags; return i;
  }

  public static string MoveTo(int x, int y) {
    SetCursorPos(x, y);
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int nx = (int)Math.Round((x - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ny = (int)Math.Round((y - vy) * 65535.0 / Math.Max(1, vh - 1));
    Send(new INPUT[] { Mouse(MOVE | ABSOLUTE | VIRTUALDESK, nx, ny, 0) });
    return "true";
  }

  static uint DownFlag(string b) { return b == "right" ? RIGHTDOWN : b == "middle" ? MIDDLEDOWN : LEFTDOWN; }
  static uint UpFlag(string b) { return b == "right" ? RIGHTUP : b == "middle" ? MIDDLEUP : LEFTUP; }

  public static string Click(int x, int y, string button, int count) {
    MoveTo(x, y);
    Thread.Sleep(50);
    int n = Math.Max(1, count);
    for (int c = 0; c < n; c++) {
      Send(new INPUT[] { Mouse(DownFlag(button), 0, 0, 0) });
      Thread.Sleep(30);
      Send(new INPUT[] { Mouse(UpFlag(button), 0, 0, 0) });
      if (c < n - 1) Thread.Sleep(70);
    }
    return "true";
  }

  public static string Button(string button, bool down) {
    Send(new INPUT[] { Mouse(down ? DownFlag(button) : UpFlag(button), 0, 0, 0) });
    return "true";
  }

  public static string Drag(int x1, int y1, int x2, int y2) {
    MoveTo(x1, y1);
    Thread.Sleep(80);
    Send(new INPUT[] { Mouse(LEFTDOWN, 0, 0, 0) });
    Thread.Sleep(100);
    int steps = 24;
    for (int s = 1; s <= steps; s++) {
      MoveTo(x1 + (x2 - x1) * s / steps, y1 + (y2 - y1) * s / steps);
      Thread.Sleep(14);
    }
    Thread.Sleep(100);
    Send(new INPUT[] { Mouse(LEFTUP, 0, 0, 0) });
    return "true";
  }

  public static string Scroll(int x, int y, int dx, int dy) {
    MoveTo(x, y);
    Thread.Sleep(40);
    for (int i = 0; i < Math.Abs(dy); i++) { Send(new INPUT[] { Mouse(WHEEL, 0, 0, unchecked((uint)((dy > 0 ? 1 : -1) * 120))) }); Thread.Sleep(20); }
    for (int i = 0; i < Math.Abs(dx); i++) { Send(new INPUT[] { Mouse(HWHEEL, 0, 0, unchecked((uint)((dx > 0 ? 1 : -1) * 120))) }); Thread.Sleep(20); }
    return "true";
  }

  static bool IsExtended(ushort vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2C || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x5D || vk == 0x6F || vk == 0x90 || vk == 0xA3 || vk == 0xA5;
  }
  static void Press(ushort vk, bool up) { Send(new INPUT[] { Key(vk, 0, (up ? KEYUP : 0) | (IsExtended(vk) ? EXTENDED : 0)) }); }
  static void Tap(ushort vk) { Press(vk, false); Thread.Sleep(20); Press(vk, true); }

  public static string TypeText(string text) {
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') Tap(0x0D);
      else if (ch == '\t') Tap(0x09);
      else Send(new INPUT[] { Key(0, ch, UNICODE), Key(0, ch, UNICODE | KEYUP) });
      Thread.Sleep(5);
    }
    return "true";
  }

  static Dictionary<string, ushort> names = null;
  static Dictionary<string, ushort> Names() {
    if (names != null) return names;
    Dictionary<string, ushort> d = new Dictionary<string, ushort>();
    d["ctrl"] = 0x11; d["control"] = 0x11; d["shift"] = 0x10; d["alt"] = 0x12; d["altgr"] = 0xA5;
    d["win"] = 0x5B; d["windows"] = 0x5B; d["meta"] = 0x5B; d["cmd"] = 0x5B; d["super"] = 0x5B; d["start"] = 0x5B;
    d["enter"] = 0x0D; d["return"] = 0x0D; d["tab"] = 0x09; d["esc"] = 0x1B; d["escape"] = 0x1B; d["space"] = 0x20; d["spacebar"] = 0x20;
    d["backspace"] = 0x08; d["delete"] = 0x2E; d["del"] = 0x2E; d["supr"] = 0x2E; d["insert"] = 0x2D; d["ins"] = 0x2D;
    d["home"] = 0x24; d["inicio"] = 0x24; d["end"] = 0x23; d["fin"] = 0x23; d["pageup"] = 0x21; d["pgup"] = 0x21; d["pagedown"] = 0x22; d["pgdn"] = 0x22;
    d["up"] = 0x26; d["down"] = 0x28; d["left"] = 0x25; d["right"] = 0x27; d["arrowup"] = 0x26; d["arrowdown"] = 0x28; d["arrowleft"] = 0x25; d["arrowright"] = 0x27;
    d["printscreen"] = 0x2C; d["prtsc"] = 0x2C; d["capslock"] = 0x14; d["numlock"] = 0x90; d["scrolllock"] = 0x91; d["pause"] = 0x13;
    d["menu"] = 0x5D; d["apps"] = 0x5D; d["contextmenu"] = 0x5D;
    d["volumeup"] = 0xAF; d["volumedown"] = 0xAE; d["volumemute"] = 0xAD; d["mute"] = 0xAD; d["playpause"] = 0xB3; d["nexttrack"] = 0xB0; d["prevtrack"] = 0xB1;
    d["plus"] = 0xBB; d["minus"] = 0xBD; d["comma"] = 0xBC; d["period"] = 0xBE;
    for (int i = 1; i <= 24; i++) d["f" + i] = (ushort)(0x70 + i - 1);
    for (int i = 0; i <= 9; i++) d["num" + i] = (ushort)(0x60 + i);
    names = d;
    return d;
  }

  public static string KeyCombo(string combo, int repeat) {
    string c = (combo ?? "").Trim();
    if (c.Length == 0) throw new Exception("Empty key combination");
    List<string> parts = new List<string>();
    // "ctrl++" -> ctrl, +
    if (c.EndsWith("++")) { parts.AddRange(c.Substring(0, c.Length - 2).Split('+')); parts.Add("+"); }
    else if (c == "+") parts.Add("+");
    else parts.AddRange(c.Split('+'));
    List<ushort> vks = new List<ushort>();
    bool shift = false, ctrl = false, alt = false;
    foreach (string raw in parts) {
      string p = raw.Trim();
      if (p.Length == 0) continue;
      string low = p.ToLowerInvariant();
      ushort vk;
      if (Names().TryGetValue(low, out vk)) {
        if (vk == 0x10) shift = true; if (vk == 0x11) ctrl = true; if (vk == 0x12) alt = true;
        vks.Add(vk);
      } else if (p.Length == 1) {
        short r = VkKeyScan(p[0]);
        if (r == -1) throw new Exception("Key not available on this keyboard layout: " + p);
        ushort code = (ushort)(r & 0xff);
        int mods = (r >> 8) & 0xff;
        if ((mods & 1) != 0 && !shift) { vks.Insert(0, 0x10); shift = true; }
        if ((mods & 2) != 0 && !ctrl) { vks.Insert(0, 0x11); ctrl = true; }
        if ((mods & 4) != 0 && !alt) { vks.Insert(0, 0x12); alt = true; }
        vks.Add(code);
      } else {
        throw new Exception("Unknown key: " + p);
      }
    }
    int times = Math.Max(1, repeat);
    for (int t = 0; t < times; t++) {
      foreach (ushort vk in vks) { Press(vk, false); Thread.Sleep(15); }
      for (int i = vks.Count - 1; i >= 0; i--) { Press(vks[i], true); Thread.Sleep(15); }
      if (t < times - 1) Thread.Sleep(40);
    }
    return "true";
  }

  public static string Cursor() {
    POINT p; GetCursorPos(out p);
    return "{\"x\":" + p.X + ",\"y\":" + p.Y + "}";
  }

  static bool Usable(IntPtr h) {
    if (!IsWindowVisible(h)) return false;
    if (GetWindowTextLength(h) == 0) return false;
    int cloaked = 0;
    try { DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch { }
    if (cloaked != 0) return false;
    int ex = GetWindowLong(h, -20);
    if ((ex & 0x80) != 0) return false; // WS_EX_TOOLWINDOW
    return true;
  }
  static string TitleOf(IntPtr h) {
    int len = GetWindowTextLength(h);
    StringBuilder t = new StringBuilder(len + 2);
    GetWindowText(h, t, len + 2);
    return t.ToString();
  }
  static string ProcessOf(IntPtr h, out uint pid) {
    GetWindowThreadProcessId(h, out pid);
    try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
  }

  public static string ListWindows() {
    StringBuilder sb = new StringBuilder("[");
    bool first = true;
    IntPtr fg = GetForegroundWindow();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!Usable(h)) return true;
      uint pid;
      string pname = ProcessOf(h, out pid);
      RECT r; GetWindowRect(h, out r);
      if (!first) sb.Append(",");
      first = false;
      sb.Append("{\"handle\":").Append(h.ToInt64())
        .Append(",\"title\":").Append(Json(TitleOf(h)))
        .Append(",\"process\":").Append(Json(pname))
        .Append(",\"pid\":").Append(pid)
        .Append(",\"minimized\":").Append(IsIconic(h) ? "true" : "false")
        .Append(",\"focused\":").Append(h == fg ? "true" : "false")
        .Append(",\"x\":").Append(r.Left).Append(",\"y\":").Append(r.Top)
        .Append(",\"w\":").Append(r.Right - r.Left).Append(",\"h\":").Append(r.Bottom - r.Top)
        .Append("}");
      return true;
    }, IntPtr.Zero);
    return sb.Append("]").ToString();
  }

  public static string Focus(string match) {
    string m = (match ?? "").Trim().ToLowerInvariant();
    if (m.Length == 0) throw new Exception("Missing window name");
    IntPtr found = IntPtr.Zero;
    long handle = 0;
    if (m.StartsWith("#")) long.TryParse(m.Substring(1), out handle);
    // 1) handle exacto, 2) nombre de proceso, 3) titulo que contiene el texto
    for (int pass = 0; pass < 3 && found == IntPtr.Zero; pass++) {
      int currentPass = pass;
      EnumWindows(delegate (IntPtr h, IntPtr l) {
        if (!Usable(h)) return true;
        bool hit = false;
        if (currentPass == 0) hit = handle != 0 && h.ToInt64() == handle;
        else if (currentPass == 1) { uint pid; string pn = ProcessOf(h, out pid).ToLowerInvariant(); hit = pn == m || pn + ".exe" == m; }
        else hit = TitleOf(h).ToLowerInvariant().Contains(m);
        if (hit) { found = h; return false; }
        return true;
      }, IntPtr.Zero);
    }
    if (found == IntPtr.Zero) return "null";
    if (IsIconic(found)) ShowWindow(found, 9);
    // Truco habitual para que Windows permita cambiar el primer plano.
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(found);
    BringWindowToTop(found);
    return Json(TitleOf(found));
  }
}
'@

Add-Type -TypeDefinition $src -Language CSharp
[void][DMInput]::Init()
[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

function Dec([string]$b64) {
  if (-not $b64) { return '' }
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = 0
  try {
    $r = $line | ConvertFrom-Json
    $id = [int]$r.id
    switch ($r.op) {
      'move'    { $res = [DMInput]::MoveTo([int]$r.x, [int]$r.y) }
      'click'   { $res = [DMInput]::Click([int]$r.x, [int]$r.y, [string]$r.button, [int]$r.count) }
      'button'  { $res = [DMInput]::Button([string]$r.button, [bool]$r.down) }
      'drag'    { $res = [DMInput]::Drag([int]$r.x, [int]$r.y, [int]$r.x2, [int]$r.y2) }
      'scroll'  { $res = [DMInput]::Scroll([int]$r.x, [int]$r.y, [int]$r.dx, [int]$r.dy) }
      'type'    { $res = [DMInput]::TypeText((Dec $r.text)) }
      'key'     { $res = [DMInput]::KeyCombo((Dec $r.keys), [int]$r.repeat) }
      'cursor'  { $res = [DMInput]::Cursor() }
      'windows' { $res = [DMInput]::ListWindows() }
      'focus'   { $res = [DMInput]::Focus((Dec $r.match)) }
      'ping'    { $res = 'true' }
      default   { throw "Unknown op: $($r.op)" }
    }
    [Console]::Out.WriteLine('{"id":' + $id + ',"ok":true,"result":' + $res + '}')
  } catch {
    [Console]::Out.WriteLine('{"id":' + $id + ',"ok":false,"error":' + [DMInput]::Json($_.Exception.Message) + '}')
  }
  [Console]::Out.Flush()
}
