import EnsydoKit
import SwiftUI

// A routine held and dragged to another category on the Routines page (Android's RoutineDrag.kt):
// let go over its heading or its routines, it goes there, as the last one. Where it can go says the
// core. With one in a row the List itself drags it (RoutinesView); this is for cards side by side.

/// The Routines page's drag of cards that stand side by side.
@Observable
final class RoutineFiling {
  /// What a held one is over: a group, and which of its rows; nil: the group's heading.
  struct Over: Hashable {
    let group: String
    let row: String?
  }
  /// No view is told of it: the list stays as it is until the routine moves.
  @ObservationIgnored fileprivate private(set) var held: RoutineCard?
  /// The held one, once it has left its place.
  private(set) var moving: RoutineCard?
  private(set) var over: Over?
  /// The card last touched. A List drags a whole row, and asks only the first of several cards in it.
  private(set) var touched: RoutineCard?
  @ObservationIgnored private var touchedAt: TimeInterval = 0
  var page: RoutinesPage?
  /// Which drag it is: the end of an earlier one is told late.
  @ObservationIgnored private var drag = 0

  func filings(of card: RoutineCard) -> [RoutinesPage.Filing] { page?.filings(of: card) ?? [] }

  /// Whether what's on its way can go there.
  func takes(_ group: String) -> Bool { moving != nil && target(group) != nil }

  /// The first category's heading, while the way out of all of them is above it.
  func isUnderNone(_ group: String) -> Bool { moving.flatMap { page?.noneAbove(for: $0) } == group }

  fileprivate func target(_ group: String) -> RoutinesPage.Filing? {
    held.flatMap { card in filings(of: card).first { $0.key == group } }
  }

  /// All cards on screen hear of each touch: the first to tell of a new one ends what the last one
  /// touched, also when that card is gone.
  fileprivate func touch(_ card: RoutineCard, inside: Bool, at: TimeInterval) {
    if touchedAt != at {
      touchedAt = at
      if touched != nil, !inside { touched = nil }
    }
    if inside, touched != card { touched = card }
  }

  fileprivate func lift(_ card: RoutineCard) -> NSItemProvider {
    drag += 1
    let mine = drag
    held = touched ?? card
    if moving != nil || over != nil { (moving, over) = (nil, nil) }
    return Carried { [weak self] in
      Task { @MainActor [weak self] in self?.end(mine) }
    }
  }

  fileprivate func enter(_ here: Over) {
    guard let held else { return }
    if moving == nil { moving = held }
    let now = target(here.group) == nil ? nil : here
    if over != now { over = now }
  }

  fileprivate func leave(_ here: Over) { if over == here { over = nil } }

  private func end(_ mine: Int) {
    if drag == mine, held != nil { (held, moving, over) = (nil, nil, nil) }
  }

  /// Something else is dragged: a routine that was only held can still count as held.
  fileprivate func forget() { end(drag) }

  /// What to do at the end of the drag under way.
  fileprivate func ending() -> () -> Void {
    let mine = drag
    return { [weak self] in self?.end(mine) }
  }
}

extension RoutinesPage.Filing {
  var title: String {
    if shared { return String(localized: "Shared with me") }
    return name.map { Words.name($0) } ?? String(localized: "No category")
  }
}

extension View {
  /// VoiceOver has an action for each category that `card` can go to.
  func files(_ card: RoutineCard) -> some View { modifier(Files(card: card)) }

  /// Held, `card` can be dragged to another category.
  @ViewBuilder func lifts(_ card: RoutineCard, on: Bool) -> some View {
    if on { modifier(Lifts(card: card)) } else { self }
  }

  /// Around all of a card that others stand beside: which of them is touched.
  @ViewBuilder func toldApart(_ card: RoutineCard, on: Bool) -> some View {
    if on { modifier(ToldApart(card: card)) } else { self }
  }

  /// A held routine can be let go on it: a row or the heading (`row` nil) of `group`. `last`: under
  /// it is where it goes.
  func takesRoutine(_ group: String, row: String? = nil, last: Bool = false) -> some View {
    modifier(TakesRoutine(group: group, row: row, last: last))
  }
}

