import EnsydoKit
import SwiftUI

extension Tone {
  /// A chip on the page, and Browse's tiles.
  static let chip = Color(light: 0xFFF6F6F6, dark: 0x0FEBEBED)
}

/// What a page's tasks are chosen by, each with its chip and its sheet.
enum FilterBy: Identifiable {
  case kinds, people, tags
  var id: Self { self }
}

/// Under a page's title: which kinds, whose tasks and which tags it shows, each only where its
/// tasks differ in it.
struct FilterChips: View {
  let offers: ListFilters
  @Binding var filter: ListFilter
  @Binding var open: FilterBy?

  var body: some View {
    if offers.any {
      ScrollView(.horizontal) {
        HStack(spacing: 6) {
          if !offers.kinds.isEmpty { kinds }
          if !offers.assignees.isEmpty { people }
          if !offers.tags.isEmpty { tags }
          if filter.chosen { reset }
        }
        .padding(.horizontal, 16)
      }
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    }
  }

  // @feature:views.kind-filter
  private var kinds: some View {
    chip(
      Kinds.says(offers.kindsChip), on: offers.kindsChip != nil, id: "kind filter", opens: .kinds
    ) { Glyph(.kinds, 16) }
  }

  private var people: some View {
    let first = offers.person
    return chip(
      first.map { more(People.name($0.person), $0.more) } ?? String(localized: "Assigned to"),
      on: first != nil, id: "people filter", opens: .people
    ) {
      if let person = first?.person, !person.nobody {
        Face(avatar: person.avatar, size: 16)
      } else {
        Glyph(first == nil ? .person : .nobody, 16)
      }
    }
  }

  // @feature:tags.filter
  private var tags: some View {
    let first = offers.chosen
    return chip(
      first.map {
        more($0.tag.pick == .without ? String(localized: "Not \($0.tag.tag)") : $0.tag.tag, $0.more)
      } ?? String(localized: "Tags"),
      on: first != nil, id: "tag filter", opens: .tags
    ) {
      if let first {
        Circle().fill(Tints.color(first.tag.color)).frame(width: 10, height: 10).frame(width: 16)
      } else {
        Glyph(.tag, 16)
      }
    }
  }

  private var reset: some View {
    Button { filter.clear() } label: {
      HStack(spacing: 8) {
        Glyph(.reset, 16)
        Text("Reset").type(Typography.body)
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 10)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("reset filter")
  }

  private func chip(
    _ words: String, on: Bool, id: String, opens: FilterBy, @ViewBuilder icon: () -> some View
  ) -> some View {
    Button { open = opens } label: {
      HStack(spacing: 6) {
        icon()
        Text(words).type(Typography.row).lineLimit(1)
        Glyph(.chevronDown, 14)
      }
      .foregroundStyle(on ? Tone.foreground : Tone.mutedForeground)
      .padding(.horizontal, 12)
      .frame(minHeight: 32)
      .background(on ? Tone.accent : Tone.chip, in: .capsule)
      // 44 to the finger.
      .padding(.vertical, 6)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
  }

  private func more(_ name: String, _ more: Int) -> String {
    more > 0 ? "\(name) +\(more)" : name
  }
}

/// What a chip offers to choose from.
struct FilterSheet: View {
  let by: FilterBy
  let offers: ListFilters?
  @Binding var filter: ListFilter
  @State private var path: [Int] = []
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    PickPages(first: 0, path: $path, done: { dismiss() }, title: { _ in title }) { _ in
      switch by {
      case .kinds: Kinds(kinds: offers?.kinds ?? [], filter: $filter)
      case .people: People(people: offers?.assignees ?? [], filter: $filter)
      case .tags: tags
      }
    }
    .sensoryFeedback(.selection, trigger: filter)
  }

  private var title: LocalizedStringKey {
    switch by {
    case .kinds: "Types"
    case .people: "Assigned to"
    case .tags: "Tags"
    }
  }

  @ViewBuilder private var tags: some View {
    PickGroup {
      PickRow("All", checked: filter.tags.isEmpty, id: "filter all") { filter.clearTags() }
      ForEach(offers?.tags ?? []) { tag in
        let pick = filter.tags[tag.tag]
        PickRow(
          verbatim: tag.tag, dot: Tints.color(tag.color), checked: pick == .only,
          out: pick == .without, count: tag.count, id: "filter \(tag.tag)"
        ) { filter.tap(tag.tag) }
      }
    }
    LeaveOut()
  }
}

/// Says what a second tap does.
private struct LeaveOut: View {
  var body: some View {
    Text("Choose again to leave them out")
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 8)
  }
}

/// Whose tasks: a tap shows only theirs, another leaves them out.
private struct People: View {
  let people: [ListFilters.Person]
  @Binding var filter: ListFilter

  var body: some View {
    PickGroup {
      PickRow("All", checked: filter.people.isEmpty, id: "filter all") { filter.clearPeople() }
      ForEach(people) { person in
        let pick = filter.people[person.id]
        PickRow(
          verbatim: Self.name(person, out: false), checked: pick == .only, out: pick == .without,
          id: "filter \(Self.name(person, out: false))"
        ) { filter.tap(person: person.id) }
      }
    }
    LeaveOut()
  }

  static func name(_ person: ListFilters.Person, out: Bool? = nil) -> String {
    let out = out ?? (person.pick == .without)
    if person.me { return out ? String(localized: "Not you") : String(localized: "You") }
    if person.nobody {
      return out ? String(localized: "Assigned") : String(localized: "Unassigned")
    }
    let name = person.name.isEmpty ? String(localized: "Someone") : person.name
    return out ? String(localized: "Not \(name)") : name
  }
}

/// Tasks, notes and routines: a tap shows only that kind, another all again; the eye hides it.
private struct Kinds: View {
  let kinds: [ListFilters.Kind]
  @Binding var filter: ListFilter

  var body: some View {
    let all = kinds.map(\.kind)
    PickGroup {
      ForEach(kinds) { one in
        let name = Self.name(one.kind)
        let hidden = filter.hidden.contains(one.kind)
        HStack(spacing: 2) {
          PickRow(
            verbatim: name, Self.icon(one.kind), checked: filter.isOnly(one.kind, of: all),
            out: hidden, count: one.count, id: "only \(one.kind)"
          ) { filter.focus(kind: one.kind, of: all) }
          Button { filter.toggle(kind: one.kind) } label: {
            Glyph(hidden ? .hidden : .seen, 20)
              .foregroundStyle(hidden ? Tone.foreground : Tone.mutedForeground)
              .frame(width: 52)
              .frame(minHeight: 52, maxHeight: .infinity)
              .contentShape(.rect)
          }
          .buttonStyle(PickPress())
          .accessibilityLabel(hidden ? "Show \(name)" : "Hide \(name)")
          .accessibilityIdentifier("hide \(one.kind)")
        }
        .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  static func says(_ chip: ListFilters.Kinds?) -> String {
    switch chip {
    case nil: String(localized: "Types")
    case .only(let kind): String(localized: "\(name(kind)) only")
    case .nothing: String(localized: "Nothing shown")
    case .not(let kinds):
      String(localized: "Not \(kinds.map(name).joined(separator: ", "))")
    }
  }

  private static func name(_ kind: String) -> String {
    switch kind {
    case "note": String(localized: "Notes")
    case "habit": String(localized: "Routines")
    default: String(localized: "Tasks")
    }
  }

  private static func icon(_ kind: String) -> Icon {
    switch kind {
    case "note": .note
    case "habit": .routines
    default: .completed
    }
  }
}
