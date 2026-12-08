// What makes "Tor only" so. The proxy setting alone does not: tried on macOS 14.5, WebRTC sent UDP straight out, and requests to this machine or to
// the local network (including <link rel=preconnect>) went directly. Each of those is closed here, and SelfCheck tries them at every start.
// desktop/test watches the app's connections from outside. What is NOT closed is said in App.swift (Words.notCovered), which the app shows.
import Foundation
import Network
import WebKit

enum TorOnly {
    /// WebKit features that are switched off, by WebKit's own names. This is not public API: if one of `mustBeOff` is not there on this macOS, the
    /// app does not load in Tor only.
    static let mustBeOff = [
        "PeerConnectionEnabled",            // WebRTC: its UDP does not go through a SOCKS proxy
        "LinkPreconnect",                   // connected straight to local addresses, past the blocking rules
        "LinkPreconnectEarlyHintsEnabled",
        "LinkPrefetchEnabled",
        "DNSPrefetchingEnabled",
        "ServiceWorkersEnabled",            // a worker that outlives its page
        "SharedWorkerEnabled",
    ]
    /// off as well where this macOS has them: ways of handing something to the system or to another app
    static let alsoOff = [
        "WebTransportEnabled", "SpeechRecognitionEnabled", "SafeBrowsingEnabled", "WebShareEnabled", "ApplePayEnabled", "PushAPIEnabled",
        "NotificationsEnabled",
    ]

    /// returns those of `mustBeOff` that could not be switched off
    static func switchOff(_ preferences: WKPreferences) -> [String] {
        preferences.isFraudulentWebsiteWarningEnabled = false   // Apple's Safe Browsing asks about addresses outside the proxy
        let list = NSSelectorFromString("_features"), set = NSSelectorFromString("_setEnabled:forFeature:")
        let type: AnyObject = WKPreferences.self
        guard type.responds(to: list), preferences.responds(to: set),
              let features = type.perform(list)?.takeUnretainedValue() as? [NSObject] else { return mustBeOff }
        typealias Setter = @convention(c) (AnyObject, Selector, ObjCBool, AnyObject) -> Void
        let call = unsafeBitCast(preferences.method(for: set), to: Setter.self)
        var done = Set<String>()
        for feature in features {
            guard let key = feature.value(forKey: "key") as? String, mustBeOff.contains(key) || alsoOff.contains(key) else { continue }
            call(preferences, set, false, feature)
            done.insert(key)
        }
        return mustBeOff.filter { !done.contains($0) }
    }

    /// WebKit's content blocking rules. Addresses that name this machine or this network are refused, because macOS sends those directly whatever
    /// the proxy setting says. So is any address written as numbers: telling the local ones apart is not worth getting wrong.
    static var rules: String {
        var list: [[String: Any]] = []
        func block(_ filter: String, _ more: [String: Any] = [:]) {
            list.append(["trigger": more.merging(["url-filter": filter]) { a, _ in a }, "action": ["type": "block"]])
        }
        block("^https?:", ["resource-type": ["media"]])   // video and audio from an address: macOS's media loading is not to be trusted with it
        for scheme in ["^https?://", "^wss?://"] {   // regex-ok: address formats
            let host = scheme + "([^/@]*@)?"
            block(host + "[0-9.]+[:/]")                  // numbers (the browser writes every spelling of an IPv4 address this way)
            block(host + "\\[")                          // IPv6
            block(host + "[^./:\\[]+[.]?[:/]")           // a name with no dot: localhost, a machine on this network
            block(host + "[^/:]*[.]local[.]?[:/]")
            block(host + "[^/:]*[.]localhost[.]?[:/]")
        }
        let data = try! JSONSerialization.data(withJSONObject: list)
        return String(data: data, encoding: .utf8)!
    }

    static func compileRules(_ done: @escaping (WKContentRuleList?) -> Void) {
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "tor-only", encodedContentRuleList: rules) { list, _ in done(list) }
    }

    /// everything goes to the SOCKS port, with names left for it to look up, and nothing is tried another way if it does not answer
    static func proxy(port: UInt16) -> ProxyConfiguration {
        var proxy = ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!))
        proxy.allowFailover = false
        return proxy
    }
}

/// A listener on this machine only, for the self-check. It notes what reaches it. As a stand-in for Tor it answers far enough into SOCKS5 to hear
/// where a connection was meant to go, and then refuses it.
private final class Catcher {
    private let listener: NWListener
    private let socks: Bool
    var heard: (String) -> Void = { _ in }

    init(socks: Bool) throws {
        self.socks = socks
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        listener = try NWListener(using: parameters)
    }

    func start(_ ready: @escaping (UInt16) -> Void) {
        listener.stateUpdateHandler = { [weak self] state in
            if case .ready = state, let port = self?.listener.port { ready(port.rawValue) }
        }
        listener.newConnectionHandler = { [weak self] c in self?.take(c) }
        listener.start(queue: .main)
    }

    func stop() { listener.cancel() }

    private func take(_ c: NWConnection) {
        c.start(queue: .main)
        guard socks else {
            heard("a connection")
            return c.cancel()
        }
        c.receive(minimumIncompleteLength: 3, maximumLength: 64) { [weak self] greeting, _, _, _ in
            guard let greeting = greeting, greeting.first == 5 else {
                self?.heard("not SOCKS")
                return c.cancel()
            }
            c.send(content: Data([5, 0]), completion: .idempotent)
            c.receive(minimumIncompleteLength: 7, maximumLength: 512) { [weak self] request, _, _, _ in
                if let r = request.map({ [UInt8]($0) }), r.count >= 7 {
                    let name = r[3] == 3 && r.count >= 5 + Int(r[4]) ? String(decoding: r[5..<(5 + Int(r[4]))], as: UTF8.self) : "an address, not a name"
                    self?.heard(name)
                }
                c.send(content: Data([5, 5, 0, 1, 0, 0, 0, 0, 0, 0]), completion: .contentProcessed { _ in c.cancel() })
            }
        }
    }
}

