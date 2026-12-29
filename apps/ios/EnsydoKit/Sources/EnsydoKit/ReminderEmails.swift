import Foundation

/// Reminders by email: whether this server sends them to the account's address, and does.
public struct ReminderEmails: Hashable, Sendable {
  public let address: String
  /// Confirmed as the user's; until then nothing is sent there.
  public let confirmed: Bool
  public let on: Bool

  public init(address: String, confirmed: Bool, on: Bool) {
    self.address = address
    self.confirmed = confirmed
    self.on = on
  }
}

// @feature:reminders.email
extension Session {
  /// Nil: this server sends none, the account has no address, or the server wasn't reached.
  public func reminderEmails() async -> ReminderEmails? {
    guard server != nil, let told = try? await account("reminderEmails").get(),
      told["available"]?.bool == true, let address = told["email"]?.string
    else { return nil }
    return ReminderEmails(
      address: address, confirmed: told["verified"]?.bool == true, on: told["on"]?.bool == true)
  }

  /// Written in the app's language. Whether it worked.
  public func setReminderEmails(_ on: Bool) async -> Bool {
    let told = await account(
      "setReminderEmails", ["on": .bool(on), "locale": .string(Locality.current.language)])
    return (try? told.get()) != nil
  }

  /// After a sync: the server is told when reminders are due, for those emails and the user's other
  /// devices. The core sends times and tokens, never which task, and only once they changed.
  func remindersSynced() {
    guard server != nil else { return }
    send("reminder", "upload", [:])
  }
}
