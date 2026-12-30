import EnsydoKit
import SwiftUI

extension Choice {
  /// As it's called here; nil for one iOS has no page for.
  var title: String? {
    switch kind {
    case .list, .area, .filter:
      return name.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Untitled")
    default: return Self.title(value)
    }
  }

  static func title(_ value: String) -> String? {
    switch value {
    case "inbox": String(localized: "Inbox")
    case "today": String(localized: "Today")
    case "upcoming": String(localized: "Upcoming")
    case "habits": String(localized: "Routines")
    case "search": String(localized: "Search")
    case "calendar": String(localized: "Calendar")
    case "updates": String(localized: "Updates")
    case "assigned": String(localized: "Assigned to me")
    case "anytime": String(localized: "Anytime")
    case "someday": String(localized: "Someday")
    case "notes": String(localized: "Notes")
    default: nil
    }
  }

  /// A view's; nil: a list, an area or a filter, which have their own.
  static func icon(_ value: String) -> Icon? {
    switch value {
    case "inbox": .inbox
    case "today": .calendarCheck
    case "upcoming": .calendarRange
    case "habits": .routines
    case "search": .search
    case "calendar": .calendar
    case "updates": .bell
    case "assigned": .assigned
    case "anytime": .area
    case "someday": .someday
    case "notes": .description
    default: nil
    }
  }

  /// A list's, an area's or a filter's own icon, or the one it has without.
  var drawn: ListIcon? {
    switch kind {
    case .list, .area: icon ?? .lucide("list")
    case .filter: icon ?? .lucide("list-filter")
    default: nil
    }
  }

  @MainActor @ViewBuilder var mark: some View {
    switch kind {
    case .list, .area:
      ListIconView(icon: icon ?? .lucide("list"), color: Tone.list(color), size: 20)
    case .filter:
      ListIconView(icon: icon ?? .lucide("list-filter"), color: Tone.mutedForeground, size: 20)
    default:
      switch value {
      case "anytime": Glyph(.area, 20).foregroundStyle(Tone.anytime)
      case "someday": Glyph(.someday, 20).foregroundStyle(Tone.someday)
      case "notes": Glyph(.description, 20).foregroundStyle(Tone.notes)
      default: Glyph(.assigned, 20).foregroundStyle(Tone.pin)
      }
    }
  }

  @MainActor func open(_ ways: Ways, _ browse: Browse?) {
    switch kind {
    case .list, .area:
      ways.open(
        .list(.init(id: value, name: name ?? "", icon: icon ?? .lucide("list"), color: color)))
    case .filter:
      if let filter = browse?.filters.first(where: { "filter:\($0.id)" == value }) {
        ways.open(.filter(filter))
      }
    default:
      switch value {
      case "assigned": ways.open(.assigned)
      case "anytime": ways.open(.anytime)
      case "someday": ways.open(.someday)
      case "notes": ways.open(.notes)
      default: break
      }
    }
  }
}

/// Browse's favourites: up to five places side by side. Held, one can be changed or taken out.
struct FavouritesRow: View {
  let cells: [Choice]
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways
  @Environment(Favourites.self) private var favourites
  @Environment(\.dynamicTypeSize) private var type
  private static let fill = Color(light: 0xFFF6F6F6, dark: 0x0FEBEBED)

  var body: some View {
    Group {
      if cells.isEmpty {
        Button { ways.open(.favourites) } label: {
          HStack(spacing: 10) {
            Glyph(.star, 20)
            Text("Add favourites").type(Typography.row)
          }
          .foregroundStyle(Tone.mutedForeground)
          .frame(maxWidth: .infinity, minHeight: 48)
          .background(Self.fill)
          .contentShape(.rect)
        }
        .accessibilityIdentifier("favourites add")
      } else {
        // Large text: three to a row.
        let across = type.isAccessibilitySize ? 3 : Favourites.most + 1
        Grid(horizontalSpacing: 2, verticalSpacing: 2) {
          ForEach(Array(stride(from: 0, through: cells.count, by: across)), id: \.self) { from in
            GridRow {
              ForEach(from..<min(from + across, cells.count + 1), id: \.self) { at in
                if at < cells.count { cell(cells[at]) } else { last }
              }
            }
          }
        }
      }
    }
    .clipShape(.rect(cornerRadius: 20, style: .continuous))
    .buttonStyle(.plain)
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 10)
  }

  private func cell(_ one: Choice) -> some View {
    Menu {
      Button { ways.open(.favourite(one)) } label: {
        Label { Text("Change") } icon: { Icon.edit.image() }
      }
      Button { favourites.set(one.value, to: nil) } label: {
        Label { Text("Remove from favourites") } icon: { Icon.star.image() }
      }
    } label: {
      VStack(spacing: 5) {
        one.mark
        Text(one.title ?? "").type(Typography.meta).foregroundStyle(Tone.foreground).lineLimit(1)
      }
      .padding(.horizontal, 6)
      .padding(.vertical, 9)
      .frame(maxWidth: .infinity, minHeight: 64)
      .background(Self.fill)
      .contentShape(.rect)
    } primaryAction: {
      one.open(ways, session.browse.shown.model)
    }
    .accessibilityLabel(one.title ?? "")
    .accessibilityIdentifier("favourite \(one.title ?? "")")
  }

  /// One more, or the way to change them when there's no room for it.
  private var last: some View {
    Button { ways.open(.favourites) } label: {
      VStack(spacing: 5) {
        Glyph(favourites.full ? .edit : .add, 20)
        if !favourites.full { Text("Add, short").type(Typography.meta).lineLimit(1) }
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: favourites.full ? 44 : .infinity, minHeight: 64, maxHeight: .infinity)
      .background(Self.fill)
      .contentShape(.rect)
    }
    .accessibilityLabel(favourites.full ? "Edit favourites" : "Add favourites")
    .accessibilityIdentifier(favourites.full ? "favourites edit" : "favourites add")
  }
}

