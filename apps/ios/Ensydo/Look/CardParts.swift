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
    .padding(.horizontal, 13)
    .padding(.vertical, 5)
    .frame(minHeight: 32)
    .background(fill, in: .rect(cornerRadius: Corner.row, style: .continuous))
    .contentShape(.rect)
  }

  /// A priority, its flag in its colour.
  static func priority(_ level: Int) -> CardChip {
    CardChip(icon: .flag, text: Words.priority(level), iconColor: Tone.priority(level), filled: 1)
  }

  /// A date: red when it's late, blue while it's now.
  static func date(_ icon: Icon, _ text: String, tone: TaskCard.When.Tone?) -> CardChip {
    switch tone {
    case .late: CardChip(icon: icon, text: text, color: Tone.destructive, fill: Tone.destructiveSoft)
    case .now: CardChip(icon: icon, text: text, color: Tone.info, fill: Tone.info.opacity(0.1))
    case nil: CardChip(icon: icon, text: text, color: Tone.mutedForeground)
    }
  }
}

/// What a task has, for a card's chips; what it hasn't is offered on the band.
struct FactChips: View {
  let card: TaskCard
  let plan: (WhenPage) -> Void
  let prioritise: (Int) -> Void
  var unpin: () -> Void = {}
  let tag: () -> Void

  var body: some View {
    if !card.row.isNote {
      if let chip = card.when.chip, let start = Words.start(chip) {
        let icon: Icon = chip.someday ? .someday : chip.repeat ? .repeats : .calendar
        Button { plan(.main) } label: { CardChip.date(icon, start, tone: card.when.tone) }
          .accessibilityIdentifier("when")
      }
      if let chip = card.when.chip, let deadline = Words.deadline(chip) {
        Button { plan(.deadline) } label: {
          CardChip.date(.deadline, deadline, tone: chip.start == nil ? card.when.tone : nil)
        }
      }
      if card.row.priority > 0 {
        Menu {
          Priorities(on: card.row.priority, pick: prioritise)
        } label: {
          CardChip.priority(card.row.priority)
        }
      }
    }
    if card.row.pinned {
      Button(action: unpin) {
        CardChip(icon: .pin, text: String(localized: "Pinned"), iconColor: Tone.pin, filled: 0.25)
      }
      .accessibilityLabel("Unpin")
    }
    if !card.row.tags.isEmpty {
      Button(action: tag) {
        CardChip(
          icon: .tag, text: card.row.tags.joined(separator: ", "), iconColor: Tone.mutedForeground)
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
  let done: () -> Void
  @ViewBuilder let place: Place
  @ViewBuilder let tools: Tools

  var body: some View {
    HStack(spacing: 0) {
      place
      Spacer(minLength: 8)
      tools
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

  var body: some View {
    HStack(spacing: 10) {
      ListIconView(icon: icon, color: Tone.foreground, size: 18)
        .frame(width: 32, height: 32)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.tile, style: .continuous))
      VStack(alignment: .leading, spacing: 2) {
        HStack(spacing: 4) {
          Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
          if more { Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground.opacity(0.6)) }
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
  /// The Inbox, then every list.
  var places: [Place] { [inbox].compactMap { $0 } + areas.flatMap(\.lists) }

  /// The Inbox or a list by its id.
  func place(_ id: String) -> Place? {
    if let inbox, inbox.id == id { return inbox }
    return areas.lazy.flatMap(\.lists).first { $0.id == id }
  }
}
