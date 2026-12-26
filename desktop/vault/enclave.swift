// The Mac's security chip, asked for one thing: a key that works only after Touch ID or the Mac's password.
//   enclave make   -> {"blob","pub"}      a new key. The blob is useless on another Mac, or without the person.
//   enclave open   <- {"blob","eph","to","id","kind"}  -> {"eph","box"}     the shared secret, sealed to the vault. It never leaves here in the clear.
// Everything goes through pipes. Nothing is written, and nothing but the answer is printed. On failure: {"error": "<one word>"} and exit 1.
// The key is always made with .userPresence: one made without it can be used by any program that has the blob (checked on macOS 14.5).
import CryptoKit
import Foundation
import LocalAuthentication
import Security

func out(_ o: [String: String]) { FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: o)) }
func stop(_ why: String) -> Never { out(["error": why]); exit(1) }
func why(_ e: Error) -> String {
  let n = e as NSError, under = (n.userInfo[NSUnderlyingErrorKey] as? NSError)?.code
  for c in [n.code, under ?? 0] {
    if c == -25308 { return "locked" }                                     // the Mac's screen is locked
    if [-2, -4, -9, -128].contains(c) { return "cancelled" }               // the person, the system or the app said stop
    if [-1, -8, -25293].contains(c) { return "refused" }                   // not the right finger or password
  }
  return "failed"
}
let words = ["open": "open your Foldbase data", "setup": "check that Touch ID can open your Foldbase data"]   // fixed: a caller cannot put its own words in the prompt

guard CommandLine.arguments.count == 2 else { stop("usage") }
guard SecureEnclave.isAvailable else { stop("unavailable") }
switch CommandLine.arguments[1] {
case "make":
  guard LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { stop("unavailable") }   // no password on this Mac: nothing to ask for
  guard let rule = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil) else { stop("failed") }
  do {
    let k = try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: rule)
    out(["blob": k.dataRepresentation.base64EncodedString(), "pub": k.publicKey.x963Representation.base64EncodedString()])
  } catch { stop(why(error)) }
case "open":
  guard let j = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: String],
    let blob = Data(base64Encoded: j["blob"] ?? ""), let eph = Data(base64Encoded: j["eph"] ?? ""), let to = Data(base64Encoded: j["to"] ?? ""),
    let id = j["id"], let reason = words[j["kind"] ?? ""],
    let ephKey = try? P256.KeyAgreement.PublicKey(x963Representation: eph), let toKey = try? P256.KeyAgreement.PublicKey(x963Representation: to) else { stop("usage") }
  let ctx = LAContext()
  ctx.localizedReason = reason
  ctx.touchIDAuthenticationAllowableReuseDuration = 0                       // a touch that unlocked the Mac a moment ago does not count
  do {
    let k = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob, authenticationContext: ctx)
    let shared = try k.sharedSecretFromKeyAgreement(with: ephKey)
    let mine = P256.KeyAgreement.PrivateKey(), pub = mine.publicKey.x963Representation
    let lock = try mine.sharedSecretFromKeyAgreement(with: toKey).hkdfDerivedSymmetricKey(using: SHA256.self, salt: pub, sharedInfo: Data("foldbase-vault/answer/1".utf8), outputByteCount: 32)
    let box = try shared.withUnsafeBytes { try AES.GCM.seal(Data($0), using: lock, authenticating: Data(id.utf8)) }
    out(["eph": pub.base64EncodedString(), "box": box.combined!.base64EncodedString()])
  } catch { stop(why(error)) }
default: stop("usage")
}