/// In a place's menu: puts it among the favourites, or takes it out.
struct FavouriteButton: View {
  let value: String
  @Environment(Favourites.self) private var favourites

  var body: some View {
    if favourites.has(value) {
      Button { favourites.set(value, to: nil) } label: {
        Label { Text("Remove from favourites") } icon: { Icon.star.image() }
      }
    } else {
      Button { favourites.set(nil, to: value) } label: {
        Label {
          Text(favourites.full ? "Favourites are full" : "Add to favourites")
        } icon: {
          Icon.star.image()
        }
      }
      .disabled(favourites.full)
    }
  }
}

/// The same on a row that has no menu of its own: held.
struct FavouriteHold: ViewModifier {
  let value: String
  func body(content: Content) -> some View {
    content.contextMenu { FavouriteButton(value: value) }
  }
}

/// Every place that can be a favourite, with a star; or what else one of them can open.
struct FavouritesView: View {
  /// The one that's changed: a tap puts another in its place.
  var changing: Choice?
  let hub: ScreenHub
  @Environment(Favourites.self) private var favourites
  @Environment(\.dismiss) private var dismiss
  /// One more was tapped than there's room for.
  @State private var tooMany = 0

  init(changing: Choice? = nil, hub: ScreenHub) {
    self.changing = changing
    self.hub = hub
  }

  var body: some View {
    List {
      let places = favourites.places
      ForEach(Array(places.enumerated()), id: \.element) { at, row in
        if let one = row.choice, let title = one.title {
          line(one, title, indent: row.depth > 0)
            .padding(.top, at > 0 && places[at - 1].group != row.group ? 14 : 0)
            .pageRow()
        }
      }
      Color.clear.frame(height: 24).pageRow().accessibilityHidden(true)
    }
    .page()
    .header(
      changing == nil
        ? String(localized: "Favourites") : String(localized: "This spot opens"),
      about: about
    ) {
      Glyph(.star, 30, filled: 1).foregroundStyle(Tone.star)
    }
    .sensoryFeedback(.selection, trigger: favourites.stored)
    .sensoryFeedback(.warning, trigger: tooMany)
    .task(id: favourites.stored) { await favourites.run(hub) }
    .onChange(of: favourites.stored) { tooMany = 0 }
  }

  private var about: String? {
    if changing != nil { return nil }
    if tooMany > 0 { return String(localized: "Five is the most. Take one out first") }
    return String(localized: "\(favourites.shown?.count ?? 0) of \(Favourites.most)")
  }

  private func line(_ one: Choice, _ title: String, indent: Bool) -> some View {
    let on = favourites.has(one.value)
    return Button {
      if let changing {
        favourites.set(changing.value, to: one.value)
        dismiss()
      } else if on {
        favourites.set(one.value, to: nil)
      } else if favourites.full {
        tooMany += 1
      } else {
        favourites.set(nil, to: one.value)
      }
    } label: {
      HStack(spacing: 12) {
        one.mark
        Text(title).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if changing == nil {
          Glyph(.star, 21, filled: on ? 1 : 0)
            .foregroundStyle(on ? Tone.star : Tone.subtleForeground)
        }
      }
      .padding(.leading, 22 + (indent ? 32 : 0))
      .padding(.trailing, 22)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits((changing?.value ?? (on ? one.value : nil)) == one.value ? .isSelected : [])
    .accessibilityIdentifier("place \(title)")
  }
}
