// The parts of the Mac app that need no window: the stored choice, and which files are served. `node --test desktop/test/*.test.mjs` compiles and
// runs this with src/Mode.swift and src/Site.swift. The one argument is app/index.html.
import Foundation

var failed = 0, ran = 0
func check(_ ok: Bool, _ what: String) {
    ran += 1
    if !ok { failed += 1; print("not ok - \(what)") }
}

let folder = FileManager.default.temporaryDirectory.appendingPathComponent("foldbase-unit-\(UUID().uuidString)")
let file = folder.appendingPathComponent("connections.json")
check(Mode.read(file) == nil, "nothing is chosen before it is chosen")
try Mode(torOnly: true).write(file)
check(Mode.read(file) == Mode(torOnly: true, port: 9050), "Tor only is kept, on port 9050")
try Mode(torOnly: false, port: 9150).write(file)
check(Mode.read(file) == Mode(torOnly: false, port: 9150), "ordinary and another port are kept")
for bad in ["", "tor", "{}", "[]", "{\"connections\":\"TOR\"}", "{\"connections\":true}", "{\"connections\":\"tor\",\"port\":0}",
            "{\"connections\":\"tor\",\"port\":70000}", "{\"connections\":\"tor\",\"port\":\"9050\"}", "{\"torOnly\":false}"] {
    try bad.write(to: file, atomically: true, encoding: .utf8)
    check(Mode.read(file) == nil, "a file that does not say it properly is not guessed at: \(bad)")
}
try? FileManager.default.removeItem(at: folder)

let keyFile = folder.appendingPathComponent("keys/stored-keys.key")
let made = WrappingKey.at(keyFile)
check(made?.count == 16, "a key is made the first time")
check(WrappingKey.at(keyFile) == made, "and it is the same one after that")
check((try? FileManager.default.attributesOfItem(atPath: keyFile.path)[.posixPermissions] as? Int) == 0o600, "only this account can read it")
try Data([1, 2, 3]).write(to: keyFile)
check(WrappingKey.at(keyFile) == nil && (try? Data(contentsOf: keyFile)) == Data([1, 2, 3]), "one that cannot be used is left as it is")
try? FileManager.default.removeItem(at: folder)

check(Site.asset("/") == "index.html", "the front")
check(Site.asset("/vendor/pharos/core.mjs") == "vendor/pharos/core.mjs", "a module")
check(Site.asset("/sw.js") == nil, "no service worker")
for bad in ["/../x", "/a/../../x", "/./x", "//x", "/a\\..\\x", "x", "", "/a/"] { check(Site.asset(bad) == nil, "refused: \(bad)") }
check(Site.mime("a.mjs").hasPrefix("text/javascript"), "modules are script")
check(Site.mime("a.wasm") == "application/wasm", "wasm, exactly")

let page = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let before = String(decoding: page, as: UTF8.self), after = String(decoding: Site.unhurried(page), as: UTF8.self)
let tags = before.components(separatedBy: "<script src=\"https://").count - 1
check(tags == 2, "index.html loads two scripts from elsewhere, found \(tags)")
check(after.components(separatedBy: "<script async src=\"https://cdn.jsdelivr.net/").count - 1 == 2, "both are asked for without holding the page up")
check(after.replacingOccurrences(of: "<script async src=", with: "<script src=") == before, "and nothing else changes")

print("\(ran - failed) of \(ran) passed")
exit(failed == 0 ? 0 : 1)
