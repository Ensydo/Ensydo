import EnsydoKit
import SwiftUI

// What a task's card and a new task share: chips, the band at the bottom and its round check.

/// Something the task has, as a quiet chip.
struct CardChip: View {
  let icon: Icon
  let text: String
  /// Of the icon, when it's another than the text's.
  var iconColor: Color?
  var color: Color = Tone.foreground
  var fill: Color = Tone.fillQuiet
  var filled = 0.0

  var body: some View {
    HStack(spacing: 6) {
      Glyph(icon, 14, filled: filled).foregroundStyle(iconColor ?? color)
      Text(text).type(Typography.body).lineLimit(1).foregroundStyle(color)
    }
    .chip(fill)
  }

  /// A priority, its flag in its colour.
  static func priority(_ level: Int) -> CardChip {
    CardChip(icon: .flag, text: Words.priority(level), iconColor: Tone.priority(level), filled: 1)
  }

}

extension View {
  /// A chip's shape round what it says.
  fileprivate func chip(_ fill: Color = Tone.fillQuiet) -> some View {
    padding(.horizontal, 13)
      .padding(.vertical, 5)
      .frame(minHeight: 32)
      .background(fill, in: .rect(cornerRadius: Corner.row, style: .continuous))
      .contentShape(.rect)
  }
}

/// When a task is and is due: red when it's late, blue while it's now.
private struct WhenLabel: View {
  let chip: TaskCard.WhenChip
  let tone: TaskCard.When.Tone?

  var body: some View {
    let start = Words.start(chip)
    let deadline = Words.deadline(chip)
    HStack(spacing: 6) {
      if let start { said(chip.start == nil ? .someday : .calendar, start) }
      if start != nil, deadline != nil {
        Text(verbatim: "→").foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
      }
      if let deadline {
        said(
          .deadline,
          start == nil && chip.dueBy ? String(localized: "Due by \(deadline)") : deadline)
      }
      if chip.repeat { Glyph(.repeats, 14) }
      if chip.bell { Glyph(.bell, 14) }
    }
    .type(Typography.body)
    .foregroundStyle(ink)
    .chip(fill)
  }

  private func said(_ icon: Icon, _ words: String) -> some View {
    HStack(spacing: 6) {
      Glyph(icon, 14)
      Text(words).lineLimit(1)
    }
  }

  private var ink: Color {
    switch tone {
    case .late: Tone.destructive
    case .now: Tone.info
    case nil: Tone.mutedForeground
    }
  }

  private var fill: Color {
    switch tone {
    case .late: Tone.destructiveSoft
    case .now: Tone.info.opacity(0.1)
    case nil: Tone.fillQuiet
    }
  }
}

/// A tag with its colour's dot.
struct TagLabel: View {
  let tag: String
  /// As stored.
  let color: String?

  var body: some View {
    HStack(spacing: 6) {
      Circle().fill(Tints.color(color)).frame(width: 8, height: 8)
      Text(tag).lineLimit(1).foregroundStyle(Tone.foreground)
    }
  }
}

/// What a task has, for a card's chips; what it hasn't is offered on the band.
struct FactChips: View {
  let card: TaskCard
  let plan: (WhenPage) -> Void
  let prioritise: (Int) -> Void
  var unpin: () -> Void = {}
  /// Nil where the task can't be given to anyone else.
  var assign: (() -> Void)?
  let tag: () -> Void

  var body: some View {
    if card.viewOnly == true { looked } else { facts }
  }

  /// In a list the user only looks at: what it has, with nothing to tap.
  // @feature:share.look-only
  @ViewBuilder private var looked: some View {
    if !card.row.isNote, let chip = card.when.chip {
      WhenLabel(chip: chip, tone: card.when.tone).accessibilityElement(children: .combine)
        .accessibilityIdentifier("when")
    }
    if card.row.pinned {
      CardChip(icon: .pin, text: String(localized: "Pinned"), iconColor: Tone.mutedForeground)
        .accessibilityElement(children: .combine)
    }
    if !card.row.isNote, card.row.priority > 0 {
      CardChip.priority(card.row.priority).accessibilityElement(children: .combine)
    }
    if let who = card.assignee { face(who) }
    ForEach(card.row.tags, id: \.self) { one in
      TagLabel(tag: one, color: card.tagColors?[one]).type(Typography.body).chip()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("tags")
    }
  }

