import EnsydoShares
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Ensydo in another app's share sheet: puts text, a link or pictures aside for the app
/// (`SharedInbox`), says so and closes. It has no key and never opens the user's tasks.
// @feature:capture.share-target
final class ShareViewController: UIViewController {
  private let page = SharePage()

  override func viewDidLoad() {
    super.viewDidLoad()
    let host = UIHostingController(rootView: ShareView(page: page) { [weak self] in self?.close() })
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    Task { await save() }
  }

  private func save() async {
    guard let container = SharedInbox.container else { return page.show(.refused(.apart)) }
    do {
      let draft = try SharedInbox(container: container).begin()
      do { try await fill(draft) } catch {
        draft.drop()
        throw error
      }
    } catch {
      return page.show(.refused(error as? SharedInbox.Refusal ?? .failed))
    }
    SharedInbox.tell()
    page.show(.saved)
    try? await Task.sleep(for: .seconds(savedStays(container)))
    close()
  }

  /// Long enough to be read, or to be read out.
  private func savedStays(_ container: URL) -> Double {
    #if DEBUG
      if let test = SharedInbox.savedStays(in: container) { return test }
    #endif
    return UIAccessibility.isVoiceOverRunning ? 4 : 1.5
  }

  private func close() { extensionContext?.completeRequest(returningItems: nil) }

  // MARK: - What was shared

  private func fill(_ draft: SharedInbox.Draft) async throws {
    var said = ""
    var texts: [String] = []
    var link = ""
    var names: [String] = []
    func say(_ text: String) {
      let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !text.isEmpty, text != said, text != link, !texts.contains(text) { texts.append(text) }
    }
    for item in extensionContext?.inputItems.compactMap({ $0 as? NSExtensionItem }) ?? [] {
      if said.isEmpty {
        said = (item.attributedContentText ?? item.attributedTitle)?.string
          .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      }
      for part in item.attachments ?? [] {
        if part.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
          names.append(try await picture(part, into: draft, as: names.count))
        } else if part.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
          // A file that is no picture: not followed, not named.
          continue
        } else if part.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
          // Half of it isn't kept as if it were all.
          guard let url = await Self.url(part) else { throw SharedInbox.Refusal.failed }
          if url.isFileURL { continue }
          if link.isEmpty, let web = SharedItem.link(url.absoluteString) {
            link = web
          } else {
            say(url.absoluteString)
          }
        } else if part.hasItemConformingToTypeIdentifier(UTType.text.identifier) {
          guard let text = await Self.text(part) else { throw SharedInbox.Refusal.failed }
          say(text)
        }
      }
    }
    // Beside a link it's the page's name; many apps repeat the link as it.
    if said == link { said = "" }
    let title = link.isEmpty ? "" : said
    let text = (link.isEmpty && !said.isEmpty ? [said] : []) + texts.filter { $0 != link && $0 != said }
    try draft.keep(
      title: title, text: text.joined(separator: "\n\n"), url: link, pictures: names, at: .now)
  }

  /// Copies it while iOS lets its file be read; its name, for the attachment.
  private func picture(_ part: NSItemProvider, into draft: SharedInbox.Draft, as index: Int) async throws
    -> String
  {
    let given = part.suggestedName
    let made: Result<String, SharedInbox.Refusal> = await withCheckedContinuation { done in
      _ = part.loadFileRepresentation(for: .image) { file, _, _ in
        guard let file else { return done.resume(returning: .failure(.nothing)) }
        do {
          try draft.add(file, as: index)
          // Safari names it only by its file.
          done.resume(returning: .success(Self.name(given ?? file.lastPathComponent, file.pathExtension)))
        } catch {
          done.resume(returning: .failure(error as? SharedInbox.Refusal ?? .failed))
        }
      }
    }
    switch made {
    case .success(let name): return name
    // A picture that's only in the other app's memory, or of a kind other devices don't show.
    case .failure(.nothing):
      try draft.add(try await Self.jpeg(part), as: index)
      return Self.name(given, "jpg")
    case .failure(let why): throw why
    }
  }

  private nonisolated static func name(_ given: String?, _ ending: String) -> String {
    let name = given.map { ($0 as NSString).lastPathComponent } ?? ""
    let bare = ((name.isEmpty ? String(localized: "Picture") : name) as NSString).deletingPathExtension
    return ending.isEmpty ? bare : bare + "." + ending.lowercased()
  }

  private nonisolated static func jpeg(_ part: NSItemProvider) async throws -> Data {
    guard part.canLoadObject(ofClass: UIImage.self) else { throw SharedInbox.Refusal.nothing }
    let data: Data? = await withCheckedContinuation { done in
      _ = part.loadObject(ofClass: UIImage.self) { image, _ in
        done.resume(returning: (image as? UIImage)?.jpegData(compressionQuality: 0.9))
      }
    }
    guard let data else { throw SharedInbox.Refusal.nothing }
    return data
  }

  private nonisolated static func url(_ part: NSItemProvider) async -> URL? {
    await withCheckedContinuation { done in
      _ = part.loadObject(ofClass: URL.self) { url, _ in done.resume(returning: url) }
    }
  }

  private nonisolated static func text(_ part: NSItemProvider) async -> String? {
    guard part.canLoadObject(ofClass: String.self) else { return nil }
    return await withCheckedContinuation { done in
      _ = part.loadObject(ofClass: String.self) { text, _ in done.resume(returning: text) }
    }
  }
}

@Observable final class SharePage {
  enum Outcome: Equatable {
    case saved
    case refused(SharedInbox.Refusal)
  }
  private(set) var outcome: Outcome?

  func show(_ outcome: Outcome) {
    self.outcome = outcome
    AccessibilityNotification.Announcement("\(title). \(why)").post()
  }

  var title: String {
    outcome == .saved ? String(localized: "Saved") : String(localized: "Not saved")
  }
  var why: String {
    switch outcome {
    case nil: ""
    case .saved: String(localized: "It’s in your Inbox when you open Ensydo.")
    case .refused(.nowhere):
      String(localized: "Open Ensydo and get started there first. Then you can share to it.")
    case .refused(.full):
      String(localized: "A lot is waiting for Ensydo already. Open it, then share this again.")
    case .refused(.tooLarge):
      String(localized: "That’s too much at once: up to 10 pictures and 200 MB fit.")
    case .refused(.nothing):
      String(localized: "Ensydo takes text, links and pictures. There were none in this.")
    case .refused(.failed):
      String(
        localized: "Something went wrong. Unlock your phone, check that it has room, and try again.")
    case .refused(.apart):
      String(localized: "This copy of Ensydo can’t take anything from other apps.")
    }
  }
}

private struct ShareView: View {
  let page: SharePage
  let close: () -> Void

  var body: some View {
    VStack(spacing: 12) {
      if let outcome = page.outcome {
        Image(systemName: outcome == .saved ? "checkmark" : "exclamationmark")
          .font(.title.weight(.medium)).foregroundStyle(.primary)
          .frame(height: 44)
          .accessibilityHidden(true)
        Text(page.title).font(.headline)
          .accessibilityIdentifier(outcome == .saved ? "share saved" : "share refused")
        Text(page.why).font(.subheadline).foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
        if outcome != .saved {
          Button("Close", action: close).buttonStyle(.bordered).controlSize(.large)
            .tint(.primary).padding(.top, 12)
        }
      } else {
        ProgressView()
      }
    }
    .padding(24)
    .frame(maxWidth: 420)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color(uiColor: .systemBackground))
  }
}
