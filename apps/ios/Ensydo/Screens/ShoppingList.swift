import SwiftUI

// @feature:lists.shopping

/// Before the name of a shopping list's own group. Quiet: it's found by its shape.
struct ShoppingMark: View {
  let group: String?

  var body: some View {
    if let icon = group.flatMap(Icon.group) {
      Glyph(icon, 18).foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
    }
  }
}

extension Icon {
  /// A shopping list's group's, by the core's name for it; nil: one this app doesn't know.
  static func group(_ name: String) -> Icon? {
    switch name {
    case "produce": .produce
    case "bakery": .bakery
    case "dairy": .dairy
    case "meat": .meat
    case "chilled": .chilled
    case "frozen": .frozen
    case "pantry": .pantry
    case "baking": .baking
    case "breakfast": .breakfast
    case "snacks": .snacks
    case "drinks": .drinks
    case "household": .household
    case "care": .care
    case "baby": .baby
    case "pets": .pets
    case "other": .more
    default: nil
    }
  }
}

/// "You often buy", under a shopping list: what was ticked here again and again and isn't on the
/// list now. One tap puts it back.
struct OftenBought: View {
  let titles: [String]
  let add: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("You often buy").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      Flow(spacing: 8) {
        ForEach(titles, id: \.self) { title in
          Button { add(title) } label: {
            HStack(spacing: 6) {
              Glyph(.add, 16).foregroundStyle(Tone.mutedForeground)
              Text(title).type(Typography.row).foregroundStyle(Tone.foreground)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .frame(minHeight: 44)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Add \(title) again")
          .accessibilityIdentifier("often \(title)")
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 16)
    .padding(.top, 24)
    .padding(.bottom, 8)
    .pageRow()
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("often bought")
  }
}
