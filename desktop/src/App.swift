// The app: the web app from inside the bundle in a web view, a strip across the top that says how it is connected, and the choice of that, which is
// made here and nowhere else.
import AppKit
import WebKit

/// the words for the two ways of connecting, in one place
enum Words {
    static let torOnly = "Tor only: every connection goes through Tor or does not happen. If Tor is down it waits; it never falls back."
    static let ordinary = "Ordinary connections: as in a web browser. Relays and sites see this Mac's address."
    static let needsTor = "Tor has to be running on this Mac. This app does not include it."
    static let notCovered = "Not covered: macOS checks server certificates itself, and while doing so can connect directly to an address written in a certificate. A hostile server, or a hostile Tor exit, can use that to learn this Mac's address."
    static let whoChooses = "The choice is made on this Mac, here. Nothing from a shared space, a link, a file or another member can change it."
}

/// the line across the top
final class Strip: NSView {
    enum Kind { case tor, waiting, trouble, ordinary }
    private let label = NSTextField(wrappingLabelWithString: "")
    private let button = NSButton(title: "Connections…", target: nil, action: nil)
    private var kind = Kind.ordinary

    init(target: AnyObject, action: Selector) {
        super.init(frame: .zero)
        button.target = target
        button.action = action
        button.bezelStyle = .rounded
        button.controlSize = .small
        label.font = .systemFont(ofSize: 12, weight: .semibold)
        label.isSelectable = false
        for view in [label, button] as [NSView] { view.translatesAutoresizingMaskIntoConstraints = false; addSubview(view) }
        label.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        button.setContentCompressionResistancePriority(.required, for: .horizontal)
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
            label.trailingAnchor.constraint(lessThanOrEqualTo: button.leadingAnchor, constant: -12),
            label.topAnchor.constraint(equalTo: topAnchor, constant: 7),
            label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -7),
            button.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
            button.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func show(_ text: String, _ kind: Kind) {
        self.kind = kind
        label.stringValue = text
        label.textColor = kind == .waiting ? .black : kind == .ordinary ? .labelColor : .white
        needsDisplay = true
        Probe.log("strip \(text)")
    }

