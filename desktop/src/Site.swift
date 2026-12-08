// The app's pages as the web view sees them: the files inside the bundle, under an address that is nobody's server.
import Foundation
import WebKit

enum Site {
    static let scheme = "foldbase-app"
    static let host = "app"
    static let origin = "foldbase-app://app"
    static let home = origin + "/index.html"

    /// the file a path names, inside the bundle's web folder, or nil for nothing. No service worker: it exists to open the web app without a
    /// network, and these files are already here.
    static func asset(_ path: String) -> String? {
        guard path.hasPrefix("/") else { return nil }
        let full = path == "/" ? "/index.html" : path
        for part in full.dropFirst().split(separator: "/", omittingEmptySubsequences: false) {
            if part.isEmpty || part == "." || part == ".." || part.contains("\\") || part.contains("\0") { return nil }
        }
        return full == "/sw.js" ? nil : String(full.dropFirst())
    }

    static func mime(_ file: String) -> String {
        switch (file as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"   // a module runs only when it is served as script
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "webmanifest": return "application/manifest+json; charset=utf-8"
        case "wasm": return "application/wasm"   // nothing after it: streaming compilation wants exactly this
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "txt", "md": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }

    /// index.html takes two libraries from a public CDN while the page loads. In Tor only they are asked for without holding the page up, because
    /// Tor can be slow to answer, or not be there.
    static func unhurried(_ page: Data) -> Data {
        guard let text = String(data: page, encoding: .utf8) else { return page }
        return Data(text.replacingOccurrences(of: "<script src=\"https://cdn.jsdelivr.net/", with: "<script async src=\"https://cdn.jsdelivr.net/").utf8)
    }
}

final class SiteHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private let torOnly: Bool

    init(root: URL, torOnly: Bool) {
        self.root = root
        self.torOnly = torOnly
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        var status = 404, type = "text/plain; charset=utf-8", body = Data()
        if url.host == Site.host, let file = Site.asset(url.path), let data = try? Data(contentsOf: root.appendingPathComponent(file)) {
            status = 200
            type = Site.mime(file)
            body = torOnly && file == "index.html" ? Site.unhurried(data) : data
        }
        let headers = ["Content-Type": type, "Content-Length": String(body.count), "Cache-Control": "no-store"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(body)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