// @feature:habits.categories
private struct Files: ViewModifier {
  let card: RoutineCard
  @Environment(RoutineFiling.self) private var filing: RoutineFiling?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    if let filing, case let ways = filing.filings(of: card), !ways.isEmpty {
      content
        .accessibilityActions {
          ForEach(ways) { way in
            Button("Move to \(way.title)") { session.file(routine: card.id, in: way.category) }
          }
        }
    } else {
      content
    }
  }
}

private struct Lifts: ViewModifier {
  let card: RoutineCard
  @Environment(RoutineFiling.self) private var filing: RoutineFiling?

  func body(content: Content) -> some View {
    if let filing, !filing.filings(of: card).isEmpty {
      content.onDrag { filing.lift(card) } preview: { HeldRoutine(card: card, filing: filing) }
    } else {
      content
    }
  }
}

private struct ToldApart: ViewModifier {
  let card: RoutineCard
  @Environment(RoutineFiling.self) private var filing: RoutineFiling?

  func body(content: Content) -> some View {
    content.background {
      AnyTouch { inside, at in filing?.touch(card, inside: inside, at: at) }
    }
  }
}

/// Under the finger.
private struct HeldRoutine: View {
  let card: RoutineCard
  let filing: RoutineFiling

  var body: some View {
    // Another finger may touch something else on the way.
    let card = filing.moving ?? filing.touched ?? card
    return HStack(spacing: 8) {
      ListIconView(icon: .init(stored: card.icon), color: RoutineInk(card.color).icon, size: 18)
      Text(Words.name(card.name)).type(Typography.body).foregroundStyle(Tone.foreground)
        .lineLimit(1)
    }
    .padding(.horizontal, 14)
    .frame(minHeight: 44)
    .background(Tone.background, in: .rect(cornerRadius: Corner.row, style: .continuous))
    .contentShape(.dragPreview, .rect(cornerRadius: Corner.row, style: .continuous))
  }
}

private struct TakesRoutine: ViewModifier {
  let group: String
  let row: String?
  let last: Bool
  @Environment(RoutineFiling.self) private var filing: RoutineFiling?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    let lit = filing?.over?.group == group
    content
      .background {
        // A heading has room above it.
        if row == nil, lit {
          Tone.accent.clipShape(.rect(cornerRadius: Corner.row, style: .continuous))
            .padding(.top, Self.above).padding(.horizontal, 8)
        }
      }
      .overlay(alignment: .bottom) {
        if last, lit { Capsule().fill(Tone.primary).frame(height: 3).padding(.horizontal, 12) }
      }
      // Hit only while a routine is held: else it would keep the plus from the list.
      .overlay { place(.init(group: group, row: row)) }
      .overlay(alignment: .top) {
        if row == nil, filing?.isUnderNone(group) == true { none }
      }
  }

  private static let above: CGFloat = 32

  /// Over the first category, in the room that its heading has: nothing moves under the finger.
  private var none: some View {
    let on = filing?.over?.group == ""
    return Text("No category").type(Typography.xs).lineLimit(1).minimumScaleFactor(0.5)
      .foregroundStyle(on ? Tone.foreground : Tone.mutedForeground)
      .padding(.horizontal, 8)
      .frame(maxHeight: Self.above - 4)
      .background(
        on ? Tone.accent : Tone.fillQuiet, in: .rect(cornerRadius: Corner.row, style: .continuous))
      .padding(.horizontal, 8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .frame(height: Self.above)
      .overlay { place(.init(group: "", row: nil)) }
      .accessibilityHidden(true)
  }

  private func place(_ here: RoutineFiling.Over) -> some View {
    RowDrop(
      carried: Carried.type, hit: { filing?.held != nil },
      refuses: { filing?.target(here.group) == nil }
    ) { at in
      if at != nil { filing?.enter(here) } else { filing?.leave(here) }
    } letGo: { _ in
      guard let filing, let card = filing.held, let way = filing.target(here.group) else { return }
      session.file(routine: card.id, in: way.category)
    } ending: {
      filing?.ending() ?? {}
    } other: {
      filing?.forget()
    }
  }
}
