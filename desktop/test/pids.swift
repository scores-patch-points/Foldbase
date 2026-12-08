// pids <pid>: that process and every process macOS holds it responsible for. WebKit does its networking in helper processes that are not the app's
// children, so this is how to know which ones to watch.
import Foundation

typealias Responsible = @convention(c) (pid_t) -> pid_t
guard CommandLine.arguments.count == 2, let want = pid_t(CommandLine.arguments[1]),
      let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid") else { exit(1) }
let responsible = unsafeBitCast(symbol, to: Responsible.self)
var all = [pid_t](repeating: 0, count: Int(proc_listallpids(nil, 0)) + 200)
let n = proc_listallpids(&all, Int32(all.count * MemoryLayout<pid_t>.size))
print(want)
for pid in all.prefix(Int(n)) where pid > 0 && pid != want && responsible(pid) == want { print(pid) }
