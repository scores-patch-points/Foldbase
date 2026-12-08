// A way for desktop/test to drive the app and see what it did. It is compiled only into the test build (build.sh --test, which also has its own
// bundle id, so it never touches the real app's data). In the app itself every call here is nothing, and the page has no message to send.
import AppKit
import WebKit

#if PROBE
final class Probe: NSObject, WKScriptMessageHandler {
    static let on = true
    /// desktop/test looks for this in the built binaries: it must be in the test build and in no other
    private static let marker = "foldbase-test-hook-is-compiled-into-this-build"
    private static let env = ProcessInfo.processInfo.environment
    private static let handler = Probe()
    private static var ran = false
    private static weak var web: WKWebView?

    static func log(_ line: @autoclosure () -> String) {
        guard let path = env["PROBE_LOG"] else { return }
        let data = Data((line() + "\n").utf8)
        if let file = FileHandle(forWritingAtPath: path) { file.seekToEndOfFile(); file.write(data); file.closeFile() } else { FileManager.default.createFile(atPath: path, contents: data) }
    }

    static var firstPort: UInt16? { env["PROBE_PORT"].flatMap { UInt16($0) } }

    static func chooser(_ pick: @escaping (Bool) -> Void) {
        log("first screen")
        if let path = env["PROBE_SHOT_FIRST"] { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { shot(path) { after() } } } else { after() }
        func after() { if let word = env["PROBE_CHOOSE"] { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { pick(word == "tor") } } }
    }

    static func configure(_ configuration: WKWebViewConfiguration) {
        log(marker)
        configuration.userContentController.add(handler, name: "probe")
    }

    /// the script is the body of an async function run in the page; what it returns is written to PROBE_OUT and, unless PROBE_STAY, the app quits
    static func loaded(_ view: WKWebView) {
        web = view
        guard !ran, let path = env["PROBE_SCRIPT"], let script = try? String(contentsOfFile: path) else { return }
        ran = true
        view.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            var out: Any
            switch result {
            case .success(let value): out = ["ok": value]
            case .failure(let error): out = ["error": String(describing: error)]
            }
            if let to = env["PROBE_OUT"], let data = try? JSONSerialization.data(withJSONObject: out, options: [.fragmentsAllowed, .prettyPrinted]) {
                FileManager.default.createFile(atPath: to, contents: data)
            }
            if env["PROBE_STAY"] == nil { NSApp.terminate(nil) }
        }
    }

    static func destination(_ name: String) -> URL? {
        env["PROBE_DIR"].map { URL(fileURLWithPath: $0).appendingPathComponent(name.replacingOccurrences(of: "/", with: "_")) }
    }

    static func menu(_ menu: NSMenu, before: @autoclosure () -> [String]) {
        log("menu before \(before().joined(separator: ",")) after \(menu.items.map { $0.isSeparatorItem ? "-" : $0.identifier?.rawValue ?? $0.title }.joined(separator: ","))")
        DispatchQueue.main.async { menu.cancelTrackingWithoutAnimation() }
    }

    /// the window as drawn: the app's own views, with the web view's picture laid over its place
    static func shot(_ path: String, _ done: @escaping () -> Void) {
        guard let root = NSApp.windows.first(where: { $0.isVisible })?.contentView,
              let image = root.bitmapImageRepForCachingDisplay(in: root.bounds) else { return done() }
        root.cacheDisplay(in: root.bounds, to: image)
        let save = { (page: NSImage?) in
            let whole = NSImage(size: root.bounds.size)
            whole.lockFocus()
            NSColor.windowBackgroundColor.setFill()
            root.bounds.fill()
            image.draw(in: root.bounds)
            if let page = page, let view = web { page.draw(in: view.convert(view.bounds, to: root)) }
            whole.unlockFocus()
            if let tiff = whole.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                FileManager.default.createFile(atPath: path, contents: png)
            }
            done()
        }
        if let view = web { view.takeSnapshot(with: nil) { page, _ in save(page) } } else { save(nil) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let said = message.body as? [String: Any], let view = Probe.web ?? message.webView else { return }
        if let line = said["log"] as? String { Probe.log("page \(line)") }
        if let path = said["shot"] as? String { Probe.shot(path) {} }
        if let at = said["rightClick"] as? [Double] { Probe.click(view, at, [.rightMouseDown]) }
        if let at = said["click"] as? [Double] { Probe.click(view, at, [.leftMouseDown, .leftMouseUp]) }
    }

    /// a click as the mouse would make it, at a point of the page
    private static func click(_ view: WKWebView, _ at: [Double], _ kinds: [NSEvent.EventType]) {
        guard at.count == 2, let window = view.window else { return }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        let point = view.convert(NSPoint(x: at[0], y: at[1]), to: nil)
        for kind in kinds {
            guard let event = NSEvent.mouseEvent(with: kind, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                 windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else { continue }
            switch kind {
            case .rightMouseDown: view.rightMouseDown(with: event)
            case .leftMouseDown: view.mouseDown(with: event)
            default: view.mouseUp(with: event)
            }
        }
    }
}
#else
enum Probe {
    static let on = false
    static var firstPort: UInt16? { nil }
    static func log(_ line: @autoclosure () -> String) {}
    static func chooser(_ pick: @escaping (Bool) -> Void) {}
    static func configure(_ configuration: WKWebViewConfiguration) {}
    static func loaded(_ view: WKWebView) {}
    static func destination(_ name: String) -> URL? { nil }
    static func menu(_ menu: NSMenu, before: @autoclosure () -> [String]) {}
}
#endif
