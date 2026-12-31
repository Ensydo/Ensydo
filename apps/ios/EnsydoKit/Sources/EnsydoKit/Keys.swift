import Foundation

#if canImport(Security)
  import Security
  import os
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
/// group. The keys then go into the one that is the app's own identifier, which iOS gives every app and
/// no other has: not simply into the first the signature lists, for some tools write one there that all
/// the apps they signed share (`TEAM.*`, taken by its letters), and another tool lists another.
enum KeyGroup {
  /// `refused`: does iOS say the app isn't in that group? `first`: the one a new key lands in when none
  /// is said. Nil: there's none to use.
  static func pick(
    named: String?, app: String, refused: (String) -> Bool, first: () throws -> String
  ) rethrows -> String? {
    if let named, !named.isEmpty, !refused(named) { return named }
    let first = try first()
    guard fits(first) else { return nil }
    if let dot = first.firstIndex(of: "."), !app.isEmpty {
      let own = first[..<dot] + "." + app
      if !refused(own) { return own }
    }
    return first
  }

  /// An App Group can hold keys too, and the share extension could read them there.
  static func fits(_ group: String) -> Bool { !group.isEmpty && !group.hasPrefix("group.") }
}

/// Something found out once. A failure isn't kept: it's tried again the next time.
final class FoundOnce<Value: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private var value: Value?
  private let find: @Sendable () throws -> Value
  init(_ find: @escaping @Sendable () throws -> Value) { self.find = find }
  func get() throws -> Value {
    try lock.withLock {
      if let value { return value }
      let found = try find()
      value = found
      return found
    }
  }
}

#if canImport(Security)
  /// Generic passwords of this app. Readable once the phone was unlocked after a restart (a
  /// reminder's button works on the lock screen), on this device only: they're in no backup and
  /// don't move to a new phone.
  public struct Keychain: KeyStore {
    private let service: String
    private let group: FoundOnce<String?>
    /// `group`: the access group they're in, said on every call. An App Group can hold keys too, and
    /// what it holds the share extension could read.
    public init(service: String, group: String? = nil) {
      self.init(service, FoundOnce { group })
    }

    private init(_ service: String, _ group: FoundOnce<String?>) {
      self.service = service
      self.group = group
    }

    /// The app's own, in `named` or, where that one is another team's, in a group of `app`, its bundle
    /// ID as it runs. In neither, nothing is written: every call fails, and the app says that it can't
    /// open. Before the phone's first unlock since a restart that may not be known yet: then only that
    /// call fails.
    public static func app(service: String, named: String?, app: String) -> Keychain {
      Keychain(
        service,
        FoundOnce {
          let group = try KeyGroup.pick(
            named: named, app: app,
            refused: { group in
              do { _ = try Keychain(service: service, group: group).read("group") } catch {
                return (error as? KeyStoreError)?.status == errSecMissingEntitlement
              }
              return false
            }, first: { try firstGroup(service: service) })
          guard let group else { throw KeyStoreError(status: errSecMissingEntitlement) }
          #if DEBUG
            // scripts/ipad.sh looks for it.
            Logger(subsystem: service, category: "keys").notice("keys in \(group, privacy: .public)")
          #endif
          return group
        })
    }

    /// Found by putting an entry there that says nothing, and taking it away again.
    private static func firstGroup(service: String) throws -> String {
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
      let status = SecItemAdd(add as CFDictionary, &out)
      guard status == errSecSuccess else { throw KeyStoreError(status: status) }
      SecItemDelete(probe as CFDictionary)
      return (out as? [CFString: Any])?[kSecAttrAccessGroup] as? String ?? ""
    }

    private func query(_ name: String) throws -> [CFString: Any] {
      var q: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: name,
        kSecUseDataProtectionKeychain: true,
      ]
      if let group = try group.get() { q[kSecAttrAccessGroup] = group }
      return q
    }

    public func read(_ name: String) throws -> Data? {
      var q = try query(name)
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
      let query = try query(name)
      var status = SecItemUpdate(query as CFDictionary, set as CFDictionary)
      if status == errSecItemNotFound {
        status = SecItemAdd(query.merging(set) { _, new in new } as CFDictionary, nil)
      }
      guard status == errSecSuccess else { throw KeyStoreError(status: status) }
    }

    public func delete(_ name: String) throws {
      let status = SecItemDelete(try query(name) as CFDictionary)
      guard status == errSecSuccess || status == errSecItemNotFound else {
        throw KeyStoreError(status: status)
      }
    }
  }
#endif