    override func draw(_ dirtyRect: NSRect) {
        switch kind {
        case .tor: NSColor(srgbRed: 0.35, green: 0.18, blue: 0.52, alpha: 1).setFill()
        case .waiting: NSColor(srgbRed: 0.94, green: 0.71, blue: 0.16, alpha: 1).setFill()
        case .trouble: NSColor(srgbRed: 0.65, green: 0.12, blue: 0.10, alpha: 1).setFill()
        case .ordinary: NSColor.windowBackgroundColor.setFill()
        }
        bounds.fill()
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Foldbase"
    private var window: NSWindow!
    private var strip: Strip!
    private let content = NSView()
    private var mode: Mode?
    private var web: ShellWebView?
    private var pages: Pages?
    private var watch: TorWatch?
    private var check: SelfCheck?
    private var leaving = false

    private var folder: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent(Bundle.main.bundleIdentifier!)
    }
    private var modeFile: URL { folder.appendingPathComponent("connections.json") }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // the system adds these to an Edit menu by itself; dictation can send what is said to Apple
        UserDefaults.standard.register(defaults: ["NSDisabledDictationMenuItem": true, "NSDisabledCharacterPaletteMenuItem": true])
        NSApp.mainMenu = menus()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1160, height: 800), styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = name
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 480, height: 480)
        strip = Strip(target: self, action: #selector(explain))
        let root = NSView()
        for view in [strip!, content] as [NSView] { view.translatesAutoresizingMaskIntoConstraints = false; root.addSubview(view) }
        NSLayoutConstraint.activate([
            strip.topAnchor.constraint(equalTo: root.topAnchor),
            strip.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            strip.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            content.topAnchor.constraint(equalTo: strip.bottomAnchor),
            content.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            content.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            content.bottomAnchor.constraint(equalTo: root.bottomAnchor),
        ])
        window.contentView = root
        window.setContentSize(NSSize(width: 1160, height: 800))
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        if let chosen = Mode.read(modeFile) { start(chosen) } else { firstScreen() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    /// let the page finish writing what it has before the process goes
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let web = web, !leaving else { return .terminateNow }
        leaving = true
        var replied = false
        let reply = {
            if !replied { replied = true; NSApp.reply(toApplicationShouldTerminate: true) }
        }
        web.callAsyncJavaScript("if (window.ENGINE) await window.ENGINE.settle();", arguments: [:], in: nil, in: .page) { _ in reply() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: reply)
        return .terminateLater
    }

    // MARK: the first screen

    /// nothing has been chosen: no web view exists, so nothing is sent anywhere until it is
    private func firstScreen() {
        strip.show("Nothing is loaded or sent until you choose how this app connects.", .ordinary)
        func text(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight = .regular) -> NSTextField {
            let field = NSTextField(wrappingLabelWithString: s)
            field.font = .systemFont(ofSize: size, weight: weight)
            field.isSelectable = false
            field.preferredMaxLayoutWidth = 520
            return field
        }
        let tor = NSButton(title: "Use Tor only", target: self, action: #selector(firstTor))
        // neither is the default button: the window takes focus, and a Return typed for something else must not make this choice
        let ordinary = NSButton(title: "Use ordinary connections", target: self, action: #selector(firstOrdinary))
        let buttons = NSStackView(views: [tor, ordinary])
        buttons.spacing = 12
        let stack = NSStackView(views: [
            text("How should \(name) connect on this Mac?", 20, .bold),
            text("\(Words.torOnly) \(Words.needsTor)", 13),
            text(Words.notCovered, 12),
            text(Words.ordinary, 13),
            text(Words.whoChooses, 12),
            buttons,
        ])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 14
        place(stack)
        Probe.chooser { torOnly in self.chooseFirst(torOnly) }
    }

    private func place(_ view: NSView) {
        view.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(view)
        NSLayoutConstraint.activate([
            view.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            view.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            view.widthAnchor.constraint(lessThanOrEqualToConstant: 540),
            view.leadingAnchor.constraint(greaterThanOrEqualTo: content.leadingAnchor, constant: 24),
        ])
    }

    @objc private func firstTor() { chooseFirst(true) }
    @objc private func firstOrdinary() { chooseFirst(false) }

    private func chooseFirst(_ torOnly: Bool) {
        guard mode == nil else { return }
        let chosen = Mode(torOnly: torOnly, port: Probe.firstPort ?? Mode.defaultPort)
        guard save(chosen) else { return }
        start(chosen)
    }

    private func save(_ next: Mode) -> Bool {
        do { try next.write(modeFile); return true } catch {
            let alert = NSAlert(error: error)
            alert.messageText = "The choice could not be saved, so nothing was changed."
            alert.runModal()
            return false
        }
    }

    // MARK: loading

    private func start(_ chosen: Mode) {
        mode = chosen
        content.subviews.forEach { $0.removeFromSuperview() }
        guard chosen.torOnly else {
            strip.show("Not using Tor: this app is connecting ordinarily.", .ordinary)
            return load(WKWebViewConfiguration(), chosen)
        }
        strip.show("Tor only: getting ready. Nothing is sent or received yet.", .waiting)
        TorOnly.compileRules { rules in
            guard let rules = rules else { return self.refuse("the rules that block local addresses could not be set up") }
            self.check = SelfCheck()
            self.check!.run(rules: rules) { problem in
                self.check = nil
                Probe.log("self-check \(problem ?? "passed")")
                if let problem = problem { return self.refuse(problem) }
                let configuration = WKWebViewConfiguration()
                let missing = TorOnly.switchOff(configuration.preferences)
                guard missing.isEmpty else { return self.refuse("this macOS does not let the app switch off: \(missing.joined(separator: ", "))") }
                configuration.userContentController.add(rules)
                // set before the store is used for anything, and before there is a web view
                let store = WKWebsiteDataStore.default()
                store.proxyConfigurations = [TorOnly.proxy(port: chosen.port)]
                configuration.websiteDataStore = store
                self.forget(store) {
                    self.load(configuration, chosen)
                    self.watchTor(chosen.port)
                }
            }
        }
    }

    /// cookies and caches from before must not ride along: they would tie what is done through Tor to what was done from this Mac's own address.
    /// What the app keeps (its spaces, in IndexedDB and files) stays.
    private func forget(_ store: WKWebsiteDataStore, _ done: @escaping () -> Void) {
        let types: Set<String> = [WKWebsiteDataTypeCookies, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeFetchCache,
                                  WKWebsiteDataTypeServiceWorkerRegistrations, WKWebsiteDataTypeOfflineWebApplicationCache]
        store.removeData(ofTypes: types, modifiedSince: .distantPast, completionHandler: done)
    }

    private func load(_ configuration: WKWebViewConfiguration, _ chosen: Mode) {
        guard let key = WrappingKey.at(folder.appendingPathComponent("stored-keys.key")) else {
            return stop("Nothing is loaded.", "The file that protects this app's stored keys cannot be read or made, in \(folder.path). Nothing was changed: without that file the spaces kept here could not be opened.")
        }
        let root = Bundle.main.resourceURL!.appendingPathComponent("web")
        configuration.setURLSchemeHandler(SiteHandler(root: root, torOnly: chosen.torOnly), forURLScheme: Site.scheme)
        configuration.userContentController.addUserScript(Shell.script(torOnly: chosen.torOnly))
        Probe.configure(configuration)
        let view = ShellWebView(frame: content.bounds, configuration: configuration)
        view.torOnly = chosen.torOnly
        if chosen.torOnly { view.allowsLinkPreview = false }
        view.autoresizingMask = [.width, .height]
        pages = Pages(torOnly: chosen.torOnly, window: window, appName: name, wrappingKey: key)
        view.navigationDelegate = pages
        view.uiDelegate = pages
        content.addSubview(view)
        web = view
        view.load(URLRequest(url: URL(string: Site.home)!))
        window.makeFirstResponder(view)
    }

    /// Tor only cannot be made so here: nothing is loaded
    private func refuse(_ problem: String) {
        stop("Tor only: nothing is loaded.", "Tor only cannot be guaranteed on this Mac, because \(problem).\n\nNothing was loaded and nothing was sent. Your data is still on this Mac. You can change how the app connects in the Connections menu.")
    }

    private func stop(_ headline: String, _ why: String) {
        strip.show(headline, .trouble)
        let text = NSTextField(wrappingLabelWithString: why)
        text.preferredMaxLayoutWidth = 520
        place(text)
    }

    private func watchTor(_ port: UInt16) {
        watch = TorWatch(port: port)
        watch!.changed = { [weak self] up in
            guard let self = self else { return }
            if up {
                self.strip.show("Tor only: everything goes through the Tor port 127.0.0.1:\(port).", .tor)
                self.web?.evaluateJavaScript("window.ENGINE && window.ENGINE.syncOnce(), 0", completionHandler: nil)
            } else {
                self.strip.show("Tor only: Tor is not reachable at 127.0.0.1:\(port). Waiting: nothing is sent or received until it is.", .waiting)
            }
        }
        watch!.start()
    }

    // MARK: menus and changing the choice

    private func menus() -> NSMenu {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            let sub = NSMenu(title: title)
            items.forEach { sub.addItem($0) }
            holder.submenu = sub
            bar.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ flags: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = flags
            i.target = target
            return i
        }
        menu(name, [
            item("About \(name)", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            item("Hide \(name)", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(),
            item("Quit \(name)", #selector(NSApplication.terminate(_:)), "q"),
        ])
        menu("Edit", [
            item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        menu("View", [
            item("Reload", #selector(reload), "r", target: self), item("Back", #selector(back), "[", target: self),
        ])
        menu("Connections", [
            item("Tor Only", #selector(useTor), target: self), item("Ordinary Connections", #selector(useOrdinary), target: self), .separator(),
            item("Tor Port…", #selector(choosePort), target: self), item("What Tor Only Covers…", #selector(explain), target: self),
        ])
        menu("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Close", #selector(NSWindow.performClose(_:)), "w")])
        return bar
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(useTor) { item.state = mode?.torOnly == true ? .on : .off }
        if item.action == #selector(useOrdinary) { item.state = mode?.torOnly == false ? .on : .off }
        return true
    }

    @objc private func reload() { web?.reload() }
    @objc private func back() { web?.goBack() }
    @objc private func useTor() { change(torOnly: true) }
    @objc private func useOrdinary() { change(torOnly: false) }

    private func ask(_ title: String, _ text: String, _ yes: String, _ field: NSView? = nil, then: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.accessoryView = field
        alert.addButton(withTitle: yes)
        alert.addButton(withTitle: "Cancel")
        if let field = field { alert.window.initialFirstResponder = field }
        window.makeKeyAndOrderFront(nil)
        alert.beginSheetModal(for: window) { if $0 == .alertFirstButtonReturn { then() } }
    }

    private func change(torOnly: Bool) {
        guard var next = mode else { return chooseFirst(torOnly) }
        if next.torOnly == torOnly { return }
        next.torOnly = torOnly
        let title = torOnly ? "Switch to Tor only?" : "Stop using Tor?"
        let text = torOnly
            ? "\(Words.torOnly) \(Words.needsTor)\n\nServers this Mac has already talked to have seen its address, and can recognise your space when it comes back through Tor.\n\n\(Words.notCovered)\n\nThe app closes and opens again."
            : "This app will connect directly. Relays and sites see this Mac's address, and can tell it is the same one that came through Tor.\n\nThe app closes and opens again."
        ask(title, text, torOnly ? "Use Tor only" : "Connect directly") {
            if self.save(next) { self.startAgain() }
        }
    }

    @objc private func choosePort() {
        guard var next = mode else { return }
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 200, height: 24))
        field.stringValue = String(next.port)
        ask("Tor's SOCKS port on this Mac", "Tor uses 9050. Tor Browser, while it is open, uses 9150. The app trusts that what answers there is Tor.", "Save", field) {
            guard let port = UInt16(field.stringValue.trimmingCharacters(in: .whitespaces)), port > 0, port != next.port else { return }
            next.port = port
            if self.save(next) && next.torOnly { self.startAgain() } else { self.mode = next }
        }
    }

    @objc private func explain() {
        let alert = NSAlert()
        alert.messageText = mode?.torOnly == true ? "This app is set to Tor only" : "This app is not using Tor"
        alert.informativeText = """
        \(Words.torOnly) \(Words.needsTor)

        In Tor only, these are off: connections straight between devices, video from another device, passing addresses to other programs, Google sign-in, addresses on this Mac or your local network, and servers that other members added to a shared space.

        \(Words.notCovered)

        Also outside it: what macOS and other programs do on their own, and files you open from or save into iCloud Drive.

        \(Words.whoChooses) Use the Connections menu.
        """
        alert.addButton(withTitle: "OK")
        window.makeKeyAndOrderFront(nil)
        alert.beginSheetModal(for: window, completionHandler: nil)
    }

    /// a new process, so that no connection, worker or cache from the old way is left over
    private func startAgain() {
        let go = {
            let after = Process()
            after.executableURL = URL(fileURLWithPath: "/bin/sh")
            after.arguments = ["-c", "while /bin/kill -0 \"$0\" 2>/dev/null; do /bin/sleep 0.1; done; exec /usr/bin/open -n \"$1\"",
                               String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundlePath]
            try? after.run()
            NSApp.terminate(nil)
        }
        if let store = web?.configuration.websiteDataStore { forget(store, go) } else { go() }
    }
}
