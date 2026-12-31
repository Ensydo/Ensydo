import EnsydoKit
import SwiftUI

// What someone may do in a shared list: change everything, or only look at it.
// @feature:share.look-only

/// The two, the one it is with a tick.
struct RoleItems: View {
  let looks: Bool
  let pick: (Bool) -> Void

  var body: some View {
    item("Can change", .edit, false)
    item("Can look", .seen, true)
  }

  private func item(_ name: LocalizedStringKey, _ icon: Icon, _ on: Bool) -> some View {
    Toggle(isOn: .init(get: { looks == on }, set: { if $0, looks != on { pick(on) } })) {
      Label { Text(name) } icon: { icon.image() }
    }
  }

  static func name(looks: Bool) -> String {
    looks ? String(localized: "Can look") : String(localized: "Can change")
  }
}

/// What someone may do, on a menu's button at the end of their row.
struct RoleMenu<Items: View>: View {
  let role: String
  /// Whose it is, for VoiceOver.
  let who: String
  @ViewBuilder let items: Items

  var body: some View {
    Menu { items } label: {
      HStack(spacing: 4) {
        Text(role).type(Typography.xs)
        Glyph(.chevronDown, 12)
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(minWidth: 44, minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("\(who): \(role)")
    .accessibilityIdentifier("role")
  }
}

/// Under the field that invites: what those added from here on may do, and what that means.
struct AddingRole: View {
  let area: Bool
  @Binding var looks: Bool

  private var about: LocalizedStringKey {
    switch (looks, area) {
    case (false, false): "Can add, change and tick off everything in this list."
    case (false, true): "Can add, change and tick off everything in its lists."
    case (true, false):
      "Sees everything in this list, can’t change it. Its tasks stay out of their Today and don’t remind them."
    case (true, true):
      "Sees everything in its lists, can’t change it. Their tasks stay out of this person’s Today and don’t remind them."
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Menu {
        RoleItems(looks: looks) { looks = $0 }
      } label: {
        HStack(spacing: 6) {
          Glyph(looks ? .seen : .edit, 16)
          Text(RoleItems.name(looks: looks)).type(Typography.rowMedium)
          Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
        }
        .foregroundStyle(Tone.foreground)
        .frame(minHeight: 44)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("People you add: \(RoleItems.name(looks: looks))")
      .accessibilityIdentifier("adding role")
      Text(about).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }
}
