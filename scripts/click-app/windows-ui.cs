// Reads the Windows window through its accessibility list and acts with real mouse and keyboard events. Same commands as macos-ui.swift.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

static class WindowsUi {
  [StructLayout(LayoutKind.Sequential)] struct Mouse { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct Key { public ushort code, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Key key; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Either either; }
  [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  static void Send(Input input) { SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))); Thread.Sleep(20); }
  static void Button(uint flags) { var input = new Input { type = 0 }; input.either.mouse.flags = flags; Send(input); }
  static void Press(ushort code, ushort scan, uint flags) { var input = new Input { type = 1 }; input.either.key = new Key { code = code, scan = scan, flags = flags }; Send(input); }

  static AutomationElement Window(int pid) { return AutomationElement.RootElement.FindFirst(TreeScope.Children, new PropertyCondition(AutomationElement.ProcessIdProperty, pid)); }
  static List<AutomationElement> All(int pid) {
    var request = new CacheRequest { TreeScope = TreeScope.Element };
    foreach (var property in new[] { AutomationElement.NameProperty, AutomationElement.HelpTextProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty, ValuePattern.ValueProperty, SelectionItemPattern.IsSelectedProperty }) request.Add(property);
    var window = Window(pid); if (window == null) return new List<AutomationElement>();
    using (request.Activate()) return window.FindAll(TreeScope.Descendants, Condition.TrueCondition).Cast<AutomationElement>().ToList();
  }
  static string Kind(ControlType type) {
    if (type == ControlType.Edit || type == ControlType.Document) return "field";
    return new[] { ControlType.Button, ControlType.Hyperlink, ControlType.RadioButton, ControlType.CheckBox, ControlType.MenuItem, ControlType.TabItem, ControlType.SplitButton, ControlType.ListItem }.Contains(type) ? "button" : "text";
  }

  static int Main(string[] args) {
    SetProcessDPIAware(); Console.OutputEncoding = new System.Text.UTF8Encoding(false);
    if (args[0] == "list") {
      var window = Window(int.Parse(args[1])); if (window == null) { Console.Write("[]"); return 0; }
      var frame = window.Current.BoundingRectangle; var index = 0;
      Console.Write(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(All(int.Parse(args[1])).Select(item => {
        var box = item.Cached.BoundingRectangle; var empty = box.IsEmpty; var value = item.GetCachedPropertyValue(ValuePattern.ValueProperty, true) as string; var on = item.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true);
        return new { index = index++, kind = Kind(item.Cached.ControlType), names = new[] { item.Cached.Name, item.Cached.HelpText, value }.Where(text => !string.IsNullOrEmpty(text)).ToArray(), on = on is bool && (bool)on,
          x = empty ? 0 : box.X, y = empty ? 0 : box.Y, w = empty ? 0 : box.Width, h = empty ? 0 : box.Height, seen = !empty && !item.Cached.IsOffscreen && box.Bottom <= frame.Bottom && box.Top >= frame.Top };
      }).ToArray()));
    } else if (args[0] == "reveal") {
      object pattern; if (All(int.Parse(args[1]))[int.Parse(args[2])].TryGetCurrentPattern(ScrollItemPattern.Pattern, out pattern)) ((ScrollItemPattern)pattern).ScrollIntoView();
    } else if (args[0] == "front") {
      // Windows lets a program bring a window forward only right after a key press; F24 does nothing, while Alt would open the window's menu and stall it.
      var handle = new IntPtr(Window(int.Parse(args[1])).Current.NativeWindowHandle);
      if (GetForegroundWindow() != handle) { Press(0x87, 0, 0); Press(0x87, 0, 2); SetForegroundWindow(handle); Thread.Sleep(300); }
    } else if (args[0] == "click") {
      SetCursorPos((int)double.Parse(args[1]), (int)double.Parse(args[2])); Thread.Sleep(80); Button(0x0002); Button(0x0004);
    } else if (args[0] == "type") {
      foreach (var letter in args[1]) { Press(0, letter, 4); Press(0, letter, 6); }
    } else if (args[0] == "clear") {
      Press(0x11, 0, 0); Press(0x41, 0, 0); Press(0x41, 0, 2); Press(0x11, 0, 2); Press(0x2E, 0, 0); Press(0x2E, 0, 2);
    } else return 2;
    return 0;
  }
}
