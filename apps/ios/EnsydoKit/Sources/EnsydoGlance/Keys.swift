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

  public init(status: Int32) {
    self.status = status
  }
}

public final class MemoryKeys: KeyStore, @unchecked Sendable {
  private let lock = NSLock()
  private var values: [String: Data] = [:]
  public init() {}
  public func read(_ name: String) -> Data? { lock.withLock { values[name] } }
  public func write(_ name: String, _ value: Data) { lock.withLock { values[name] = value } }
  public func delete(_ name: String) { lock.withLock { values[name] = nil } }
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
