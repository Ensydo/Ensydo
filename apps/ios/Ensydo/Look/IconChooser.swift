import EnsydoKit
import SwiftUI

/// Every icon to pick from, by group or searched; an emoji typed into the search is one too.
struct IconChooser: View {
  let picked: ListIcon?
  let color: Color
  let pick: (ListIcon?) -> Void
  @State private var query = ""
  @State private var groups: [LucideSet.Group] = []
  @State private var found: [String]?

  private var typed: String { query.trimmingCharacters(in: .whitespaces) }

  private var emoji: String? {
    typed.last.flatMap { c in
      let parts = c.unicodeScalars
      // A digit or # is an emoji of sorts to Unicode, not to anyone typing it.
      return parts.first?.properties.isEmojiPresentation == true
        || (parts.count > 1 && parts.first?.properties.isEmoji == true) ? String(c) : nil
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 10) {
        Glyph(.search, 18).foregroundStyle(Tone.mutedForeground)
        TextField("Search icons", text: $query, prompt: .quiet("Search icons or type an emoji"))
          .type(Typography.input)
          .autocorrectionDisabled()
          .submitLabel(.done)
          .accessibilityIdentifier("icon search")
        if !query.isEmpty {
          Button { query = "" } label: {
            Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
              .frame(width: 44, height: 44).contentShape(.rect)
          }
          .buttonStyle(.plain)
          .padding(.trailing, -14)
          .accessibilityLabel("Clear")
        }
      }
      .padding(.horizontal, 14)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      if let emoji {
        grid([.emoji(emoji)])
      } else if let found, !typed.isEmpty {
        if found.isEmpty {
          Text("No icon found").type(Typography.body).foregroundStyle(Tone.mutedForeground)
        }
        grid(found.map(ListIcon.lucide))
      } else {
        LazyVStack(alignment: .leading, spacing: 8) {
          ForEach(groups) { group in
            Text(name(group.id)).type(Typography.label).foregroundStyle(Tone.mutedForeground)
              .accessibilityAddTraits(.isHeader)
              .padding(.top, 8)
            grid(group.icons.map(ListIcon.lucide))
          }
        }
      }
    }
    .task { groups = await LucideSet.shared.groups() }
    .task(id: typed) { [typed] in
      let icons = typed.isEmpty ? nil : await LucideSet.shared.search(typed)
      if !Task.isCancelled { found = icons }
    }
  }

  private func grid(_ icons: [ListIcon]) -> some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
      ForEach(icons, id: \.self) { icon in
        let on = icon == picked
        Button { pick(on ? nil : icon) } label: {
          ListIconView(icon: icon, color: on ? color : Tone.foreground, size: 22)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(
              on ? Tone.fillQuiet : .clear,
              in: .rect(cornerRadius: Corner.control, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label(icon))
        .accessibilityAddTraits(on ? .isSelected : [])
      }
    }
  }

  private func label(_ icon: ListIcon) -> String {
    switch icon {
    case .emoji(let emoji): emoji
    case .lucide(let name): name.replacingOccurrences(of: "-", with: " ")
    }
  }

  private func name(_ group: String) -> String {
    switch group {
    case "home": String(localized: "icons.home")
    case "food": String(localized: "icons.food")
    case "shopping": String(localized: "icons.shopping")
    case "work": String(localized: "icons.work")
    case "health": String(localized: "icons.health")
    case "travel": String(localized: "icons.travel")
    case "nature": String(localized: "icons.nature")
    case "leisure": String(localized: "icons.leisure")
    case "people": String(localized: "icons.people")
    default: String(localized: "icons.general")
    }
  }
}
