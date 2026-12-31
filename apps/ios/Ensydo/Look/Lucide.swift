import EnsydoKit
import SwiftUI

/// Every Lucide icon a list can have, by name: the shapes `pnpm icons:android` writes
/// (lucide.json, copied into the app by scripts/build.sh). Read once, off the main thread.
actor LucideSet {
  static let shared = LucideSet()
  private struct File: Decodable {
    var icons: [String: [String]] = [:]
    /// Lucide's old names.
    var aliases: [String: String] = [:]
    /// What finds each, in English and German.
    var words: [String: String] = [:]
    var groups: [Group] = []
  }
  struct Group: Decodable, Identifiable, Hashable {
    let id: String
    let icons: [String]
  }
  private var file: File?

  private func read() -> File {
    let file =
      file
      ?? Bundle.main.url(forResource: "lucide", withExtension: "json")
      .flatMap { try? Data(contentsOf: $0) }
      .flatMap { try? JSONDecoder().decode(File.self, from: $0) } ?? File()
    self.file = file
    return file
  }

  /// The everyday ones, to browse.
  func groups() -> [Group] { read().groups }

  /// The icons a search finds: each word begins one of an icon's own; found by name come first.
  func search(_ query: String) -> [String] {
    let file = read()
    func fold(_ s: some StringProtocol) -> String {
      s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }
    func split(_ s: String) -> [Substring] { s.split { $0 == " " || $0 == "-" } }
    let wanted = split(fold(query))
    guard !wanted.isEmpty else { return [] }
    var named: [String] = []
    var tagged: [String] = []
    for name in file.icons.keys.sorted() {
      let own = split(name)
      let rest = split(fold(file.words[name] ?? ""))
      if wanted.allSatisfy({ w in own.contains { $0.hasPrefix(w) } }) {
        named.append(name)
      } else if wanted.allSatisfy({ w in (own + rest).contains { $0.hasPrefix(w) } }) {
        tagged.append(name)
      }
    }
    return Array((named + tagged).prefix(200))
  }

  func path(_ name: String) -> Path? {
    let file = read()
    return (file.icons[name] ?? file.aliases[name].flatMap { file.icons[$0] }).map(SVGPath.path)
  }
}

/// The lists' icons drawn so far: a row that scrolls back in has its icon at once.
@MainActor private var drawn: [String: Path] = [:]

/// A list's icon in its colour: a Lucide icon or an emoji.
struct ListIconView: View {
  let icon: ListIcon
  let color: Color
  var size: CGFloat = 20
  @State private var loaded: (name: String, path: Path)?
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  var body: some View {
    let side = size * scale
    Group {
      switch icon {
      case .emoji(let emoji):
        Text(emoji).font(.system(size: side * 0.85))
      case .lucide(let name):
        let path = drawn[name] ?? (loaded?.name == name ? loaded?.path : nil)
        SVGShape(path: path ?? Path())
          .stroke(color, style: .init(lineWidth: side / 12, lineCap: .round, lineJoin: .round))
          .task(id: name) {
            // Seen as missing: another row may have read it since, which redraws nothing here.
            guard path == nil else { return }
            var read = drawn[name]
            if read == nil { read = await LucideSet.shared.path(name) }
            guard let read else { return }
            drawn[name] = read
            loaded = (name, read)
          }
      }
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
  }
}
