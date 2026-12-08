// How this Mac connects. Chosen here, on the app's first screen or in its Connections menu, and kept in a file that only the app writes. Nothing a web
// page, a link, a shared space, a file or another member does can reach it: the page has no message that sets it, and the app takes no address or
// argument that does.
import Foundation

struct Mode: Equatable {
    static let defaultPort: UInt16 = 9050

    /// every connection goes through Tor or does not happen
    var torOnly: Bool
    /// where Tor's SOCKS port is on this Mac
    var port: UInt16 = Mode.defaultPort

    /// what was chosen, or nil: nothing chosen yet, or a file that cannot be read. Then the app asks again, and loads nothing until it is told.
    static func read(_ file: URL) -> Mode? {
        guard let data = try? Data(contentsOf: file),
              let kept = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let word = kept["connections"] as? String, word == "tor" || word == "ordinary" else { return nil }
        var port = defaultPort
        if let number = kept["port"] {
            // a port that is not one means the file is not what was written: ask again rather than guess where Tor is
            guard let n = number as? Int, let p = UInt16(exactly: n), p > 0 else { return nil }
            port = p
        }
        return Mode(torOnly: word == "tor", port: port)
    }

    func write(_ file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let kept: [String: Any] = ["connections": torOnly ? "tor" : "ordinary", "port": Int(port)]
        try JSONSerialization.data(withJSONObject: kept, options: [.sortedKeys]).write(to: file, options: .atomic)
    }
}
