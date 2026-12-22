// Reads the Mac window through its accessibility list and acts with real mouse and keyboard events. Same commands as windows-ui.cs.
import AppKit
import ApplicationServices
import Vision

let args = CommandLine.arguments
func value(_ item: AXUIElement, _ name: String) -> AnyObject? { var out: AnyObject?; return AXUIElementCopyAttributeValue(item, name as CFString, &out) == .success ? out : nil }
func post(_ event: CGEvent?) { event?.post(tap: .cghidEventTap); usleep(25_000) }
switch args[1] {
case "list", "reveal":
    guard AXIsProcessTrusted() else { FileHandle.standardError.write("macOS does not let this program read other windows\n".data(using: .utf8)!); exit(3) }
    var out: [[String: Any]] = [], items: [AXUIElement] = [], frame = CGRect.zero
    let kinds = ["AXTextField": "field", "AXTextArea": "field", "AXButton": "button", "AXLink": "button", "AXRadioButton": "button", "AXCheckBox": "button", "AXMenuItem": "button", "AXPopUpButton": "button"]
    func box(_ item: AXUIElement) -> CGRect {
        var point = CGPoint.zero, size = CGSize.zero
        if let p = value(item, kAXPositionAttribute) { AXValueGetValue(p as! AXValue, .cgPoint, &point) }
        if let s = value(item, kAXSizeAttribute) { AXValueGetValue(s as! AXValue, .cgSize, &size) }
        return CGRect(origin: point, size: size)
    }
    func walk(_ item: AXUIElement, _ depth: Int) {
        if depth > 60 || out.count > 6000 { return }
        var names: [String] = []
        for key in [kAXTitleAttribute, kAXDescriptionAttribute, "AXPlaceholderValue", kAXHelpAttribute, kAXValueAttribute] { if let text = value(item, key) as? String, !text.isEmpty { names.append(text) } }
        if let label = value(item, kAXTitleUIElementAttribute), CFGetTypeID(label) == AXUIElementGetTypeID() { for key in [kAXValueAttribute, kAXTitleAttribute] { if let text = value(label as! AXUIElement, key) as? String, !text.isEmpty { names.append(text) } } }
        let at = box(item), role = value(item, kAXRoleAttribute) as? String ?? ""
        out.append(["index": out.count, "kind": kinds[role] ?? "text", "names": names, "on": (value(item, kAXValueAttribute) as? Int) == 1, "x": at.minX, "y": at.minY, "w": at.width, "h": at.height, "seen": at.minY >= frame.minY && at.maxY <= frame.maxY && at.maxX <= frame.maxX])
        items.append(item)
        for child in value(item, kAXChildrenAttribute) as? [AXUIElement] ?? [] { walk(child, depth + 1) }
    }
    for window in value(AXUIElementCreateApplication(pid_t(args[2])!), kAXWindowsAttribute) as? [AXUIElement] ?? [] { frame = box(window); walk(window, 0) }
    if args[1] == "reveal" { AXUIElementPerformAction(items[Int(args[3])!], "AXScrollToVisible" as CFString) }
    else { print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!) }
case "read":
    let words = VNRecognizeTextRequest(); words.recognitionLevel = .accurate; words.recognitionLanguages = ["en-US"]
    try! VNImageRequestHandler(url: URL(fileURLWithPath: args[2])).perform([words])
    for line in words.results ?? [] { print(line.topCandidates(1).first?.string ?? "") }
case "front":
    NSRunningApplication(processIdentifier: pid_t(args[2])!)?.activate(options: [.activateAllWindows]); usleep(300_000)
case "click":
    let at = CGPoint(x: Double(args[2])!, y: Double(args[3])!)
    for kind in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { post(CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)) }
case "type":
    for letter in args[2] { for down in [true, false] { let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down); let units = Array(String(letter).utf16); event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units); post(event) } }
case "clear":
    for (key, flags) in [(CGKeyCode(0), CGEventFlags.maskCommand), (CGKeyCode(51), CGEventFlags())] { for down in [true, false] { let event = CGEvent(keyboardEventSource: nil, virtualKey: key, keyDown: down); event?.flags = flags; post(event) } }
default: exit(2)
}
