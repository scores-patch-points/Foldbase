// WebKit wraps the keys a page stores (CryptoKey objects in IndexedDB) with one master key. Left to itself it keeps that key in the login Keychain,
// tied to the exact signature of the program that made it. A rebuilt app, signed ad hoc, cannot use it, and the spaces kept by the build before it
// would not open (seen on macOS 14.5). So the app supplies the key itself, from a file only this account can read.
import Foundation
import Security

enum WrappingKey {
    /// the key in `file`, made there the first time. nil if there is one that cannot be read: it is never written over, because what it wraps
    /// could not be opened without it.
    static func at(_ file: URL) -> Data? {
        let files = FileManager.default
        if files.fileExists(atPath: file.path) {
            guard let key = try? Data(contentsOf: file), key.count == 16 else { return nil }
            return key
        }
        var bytes = [UInt8](repeating: 0, count: 16)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess,
              (try? files.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)) != nil,
              files.createFile(atPath: file.path, contents: Data(bytes), attributes: [.posixPermissions: 0o600]) else { return nil }
        return Data(bytes)
    }
}
