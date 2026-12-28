import Foundation
import Observation

/// What a person sent the Ensydo team, with the answers.
public struct FeedbackThread: Hashable, Sendable, Decodable, Identifiable {
  public struct Message: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// The team's; otherwise the person's own.
    public let team: Bool
    public let text: String
    /// ISO, as the server wrote it.
    public let at: String
    /// Kept on this phone until it can go.
    public let waiting: Bool
    /// Refused for good.
    public let failed: Bool
    /// A picture went with it.
    public let screenshot: Bool
    public let error: Bool
  }
  public let id: String
  /// `waiting`, `failed`, `sent`, `replied`, `fixed`
  public let status: String
  /// The version it's fixed in.
  public let fixedIn: String?
  public let createdAt: String
  public let messages: [Message]
}

/// What "Include device info" sends, all of it shown before. Never tasks, never keys.
public struct FeedbackDevice: Hashable, Sendable {
  public let version: String
  public let platform: String
  public let device: String?
  public let language: String

  public init(version: String, platform: String, device: String?, language: String) {
    self.version = version
    self.platform = platform
    self.device = device
    self.language = language
  }

  var json: JSON {
    [
      "version": .string(version), "platform": .string(platform), "device": JSON(device),
      "language": .string(language),
    ]
  }
}

/// Feedback to the Ensydo team, whatever server the app syncs with: what's being written, what was
/// sent from this phone, and the replies. The core sends it and keeps it.
// @feature:feedback.send
// @feature:feedback.thread
// @feature:feedback.offline-queue
@MainActor
@Observable
public final class Feedback {
  /// How sending ended.
  public enum End: String, Sendable {
    case sent
    /// Not now; it goes by itself later.
    case kept
    /// Not even kept: it's still there to send again.
    case later
    /// The server doesn't take it: an address it doesn't know as one.
    case refused
  }

  /// The most a message holds, in the characters the core counts.
  public nonisolated static let longest = 8000

  /// What's being written, still there when its sheet is closed and opened again.
  public var text = ""
  /// For someone the team can't answer by their account.
  public var email = ""
  public var withDevice = true
  /// A picture as it goes: JPEG, what's private already black.
  public var picture: Data?
  public private(set) var sending = false
  public private(set) var end: End?

  /// Newest first.
  public private(set) var threads: [FeedbackThread] = []
  /// Those with a reply that wasn't seen.
  public private(set) var unread: Set<String> = []

  @ObservationIgnored private let send: (String, [String: JSON]) -> Void
  @ObservationIgnored private let run: @MainActor ([String: JSON]) async -> Note

  init(
    send: @escaping (String, [String: JSON]) -> Void, run: @escaping @MainActor ([String: JSON]) async -> Note
  ) {
    self.send = send
    self.run = run
  }

  /// Empty, or one a server takes.
  public nonisolated static func fits(email: String) -> Bool {
    let typed = email.trimmingCharacters(in: .whitespaces)
    if typed.isEmpty { return true }
    return typed.count <= 254
      && typed.wholeMatch(of: /[^\s@]+@[^\s@.]+(\.[^\s@.]+)+/) != nil
  }

  public var ready: Bool {
    !sending && !text.allSatisfy(\.isWhitespace) && Self.fits(email: email)
  }

  /// Sends what's written. `account`: the team answers by the account's email, no other goes along.
  public func go(device: FeedbackDevice, locale: String, account: Bool) async {
    guard ready else { return }
    sending = true
    end = nil
    var event: [String: JSON] = ["text": .string(text), "locale": .string(locale)]
    if withDevice { event["device"] = device.json }
    let address = email.trimmingCharacters(in: .whitespaces)
    if !account, !address.isEmpty { event["email"] = .string(address) }
    if let picture {
      event["screenshot"] = [
        "type": "image/jpeg", "data": .string(picture.base64EncodedString()),
      ]
    }
    let note = await run(event)
    sending = false
    guard case .done(let call, _) = note else { return end = .later }
    let how = call["outcome"]?.string.flatMap(End.init) ?? .later
    if how == .sent || how == .kept {
      text = ""
      picture = nil
    }
    end = how
  }

  /// The sheet opens: how the last one ended is over, what's written stays.
  public func begin() { if !sending { end = nil } }

  /// Asks for replies; `thread`: that one is open. The core asks the server only so often.
  public func look(_ thread: String? = nil) {
    send("look", thread.map { ["thread": .string($0)] } ?? [:])
  }

  /// A thread is on screen, and so its newest reply.
  public func seen(_ thread: String) {
    if unread.contains(thread) { send("seen", ["thread": .string(thread)]) }
  }

  public func answer(_ thread: String, _ text: String) {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clean.isEmpty { send("answer", ["thread": .string(thread), "text": .string(clean)]) }
  }

  // MARK: The session's

  /// What's written and not sent.
  struct Draft {
    var text = ""
    var email = ""
    var withDevice = true
    var picture: Data?
  }
  var draft: Draft {
    get { Draft(text: text, email: email, withDevice: withDevice, picture: picture) }
    set { (text, email, withDevice, picture) = (newValue.text, newValue.email, newValue.withDevice, newValue.picture) }
  }

  func told(_ call: JSON) {
    guard let read = try? JSONDecoder().decode(Told.self, from: Data(call.text.utf8)) else { return }
    threads = read.threads
    unread = Set(read.unread)
  }

  private struct Told: Decodable {
    let threads: [FeedbackThread]
    let unread: [String]
  }

  /// The profile closed: the next one's isn't this one's.
  func forget() {
    draft = Draft()
    sending = false
    end = nil
    threads = []
    unread = []
  }
}