/// Before anything is loaded in Tor only: a throwaway page, in an engine set up the way the app's is, with a stand-in for Tor. It has to be seen
/// that a request from this engine arrives at the proxy with its name not looked up, that WebRTC is not there, and that nothing reaches this
/// machine directly. If a later macOS changes any of that, the app says so and loads nothing.
final class SelfCheck: NSObject, WKScriptMessageHandler, WKURLSchemeHandler {
    private var web: WKWebView?
    private var tor: Catcher?
    private var bait: Catcher?
    private var done: ((String?) -> Void)?
    private var engine: String?
    private var asked = false
    private var direct = false
    private var baitPort: UInt16 = 0

    /// `done(nil)` if all of it held; otherwise what did not
    func run(rules: WKContentRuleList, done: @escaping (String?) -> Void) {
        self.done = done
        do {
            tor = try Catcher(socks: true)
            bait = try Catcher(socks: false)
        } catch {
            return finish("it could not be run (\(error.localizedDescription))")
        }
        tor!.heard = { [weak self] name in
            if name == "self-check.invalid" { self?.asked = true; self?.settle() }
        }
        bait!.heard = { [weak self] _ in self?.direct = true }
        bait!.start { [weak self] baitPort in
            self?.tor?.start { torPort in self?.load(torPort: torPort, baitPort: baitPort, rules: rules) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            self?.finish("a request from the web engine did not arrive at the proxy")
        }
    }

    private func load(torPort: UInt16, baitPort: UInt16, rules: WKContentRuleList) {
        guard web == nil, done != nil else { return }
        self.baitPort = baitPort
        Probe.log("self-check ports \(torPort) \(baitPort)")
        let configuration = WKWebViewConfiguration()
        let missing = TorOnly.switchOff(configuration.preferences)
        if !missing.isEmpty { return finish("this macOS does not let the app switch off: \(missing.joined(separator: ", "))") }
        let store = WKWebsiteDataStore.nonPersistent()
        store.proxyConfigurations = [TorOnly.proxy(port: torPort)]
        configuration.websiteDataStore = store
        configuration.userContentController.add(rules)
        configuration.userContentController.add(self, name: "check")
        configuration.setURLSchemeHandler(self, forURLScheme: Site.scheme)
        web = WKWebView(frame: .zero, configuration: configuration)
        web!.load(URLRequest(url: URL(string: Site.origin + "/self-check.html")!))
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let here = "127.0.0.1:\(baitPort)"
        let page = """
        <!doctype html><meta charset="utf-8"><script>
        var l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'http://\(here)'; document.head.appendChild(l);
        fetch('http://\(here)/fetch').catch(function () {});
        try { new WebSocket('ws://\(here)/socket'); } catch (e) {}
        fetch('https://self-check.invalid/').catch(function () {});
        webkit.messageHandlers.check.postMessage(typeof RTCPeerConnection + ' ' + typeof RTCDataChannel);
        </script>
        """
        let url = task.request.url!
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/html; charset=utf-8"])!)
        task.didReceive(Data(page.utf8))
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        engine = message.body as? String
        settle()
    }

    /// both halves have been heard from: give anything that goes the wrong way a moment to arrive, then judge
    private func settle() {
        guard asked, engine != nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { [weak self] in
            guard let self = self else { return }
            if self.engine != "undefined undefined" { return self.finish("WebRTC is still on in the web engine") }
            if self.direct { return self.finish("the web engine connected to this machine directly") }
            self.finish(nil)
        }
    }

    private func finish(_ problem: String?) {
        guard let done = done else { return }
        self.done = nil
        web?.configuration.userContentController.removeScriptMessageHandler(forName: "check")
        web = nil
        tor?.stop()
        bait?.stop()
        done(problem)
    }
}

/// Is anything answering as a SOCKS5 proxy on Tor's port? Asked every few seconds, on this machine only: it cannot tell whether what answers is Tor.
final class TorWatch {
    private let port: UInt16
    private var timer: Timer?
    private var last: Bool?
    var changed: (Bool) -> Void = { _ in }

    init(port: UInt16) { self.port = port }

    func start() {
        ask()
        timer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in self?.ask() }
    }

    private func ask() {
        let parameters = NWParameters.tcp
        parameters.preferNoProxies = true
        let c = NWConnection(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!, using: parameters)
        var answered = false
        let answer = { [weak self] (up: Bool) in
            guard !answered else { return }
            answered = true
            c.cancel()
            if self?.last != up { self?.last = up; self?.changed(up) }
        }
        c.stateUpdateHandler = { state in
            switch state {
            case .ready:
                c.send(content: Data([5, 1, 0]), completion: .contentProcessed { error in if error != nil { answer(false) } })
                c.receive(minimumIncompleteLength: 2, maximumLength: 2) { data, _, _, _ in answer(data.map { [UInt8]($0) } == [5, 0]) }
            case .waiting, .failed: answer(false)
            default: break
            }
        }
        c.start(queue: .main)
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { answer(false) }
    }
}
