import EnsydoGlance

/// What lies in EnsydoGlance, by the names the app knows it by.
public typealias DateFact = EnsydoGlance.DateFact
public typealias KeyStore = EnsydoGlance.KeyStore
public typealias KeyStoreError = EnsydoGlance.KeyStoreError
public typealias MemoryKeys = EnsydoGlance.MemoryKeys
#if canImport(Security)
  public typealias Keychain = EnsydoGlance.Keychain
#endif
