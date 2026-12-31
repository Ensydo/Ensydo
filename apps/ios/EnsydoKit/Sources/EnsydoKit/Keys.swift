import Foundation

#if canImport(Security)
  import Security
#endif

/// Where the device's secrets are kept: the Keychain in the app, memory in tests and the demo.
public protocol KeyStore: Sendable {
  func read(_ name: String) throws -> Data?
  func write(_ name: String, _ value: Data) throws
  func delete(_ name: String) throws
}

public struct KeyStoreError: Error, Equatable {
  public let status: Int32
}

public final class MemoryKeys: KeyStore, @unchecked Sendable {
  private let lock = NSLock()
  private var values: [String: Data] = [:]
  public init() {}
  public func read(_ name: String) -> Data? { lock.withLock { values[name] } }
  public func write(_ name: String, _ value: Data) { lock.withLock { values[name] = value } }
  public func delete(_ name: String) { lock.withLock { values[name] = nil } }
}

/// Which access group the app's keys are in. One built with a team is in the group its Info.plist names.
/// One signed again on the way to a phone, with another team and bundle ID, isn't: iOS refuses that
/// group, and the keys go into the group iOS gives the app itself.
enum KeyGroup {
  /// `refused`: does iOS say the app isn't in that group? `own`: the group a new key lands in when
  /// none is said. Nil: there's none to use.
  static func pick(named: String?, refused: (String) -> Bool, own: () -> String?) -> String? {
    if let named, !named.isEmpty, !refused(named) { return named }
    guard let own = own(), fits(own) else { return nil }
    return own
  }

  /// An App Group can hold keys too, and the share extension could read them there.
  static func fits(_ group: String) -> Bool { !group.isEmpty && !group.hasPrefix("group.") }
}

#if canImport(Security)
  /// Generic passwords of this app. Readable once the phone was unlocked after a restart (a
  /// reminder's button works on the lock screen), on this device only: they're in no backup and
  /// don't move to a new phone.
  public struct Keychain: KeyStore {
    private let service: String
    private let group: String?
    /// `group`: the access group they're in, said on every call. An App Group can hold keys too, and
    /// what it holds the share extension could read.
    public init(service: String, group: String? = nil) {
      self.service = service
      self.group = group
    }

    /// The app's own, in `named` or, where that one is another team's, in the group iOS gives it. In
    /// neither, nothing is written: every call fails, and the app says that it can't open.
    public static func app(service: String, named: String?) -> Keychain {
      let group = KeyGroup.pick(
        named: named,
        refused: { group in
          do { _ = try Keychain(service: service, group: group).read("group") } catch {
            return (error as? KeyStoreError)?.status == errSecMissingEntitlement
          }
          return false
        }, own: { ownGroup(service: service) })
      return Keychain(service: service, group: group ?? named ?? "none")
    }

    /// Found by putting an entry there that says nothing, and taking it away again.
    private static func ownGroup(service: String) -> String? {
      let probe: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: service + ".group",
        kSecAttrAccount: "group", kSecUseDataProtectionKeychain: true,
      ]
      SecItemDelete(probe as CFDictionary)
      var add = probe
      add[kSecValueData] = Data()
      add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      add[kSecReturnAttributes] = true
      var out: CFTypeRef?
      guard SecItemAdd(add as CFDictionary, &out) == errSecSuccess else { return nil }
      SecItemDelete(probe as CFDictionary)
      return (out as? [CFString: Any])?[kSecAttrAccessGroup] as? String
    }

    private func query(_ name: String) -> [CFString: Any] {
      var q: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: name,
        kSecUseDataProtectionKeychain: true,
      ]
      if let group { q[kSecAttrAccessGroup] = group }
      return q
    }

    public func read(_ name: String) throws -> Data? {
      var q = query(name)
      q[kSecReturnData] = true
      var out: CFTypeRef?
      let status = SecItemCopyMatching(q as CFDictionary, &out)
      if status == errSecItemNotFound { return nil }
      // Not "no key": a new one would lock the user out of their data.
      guard status == errSecSuccess, let data = out as? Data else {
        throw KeyStoreError(status: status)
      }
      return data
    }

    public func write(_ name: String, _ value: Data) throws {
      let set: [CFString: Any] = [
        kSecValueData: value, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      ]
      var status = SecItemUpdate(query(name) as CFDictionary, set as CFDictionary)
      if status == errSecItemNotFound {
        status = SecItemAdd(query(name).merging(set) { _, new in new } as CFDictionary, nil)
      }
      guard status == errSecSuccess else { throw KeyStoreError(status: status) }
    }

    public func delete(_ name: String) throws {
      let status = SecItemDelete(query(name) as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw KeyStoreError(status: status)
      }
    }
  }
#endif
