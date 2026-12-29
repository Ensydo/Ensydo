/// A text being edited in place, over one that can change meanwhile on another device. Only what
/// was typed here is written, and never over a newer text by a field that was merely open.
public struct Typed: Hashable, Sendable {
  public var text: String
  /// The text the typing started from.
  private var base: String
  /// Written, and not heard back yet.
  private var sent: String?
  /// The text without what was typed since the field was entered: a link that isn't in it was
  /// typed here.
  private(set) var entered: String
  /// Links typed here, until the text comes back with their titles.
  var links: Set<String> = []

  public init(_ text: String = "") {
    self.text = text
    base = text
    entered = text
  }

  /// The field is about to be typed in.
  public mutating func enter() { entered = text }

  /// Something was typed that isn't written yet.
  public var changed: Bool { text != over }

  /// The text this is typed over: what was written last, else what the typing started from.
  public var over: String { sent ?? base }

  /// The stored text, as it is now. While someone's `typing`, what they typed stays.
  public mutating func follow(_ stored: String, typing: Bool) {
    if stored == sent {
      base = stored
      sent = nil
    }
    if !typing || (sent == nil && text == base) {
      // Someone else's words, their links with them.
      if stored != text { entered = stored }
      text = stored
      base = stored
      sent = nil
    }
  }

  /// What's to be written now, if anything.
  public mutating func take() -> String? {
    guard changed else { return nil }
    sent = text
    return text
  }

  /// The same for a name, which is stored `cleaned`: what that leaves as it was isn't written.
  public mutating func take(cleaned clean: (String) -> String) -> String? {
    guard changed else { return nil }
    text = clean(text)
    return take()
  }

  /// Without the space around it, as names are stored.
  public static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }
}
