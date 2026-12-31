import CoreTransferable
import UIKit

/// The recovery key on a page of its own, for Files, the printer or a password manager: a PDF, or
/// the same as text for who takes only words.
// @feature:backup.recovery-key
nonisolated struct RecoveryKeyFile: Transferable, Sendable, CustomStringConvertible,
  CustomReflectable
{
  let title: String
  let key: String
  /// Whose it is, and from when.
  let details: [String]
  /// What it's good for.
  let words: [String]

  /// `account`: its email; nil without one, where the key opens only the backups.
  init(key: String, account: String?, made: Date = .now) {
    self.key = key
    title = String(localized: "Ensydo recovery key")
    let day = made.formatted(.iso8601.year().month().day())
    details = [account.map { String(localized: "Account: \($0)") }, String(localized: "Created: \(day)")]
      .compactMap(\.self)
    words = [
      account == nil
        ? String(
          localized: "Your backups open only with this key. Nobody can reset it or open them without it.")
        : String(
          localized:
            "If you forget your password, this key is the only way to get your data back. Nobody else can, not even the server’s admin."
        ),
      String(localized: "Keep it somewhere safe, e.g. in a password manager."),
    ]
  }

  /// Never the key in a log.
  var description: String { String(describing: Self.self) }
  var customMirror: Mirror { Mirror(self, children: [:]) }

  static var transferRepresentation: some TransferRepresentation {
    DataRepresentation(exportedContentType: .pdf) { await $0.pdf() }
      .suggestedFileName("ensydo-recovery-key.pdf")
    ProxyRepresentation(exporting: \.text)
  }

  var text: String {
    ([title, "", key, ""] + details + [""] + words).joined(separator: "\n") + "\n"
  }

  /// One A4 page, black on white whatever the app looks like.
  @MainActor func pdf() -> Data {
    let page = CGRect(x: 0, y: 0, width: 595, height: 842)
    let margin: CGFloat = 64
    let format = UIGraphicsPDFRendererFormat()
    format.documentInfo = [kCGPDFContextTitle as String: title]
    return UIGraphicsPDFRenderer(bounds: page, format: format).pdfData { context in
      context.beginPage()
      var y = margin
      func write(_ line: String, _ font: UIFont, gap: CGFloat) {
        let words = NSAttributedString(
          string: line, attributes: [.font: font, .foregroundColor: UIColor.black])
        let room = CGSize(width: page.width - 2 * margin, height: .greatestFiniteMagnitude)
        let height = words.boundingRect(with: room, options: .usesLineFragmentOrigin, context: nil)
          .height.rounded(.up)
        words.draw(
          with: CGRect(x: margin, y: y, width: room.width, height: height),
          options: .usesLineFragmentOrigin, context: nil)
        y += height + gap
      }
      let small = UIFont.systemFont(ofSize: 11)
      write(title, .systemFont(ofSize: 22, weight: .bold), gap: 28)
      write(
        KeyBox.lines(of: key).joined(separator: "\n"),
        .monospacedSystemFont(ofSize: 20, weight: .regular), gap: 28)
      for line in details { write(line, small, gap: 4) }
      y += 16
      for line in words { write(line, small, gap: 6) }
    }
  }
}
