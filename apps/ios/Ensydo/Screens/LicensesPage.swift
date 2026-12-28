import SwiftUI

/// The open-source packages in the app (licenses.json, written by scripts/licenses.ts).
nonisolated struct Licenses: Decodable, Sendable {
  nonisolated struct Package: Decodable, Identifiable, Sendable {
    let id: String
    let name: String
    let version: String
    /// Who wrote it, empty when it doesn't say.
    let by: String
    let licenses: [String]
  }
  nonisolated struct License: Decodable, Hashable, Sendable {
    let name: String
    let text: String
    /// Where the text is, when the package came without it.
    let url: URL?
  }
  var packages: [Package] = []
  var licenses: [String: License] = [:]

  /// Off the main thread: it's long.
  @concurrent static func read() async -> Licenses {
    Bundle.main.url(forResource: "licenses", withExtension: "json")
      .flatMap { try? Data(contentsOf: $0) }
      .flatMap { try? JSONDecoder().decode(Licenses.self, from: $0) } ?? Licenses()
  }

  func of(_ package: Package) -> [License] { package.licenses.compactMap { licenses[$0] } }
}

/// Settings › About › Open-source licenses: every package with its version and license; a tap
/// shows the license's text.
struct LicensesPage: View {
  @State private var all = Licenses()

  var body: some View {
    // @feature:settings.licenses
    List {
      SettingsGroup {
        ForEach(all.packages) { package in
          let licenses = all.of(package)
          NavigationLink {
            LicenseText(package: package, licenses: licenses)
          } label: {
            VStack(alignment: .leading, spacing: 0) {
              HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(verbatim: package.name).type(Typography.row).foregroundStyle(Tone.foreground)
                Text(verbatim: package.version).type(Typography.meta)
                  .foregroundStyle(Tone.mutedForeground)
              }
              Text(verbatim: licenses.map(\.name).joined(separator: ", ")).type(Typography.meta)
                .foregroundStyle(Tone.mutedForeground)
            }
          }
          .accessibilityIdentifier("license")
        }
      }
    }
    .settingsList()
    // On the list: on a group that's still empty it would never run.
    .task { if all.packages.isEmpty { all = await Licenses.read() } }
  }
}

private struct LicenseText: View {
  let package: Licenses.Package
  let licenses: [Licenses.License]

  var body: some View {
    ScrollView {
      LazyVStack(alignment: .leading, spacing: 16) {
        if !package.by.isEmpty {
          Text(verbatim: package.by).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
        ForEach(licenses, id: \.self) { license in
          Text(verbatim: license.name).type(Typography.rowMedium)
          if let url = license.url {
            Link(destination: url) { Text(verbatim: url.absoluteString).type(Typography.meta) }
              .tint(Tone.primaryText)
          }
          // A paragraph each: one text of many pages is slow to lay out.
          ForEach(Array(license.text.components(separatedBy: "\n\n").enumerated()), id: \.offset) {
            Text(verbatim: $0.element).type(Typography.meta)
          }
        }
      }
      .foregroundStyle(Tone.foreground)
      .textSelection(.enabled)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(16)
    }
    .background(Tone.ground.ignoresSafeArea())
    .containerBackground(Tone.ground, for: .navigation)
    .navigationTitle(Text(verbatim: package.name))
    .navigationBarTitleDisplayMode(.inline)
  }
}
