// The web view and what it is allowed to hand to the rest of the Mac. In Tor only nothing is handed to another program to fetch: not a link, not a
// download from an address, not a "Look Up" or a "Search with" from the menu on selected text.
import AppKit
import UniformTypeIdentifiers
import WebKit

enum Shell {
    /// run at the start of every page and frame: says what this is and how it is connected, and cannot be changed by the page. In Tor only the
    /// things that are already off in the engine, or that hand data to the system, are taken off the page as well.
    static func script(torOnly: Bool) -> WKUserScript {
        let source = """
        (function () {
          Object.defineProperty(window, 'EODB_SHELL', { value: Object.freeze({ kind: 'mac', torOnly: \(torOnly) }), enumerable: true });
          try { delete window.PublicKeyCredential; } catch (e) {}   // passkeys need a web address, which this page does not have
          if (!\(torOnly)) return;
          ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport', 'SharedWorker', 'SpeechRecognition', 'webkitSpeechRecognition']
            .forEach(function (name) { try { delete window[name]; } catch (e) {} });
          ['geolocation', 'share', 'canShare', 'credentials'].forEach(function (name) { try { delete Navigator.prototype[name]; } catch (e) {} });
        })();
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: false)
    }

    /// the menu items kept in Tor only: they move text to and from the clipboard and nothing else
    static let menuKept: Set<String> = [
        "WKMenuItemIdentifierCopy", "WKMenuItemIdentifierCopyLink", "WKMenuItemIdentifierCopyImage", "WKMenuItemIdentifierCopyMediaLink",
        "WKMenuItemIdentifierPaste", "WKMenuItemIdentifierCut", "WKMenuItemIdentifierReload", "WKMenuItemIdentifierGoBack",
    ]

    static func keepOnlyLocal(_ menu: NSMenu) {
        for item in menu.items.reversed() where !item.isSeparatorItem && !menuKept.contains(item.identifier?.rawValue ?? "") { menu.removeItem(item) }
        // WebKit's own Cut has no identifier to keep it by, so where something can be pasted this one takes its place
        if let paste = menu.items.firstIndex(where: { $0.identifier?.rawValue == "WKMenuItemIdentifierPaste" }) {
            let cut = NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "")
            cut.identifier = NSUserInterfaceItemIdentifier("WKMenuItemIdentifierCut")
            menu.insertItem(cut, at: max(0, paste - 1))
        }
        for item in menu.items.reversed() where item.isSeparatorItem {
            let i = menu.index(of: item)
            if i == 0 || i == menu.numberOfItems - 1 || menu.items[i - 1].isSeparatorItem { menu.removeItem(item) }
        }
    }
}

final class ShellWebView: WKWebView {
    var torOnly = false

    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        let before = menu.items.map { $0.identifier?.rawValue ?? $0.title }
        if torOnly { Shell.keepOnlyLocal(menu) }
        Probe.menu(menu, before: before)
    }

    /// force click and three-finger tap: "Look Up", which asks Apple about the word
    override func quickLook(with event: NSEvent) {
        if !torOnly { super.quickLook(with: event) }
    }

    /// the Services menu sends selected text to other programs
    override func validRequestor(forSendType sendType: NSPasteboard.PasteboardType?, returnType: NSPasteboard.PasteboardType?) -> Any? {
        torOnly ? nil : super.validRequestor(forSendType: sendType, returnType: returnType)
    }
}

final class Pages: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let torOnly: Bool
    private weak var window: NSWindow?
    private let appName: String
    private let wrappingKey: Data
    private var downloads: [WKDownload] = []

    init(torOnly: Bool, window: NSWindow, appName: String, wrappingKey: Data) {
        self.torOnly = torOnly
        self.window = window
        self.appName = appName
        self.wrappingKey = wrappingKey
    }

    /// see WrappingKey.swift. Not public API: desktop/test checks that a rebuilt app still opens what the one before kept.
    @objc(_webCryptoMasterKeyForWebView:)
    func webCryptoMasterKey(_ webView: WKWebView) -> Data? { wrappingKey }

    private static func ownPage(_ url: URL) -> Bool { url.scheme == Site.scheme && url.host == Site.host }
    private static func inHand(_ url: URL) -> Bool { ["blob", "data", "about"].contains(url.scheme?.lowercased() ?? "") }

    // MARK: where the view may go

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        if action.shouldPerformDownload {   // <a download>
            let allowed = Pages.inHand(url) || Pages.ownPage(url) || !torOnly
            Probe.log("download \(allowed ? "allowed" : "refused") \(url.scheme ?? "")")
            return decisionHandler(allowed ? .download : .cancel)
        }
        guard let frame = action.targetFrame else { return decisionHandler(.allow) }   // a new window: createWebViewWith decides, and makes none
        if Pages.ownPage(url) || Pages.inHand(url) { return decisionHandler(.allow) }
        let web = ["http", "https"].contains(url.scheme?.lowercased() ?? "")
        if !frame.isMainFrame && web { return decisionHandler(.allow) }   // a frame inside a page, through the same engine and its rules
        decisionHandler(.cancel)   // the window only ever shows the app's own pages
        if action.navigationType == .linkActivated { outside(url) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.canShowMIMEType { return decisionHandler(.allow) }
        let url = response.response.url
        decisionHandler(url.map { Pages.inHand($0) || Pages.ownPage($0) } == true || !torOnly ? .download : .cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if Pages.ownPage(url) { webView.load(action.request) } else if !Pages.inHand(url) { outside(url) }
        }
        return nil
    }

    /// an address that is not one of the app's pages
    private func outside(_ url: URL) {
        Probe.log("outside \(torOnly ? "kept in the app" : "to the browser") \(url.absoluteString)")
        if Probe.on { return }
        if !torOnly {
            if ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") { NSWorkspace.shared.open(url) }
            return
        }
        let alert = NSAlert()
        alert.messageText = "Not opened"
        let shown = url.absoluteString.count > 300 ? String(url.absoluteString.prefix(300)) + "…" : url.absoluteString
        alert.informativeText = "Tor only: \(appName) does not hand addresses to other programs, because they would connect directly.\n\n\(shown)\n\nTo open it without giving away this Mac's address, copy it into Tor Browser."
        alert.addButton(withTitle: "Copy address")
        alert.addButton(withTitle: "Close")
        sheet(alert) { choice in
            guard choice == .alertFirstButtonReturn else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(url.absoluteString, forType: .string)
        }
    }

    // MARK: saving files

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { keep(download) }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { keep(download) }
    private func keep(_ download: WKDownload) { download.delegate = self; downloads.append(download) }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        if Probe.on { return completionHandler(Probe.destination(suggestedFilename)) }
        guard let window = window else { return completionHandler(nil) }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let url = panel.url else { return completionHandler(nil) }
            try? FileManager.default.removeItem(at: url)   // the panel already asked about replacing it
            completionHandler(url)
        }
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(torOnly ? .cancel : .allow)
    }

    func downloadDidFinish(_ download: WKDownload) { Probe.log("download finished"); downloads.removeAll { $0 === download } }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) { downloads.removeAll { $0 === download } }

    // MARK: the page's questions

    private func sheet(_ alert: NSAlert, _ done: @escaping (NSApplication.ModalResponse) -> Void) {
        if let window = window { alert.beginSheetModal(for: window, completionHandler: done) } else { done(alert.runModal()) }
    }

    private func asking(_ message: String, _ buttons: [String]) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = appName
        alert.informativeText = message
        buttons.forEach { alert.addButton(withTitle: $0) }
        return alert
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        Probe.log("alert \(message)")
        if Probe.on { return completionHandler() }
        sheet(asking(message, ["OK"])) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        Probe.log("confirm \(message)")
        if Probe.on { return completionHandler(true) }
        sheet(asking(message, ["OK", "Cancel"])) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        Probe.log("prompt \(prompt)")
        if Probe.on { return completionHandler(nil) }
        let alert = asking(prompt, ["OK", "Cancel"])
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 360, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        sheet(alert) { completionHandler($0 == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        guard let window = window else { return completionHandler(nil) }
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { Probe.loaded(webView) }
}
