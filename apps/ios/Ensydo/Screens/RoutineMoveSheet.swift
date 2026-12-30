import EnsydoKit
import SwiftUI

/// Move to a list…: a routine into a list, whose people see it then, or back to only the user.
struct RoutineMoveSheet: View {
  let id: String
  let hub: ScreenHub

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text("Move to a list…").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
        .padding(.top, 28).padding(.bottom, 8).padding(.horizontal, 20)
      RoutinePlaces(id: id, hub: hub)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }
}

/// Where a routine can go, and the button that moves it and closes the sheet.
struct RoutinePlaces: View {
  let id: String
  let hub: ScreenHub
  @State private var pick: RoutineMove.Pick?
  @State private var model: ScreenModel<RoutineMove>
  /// What was read last stays while the next pick is.
  @State private var shown: RoutineMove?
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  init(id: String, hub: ScreenHub) {
    self.id = id
    self.hub = hub
    _model = State(initialValue: ScreenModel(.routineMove(id, nil), hub))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let shown {
        ScrollView { places(shown).padding(.horizontal, 16).padding(.bottom, 12) }
          .scrollBounceBehavior(.basedOnSize)
        button(shown).padding(.horizontal, 16).padding(.vertical, 12)
      } else {
        Spacer(minLength: 0)
      }
    }
    .task(id: pick) {
      let model = ScreenModel<RoutineMove>(.routineMove(id, pick), hub)
      self.model = model
      await model.run()
    }
    .onChange(of: model.shown.model) { if let now = model.shown.model { shown = now } }
  }

  private func places(_ m: RoutineMove) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if m.onlyMe {
        Pick(name: String(localized: "Only me"), on: m.onlyMePicked) {
          pick = RoutineMove.Pick(list: nil, mode: m.pick.mode)
        }
        .accessibilityIdentifier("move to me")
      }
      ForEach(m.lists) { one in
        Pick(name: Words.name(one.name), on: one.picked) {
          pick = RoutineMove.Pick(list: one.id, mode: m.pick.mode)
        }
        .accessibilityIdentifier("move to \(one.name)")
      }
      if m.modeShown {
        ModeChoice(mode: m.pick.mode) { pick = RoutineMove.Pick(list: m.pick.list, mode: $0) }
          .padding(.top, 16)
      }
    }
    .sensoryFeedback(.selection, trigger: m.pick)
  }

  private func button(_ m: RoutineMove) -> some View {
    let name: LocalizedStringKey =
      switch m.action {
      case .none: "Move"
      case .save: "Save"
      case .moveTo(let list): "routine.moveTo \(Words.name(list))"
      case .moveToMe: "Move to Only me"
      }
    return WideButton(name) {
      session.moveRoutine(id, m.pick)
      dismiss()
    }
    .disabled(m.action == .none)
    .accessibilityIdentifier("move routine here")
  }
}
