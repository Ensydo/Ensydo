import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// A file another app hands over, pasted or dropped. It's fetched from the start: iOS lets go of
/// what was dropped once the drop is over.
nonisolated struct Given: Sendable, Equatable {
  private let id = UUID()
  private let copy: AsyncStream<URL>

  /// Its copy, alone in a folder of its own that's the caller's to remove; nil: there's none.
  var url: URL? {
    get async {
      for await url in copy { return url }
      return nil
    }
  }

  static func == (a: Self, b: Self) -> Bool { a.id == b.id }

  /// The files among them, each being fetched.
  static func files(_ from: [NSItemProvider]) -> [Given] { from.compactMap(Given.init) }

  private init?(_ from: NSItemProvider) {
    guard let type = Self.file(among: from.registeredTypeIdentifiers) else { return nil }
    let (copy, made) = AsyncStream<URL>.makeStream()
    self.copy = copy
    let name = from.suggestedName
    _ = from.loadFileRepresentation(forTypeIdentifier: type) { file, _ in
      // The file is there only until this returns.
      if let file, let url = try? Self.keep(file, name: name) { made.yield(url) }
      made.finish()
    }
  }

  /// What's a file wherever it comes from, also with words beside it (a page's picture and its link).
  private static let always: [UTType] = [.image, .audiovisualContent, .pdf, .archive]
  /// Words and links in the shapes apps copy them in: these go where one types.
  private static let words: [UTType] = [.text, .url, .rtfd, .flatRTFD, .webArchive]

  /// The type to fetch it in, of those it comes in; nil: it's text or a link, or the app's own.
  static func file(among names: [String]) -> String? {
    let types = names.compactMap { UTType($0) }
    let whole = types.filter { type in Self.always.contains { type.conforms(to: $0) } }
    // Every device shows these.
    if let common = whole.first(where: { $0 == .jpeg || $0 == .png }) { return common.identifier }
    if let first = whole.first { return first.identifier }
    guard !types.contains(where: { type in Self.words.contains { type.conforms(to: $0) } }) else { return nil }
    return types.first { $0.conforms(to: .data) && !$0.isDynamic }?.identifier
  }

  /// Copies it where it stays until it's taken in.
  static func keep(_ file: URL, name: String? = nil) throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var bare = ((name ?? "") as NSString).lastPathComponent
    let ending = file.pathExtension
    if !bare.isEmpty, !ending.isEmpty, (bare as NSString).pathExtension.lowercased() != ending.lowercased() {
      bare += "." + ending
    }
    let to = folder.appendingPathComponent(bare.isEmpty || bare == "/" ? file.lastPathComponent : bare)
    try FileManager.default.copyItem(at: file, to: to)
    return to
  }
}

/// Whether there's a file to paste. Only its kind is looked at: iOS asks before an app reads it.
@Observable final class Clipboard {
  static let shared = Clipboard()
  private(set) var holdsFile = false

  private init() {
    look()
    for name in [UIPasteboard.changedNotification, UIApplication.didBecomeActiveNotification] {
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated { self?.look() }
      }
    }
  }

  private func look() {
    let held = UIPasteboard.general.types(forItemSet: nil) ?? []
    let file = held.contains { Given.file(among: $0) != nil }
    if file != holdsFile { holdsFile = file }
  }
}

extension View {
  /// Files dropped here from another app become `way`; nil or `off`: it takes none.
  // @feature:attachments.add
  func takesFiles(_ way: Binding<AttachWay?>, off: Bool, corner: CGFloat) -> some View {
    modifier(Drops(way: way, off: off, corner: corner))
  }
}

private struct Drops: ViewModifier {
  @Binding var way: AttachWay?
  let off: Bool
  let corner: CGFloat
  @State private var over = false

  func body(content: Content) -> some View {
    content
      .overlay {
        if over, !off {
          RoundedRectangle(cornerRadius: corner, style: .continuous)
            .fill(Tone.primary.opacity(0.12)).allowsHitTesting(false)
        }
      }
      .onDrop(of: [.image, .audiovisualContent, .pdf, .archive, .data], isTargeted: $over) { from in
        guard !off else { return false }
        let files = Given.files(from)
        guard !files.isEmpty else { return false }
        way = .given(files)
        return true
      }
  }
}
