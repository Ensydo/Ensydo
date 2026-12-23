import EnsydoKit
import SwiftUI

/// The routine whose details are open. A row opens them, wherever it stands.
@Observable
final class OpenRoutine {
  struct ID: Identifiable, Hashable { let id: String }
  var routine: ID?
  func open(_ id: String) { routine = ID(id: id) }
}

/// A routine on Today: its round box, its name and how far it is.
struct RoutineRowView: View {
  @Environment(Session.self) private var session
  @Environment(OpenRoutine.self) private var open
  let routine: RoutineRow
  /// `2026-12-23`
  let today: String
  @ScaledMetric(relativeTo: .body) private var place = 30.0

  private var name: String { Words.name(routine.name) }
  private var ink: RoutineInk { .init(routine.color) }

  var body: some View {
    HStack(spacing: 0) {
      if routine.takesPart {
        Button(action: ring) {
          RoutineCheck(kind: routine.kind, done: routine.done, fraction: routine.fraction, ink: ink)
            .frame(width: place, height: place, alignment: .leading)
            .padding(.vertical, 7).padding(.leading, 16)
            .contentShape(.rect)
            .padding(.vertical, -7).padding(.leading, -16)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Words.ring(name, kind: routine.kind, more: routine.more == true))
        .accessibilityAddTraits(routine.done ? .isSelected : [])
        .accessibilityIdentifier("check \(routine.name)")
      } else {
        ListIconView(icon: .init(stored: routine.icon), color: ink.icon, size: 16)
          .frame(width: place, height: place, alignment: .leading)
      }
      Line(spacing: 8) {
        Text(name).type(Typography.rowTitle).foregroundStyle(Tone.foreground).lineLimit(1)
          .layoutPriority(-1)
        if let progress = routine.progress {
          Text(Words.progress(progress)).type(Typography.xs).monospacedDigit()
        }
        if let list = routine.listName, !list.isEmpty {
          AtMost(width: 128) { Text(list).type(Typography.xs).lineLimit(1) }.layoutPriority(-1)
        }
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.vertical, 4)
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(.rect)
      .onTapGesture { open.open(routine.id) }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isButton)
      .accessibilityIdentifier("open \(routine.name)")
      if routine.join { JoinButton(id: routine.id) }
    }
    .padding(.horizontal, 16)
    .padding(.top, RowPadding.normalTop)
    .padding(.bottom, RowPadding.normalBottom)
    .sensoryFeedback(.success, trigger: routine.done) { _, now in now }
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      if routine.takesPart {
        Button(action: ring) { Label { Text(swipe) } icon: { Icon.check.image() } }
          .tint(routine.kind == .avoid ? Tone.warning : Tone.success)
      }
    }
    .swipeActions(edge: .trailing) {
      if routine.takesPart, routine.kind == .build {
        Button { session.tap(routine: routine.id, on: today, .skip) } label: {
          Label {
            Text(routine.skipped ? "Don’t skip today" : "Skip today")
          } icon: {
            Icon.skip.image()
          }
        }
        .tint(Tone.neutralSolid)
      }
    }
    .pageRow()
  }

  private var swipe: LocalizedStringKey {
    if routine.kind == .avoid { return "Log a slip" }
    if routine.more == true { return "One more" }
    return routine.done ? "Mark as not done" : "Mark as done"
  }

  private func ring() { session.tap(routine: routine.id, on: today, .ring) }
}

extension Words {
  /// What a tap on a routine's box does.
  static func ring(_ name: String, kind: RoutineKind, more: Bool) -> String {
    if kind == .avoid { return String(localized: "Log a slip: \(name)") }
    return more ? String(localized: "One more for \(name)") : String(localized: "Mark \(name) done")
  }
}

struct JoinButton: View {
  @Environment(Session.self) private var session
  let id: String

  var body: some View {
    Button { session.joinRoutine(id) } label: {
      Text("Join").type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .padding(.horizontal, 12)
        .frame(minHeight: 32)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .padding(.vertical, 6)
        .contentShape(.rect)
        .padding(.vertical, -6)
    }
    .buttonStyle(.plain)
  }
}