  private func face(_ who: Assignee) -> some View {
    HStack(spacing: 6) {
      Face(avatar: who.avatar, size: 20)
      // Without a shared profile there's only their face.
      if !who.name.isEmpty {
        Text(who.name).type(Typography.body).lineLimit(1).foregroundStyle(Tone.foreground)
      }
    }
    .chip()
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Words.assigned(who))
    .accessibilityIdentifier("assignee")
  }

  @ViewBuilder private var facts: some View {
    if !card.row.isNote, let chip = card.when.chip {
      Button { plan(chip.start == nil && chip.deadline != nil ? .deadline : .main) } label: {
        WhenLabel(chip: chip, tone: card.when.tone)
      }
      .guideMark(.when, task: card.id)
      .accessibilityIdentifier("when")
    }
    if card.row.pinned {
      Button(action: unpin) {
        CardChip(icon: .pin, text: String(localized: "Pinned"), iconColor: Tone.mutedForeground)
      }
      .accessibilityLabel("Unpin")
    }
    if !card.row.isNote, card.row.priority > 0 {
      Menu {
        Priorities(on: card.row.priority, pick: prioritise)
      } label: {
        CardChip.priority(card.row.priority)
      }
    }
    if let who = card.assignee {
      Button { assign?() } label: {
        face(who)
      }
      .disabled(assign == nil)
      .accessibilityLabel(Words.assigned(who))
      .accessibilityIdentifier("assignee")
    }
    // One each: which ones a task has is seen by their colours.
    ForEach(card.row.tags, id: \.self) { one in
      Button(action: tag) {
        TagLabel(tag: one, color: card.tagColors?[one]).type(Typography.body).chip()
      }
      .accessibilityIdentifier("tags")
    }
  }
}

/// A priority menu's items.
struct Priorities: View {
  let on: Int
  let pick: (Int) -> Void

  var body: some View {
    ForEach([3, 2, 1, 0], id: \.self) { level in
      Button {
        pick(level)
      } label: {
        Label(
          Words.priority(level),
          systemImage: level == on ? "checkmark" : level == 0 ? "flag.slash" : "flag")
      }
    }
  }
}

/// The strip at a card's bottom: where the task is, what else can be done, and the round check.
struct CardBand<Place: View, Tools: View>: View {
  var ready = true
  let label: LocalizedStringKey
  let id: String
  /// A new task's: add it and start the next one.
  var again: (() -> Void)?
  let done: () -> Void
  @ViewBuilder let place: Place
  @ViewBuilder let tools: Tools

  var body: some View {
    HStack(spacing: 0) {
      place
      Spacer(minLength: 8)
      tools
      if let again {
        Button(action: again) {
          Glyph(.add, 24).foregroundStyle(Tone.primaryText)
            .frame(width: 42, height: 42)
            .background(Tone.again, in: .circle)
            .padding(1).contentShape(.circle)
        }
        .buttonStyle(.plain)
        .opacity(ready ? 1 : 0.38)
        .disabled(!ready)
        .accessibilityLabel("Add and start another")
        .accessibilityIdentifier("add again")
        .padding(.leading, 8)
      }
      Button(action: done) {
        Glyph(.check, 24).foregroundStyle(Tone.primaryForeground)
          .frame(width: 42, height: 42)
          .background(ready ? Tone.primary : Tone.neutralSolid.opacity(0.35), in: .circle)
          .padding(1).contentShape(.circle)
      }
      .buttonStyle(.plain)
      .disabled(!ready)
      .accessibilityLabel(label)
      .accessibilityIdentifier(id)
      .padding(.leading, 8)
    }
    .padding(.leading, 13)
    .padding(.trailing, 11)
    .frame(minHeight: 60)
    .background { Color(light: 0x08000000, dark: 0x1A000000).ignoresSafeArea(edges: .bottom) }
  }
}

/// A button of the band: an icon with a finger's room.
struct BandIcon: View {
  let icon: Icon
  var color = Tone.mutedForeground
  var body: some View {
    Glyph(icon, 22).foregroundStyle(color).frame(width: 44, height: 44).contentShape(.rect)
  }
}

/// A list on the band: its icon on a tile, its name and the section under it.
struct PlaceLabel: View {
  let name: String
  let icon: ListIcon
  var section: String?
  var more = false
  /// The user may only look at it.
  var looks = false

  var body: some View {
    HStack(spacing: 10) {
      ListIconView(icon: icon, color: Tone.foreground, size: 18)
        .frame(width: 32, height: 32)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.tile, style: .continuous))
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
          if looks {
            Glyph(.seen, 14).foregroundStyle(Tone.mutedForeground)
          } else if more {
            Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground.opacity(0.6))
          }
        }
        if let section, !section.isEmpty {
          Text(section).type(Typography.micro).foregroundStyle(Tone.mutedForeground).lineLimit(1)
        }
      }
    }
    .frame(minHeight: 44)
    .contentShape(.rect)
  }
}

/// The round button that sends what's in a field.
struct SendButton: View {
  let ready: Bool
  let send: () -> Void
  var body: some View {
    Button(action: send) {
      Glyph(.arrowUp, 16)
        .foregroundStyle(ready ? Tone.primaryForeground : Tone.mutedForeground)
        .frame(width: 28, height: 28)
        .background(ready ? Tone.primary : Tone.fillQuiet, in: .circle)
        .padding(8).contentShape(.circle).padding(-8)
    }
    .buttonStyle(.plain)
    .disabled(!ready)
  }
}

extension Browse {
  /// Where a task can go: the Inbox, then every list the user may change.
  var places: [Place] {
    [inbox].compactMap { $0 } + areas.flatMap(\.lists).filter { $0.lookOnly != true }
  }

  /// The Inbox or a list by its id.
  func place(_ id: String) -> Place? {
    if let inbox, inbox.id == id { return inbox }
    return areas.lazy.flatMap(\.lists).first { $0.id == id }
  }
}
