import EnsydoKit
import SwiftUI

/// What a tap on a routine asks before it's written: a slip, whose turn it was, how much.
struct RoutineAskSheet: View {
  let ask: RoutineAsk
  @State private var model: ScreenModel<RoutineDay>
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  init(ask: RoutineAsk, hub: ScreenHub) {
    self.ask = ask
    _model = State(initialValue: ScreenModel(.routineDay(ask.routine, ask.date), hub))
  }

  private var gone: Bool { if case .missing = model.shown { true } else { false } }

  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      if let day = model.shown.model {
        switch ask.what {
        case .slip: slip(day)
        case .who: who(day)
        case .credit: credit(day)
        case .add: AddToRoutine(day: day) { session.tap(routine: ask.routine, on: ask.date, $0) }
        }
      } else {
        Color.clear.frame(height: 120)
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, 28)
    .padding(.bottom, 16)
    .fitted()
    .task { await model.run() }
    .onChange(of: gone) { if gone { dismiss() } }
  }

  private func title(_ words: String) -> some View {
    Text(words).type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
      .accessibilityAddTraits(.isHeader)
  }

  private func write(_ tap: RoutineTap) {
    session.tap(routine: ask.routine, on: ask.date, tap)
    dismiss()
  }

  @ViewBuilder private func slip(_ day: RoutineDay) -> some View {
    title(String(localized: "Log a slip: \(Words.name(day.name))"))
    Group {
      if let ends = day.slipEnds, ends > 0 {
        Text("Ends the \(Int(ends))-day run. You can undo it.")
      } else {
        Text("You can undo it.")
      }
    }
    .type(Typography.body).foregroundStyle(Tone.mutedForeground)
    VStack(spacing: 8) {
      WideButton("Log a slip") { write(.slip) }.accessibilityIdentifier("log slip")
      WideButton("Cancel", quiet: true) { dismiss() }
    }
  }

  @ViewBuilder private func who(_ day: RoutineDay) -> some View {
    if let who = day.who {
      let turn = who.turn.name
      title(String(localized: "\(turn)’s turn. Who did it?"))
      VStack(spacing: 8) {
        person(who.turn, turn, note: ticked(who)) { write(.who(who.turn.id)) }
        if let me = day.people.first(where: \.you) {
          person(
            me, String(localized: "Me"),
            note: String(localized: "You did it for \(turn). It stays \(turn)’s turn.")
          ) { write(.who(nil)) }
        }
      }
    } else {
      // Nobody's turn any more: done on another device meanwhile.
      Color.clear.frame(height: 1).onAppear { dismiss() }
    }
  }

  private func ticked(_ who: RoutineDay.Who) -> String {
    let turn = who.turn.name
    guard let next = who.next else { return String(localized: "Ticked off for \(turn).") }
    return next.you
      ? String(localized: "Ticked off for \(turn). The next turn is yours.")
      : String(localized: "Ticked off for \(turn). Then it’s \(next.name)’s turn.")
  }

  private func person(
    _ person: RoutinePerson, _ name: String, note: String, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      HStack(spacing: 12) {
        Face(avatar: person.avatar, size: 28)
        VStack(alignment: .leading, spacing: 0) {
          Text(name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          Text(note).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(12)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.surface, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private func credit(_ day: RoutineDay) -> some View {
    title(String(localized: "Who did it?"))
    VStack(spacing: 4) {
      ForEach(day.people) { person in
        let on = person.id == day.credited
        Button { write(.credit(person.id)) } label: {
          HStack(spacing: 12) {
            Face(avatar: person.avatar, size: 28)
            Text(person.you ? String(localized: "You") : person.name)
              .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
            Spacer(minLength: 0)
            if on { Glyph(.check, 16).foregroundStyle(Tone.foreground) }
          }
          .padding(.horizontal, 12)
          .frame(minHeight: 48)
          .background(
            on ? Tone.selection : .clear, in: .rect(cornerRadius: Corner.control, style: .continuous))
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
      }
    }
  }
}

/// How much of a day is done, added to and typed. It stays open: a tap is often one of several.
private struct AddToRoutine: View {
  let day: RoutineDay
  let tap: (RoutineTap) -> Void
  @State private var typed = ""
  @FocusState private var typing: Bool

  var body: some View {
    Text(
      verbatim:
        "\(Words.name(day.name)) · \(Words.routineDay(day.date, days: day.days, thisYear: day.thisYear))"
    )
    .type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
    .accessibilityAddTraits(.isHeader)
    HStack(spacing: 16) {
      round(.none, String(localized: "\(Words.name(day.name)) less"), on: day.less) { add(-day.step) }
      Text(amount).type(Typography.titleInput).monospacedDigit().foregroundStyle(Tone.foreground)
        .contentTransition(.numericText())
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("routine amount")
      round(.add, String(localized: "\(Words.name(day.name)) more"), on: day.more) { add(day.step) }
    }
    .animation(.snappy, value: day.amount)
    .sensoryFeedback(.selection, trigger: day.amount)
    if day.field {
      if !day.steps.isEmpty {
        HStack(spacing: 8) {
          ForEach(day.steps, id: \.self) { n in
            quiet("+\(Words.number(n))", on: day.more) { add(n) }
          }
        }
      }
      HStack(spacing: 8) {
        TextField("Amount", text: $typed, prompt: .quiet("Amount"))
          .keyboardType(.decimalPad)
          .focused($typing)
          .type(Typography.input)
          .foregroundStyle(Tone.foreground)
        Text(Words.unit(day.unit, day.amount)).type(Typography.body).foregroundStyle(Tone.mutedForeground)
        // The number pad has no key of its own to finish with.
        if typing {
          Button("Done") { typing = false }.type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
        }
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .onAppear { reset() }
      // A tap on − or + leaves the field focused: what it says is the amount all the same.
      .onChange(of: day.amount) { reset() }
      .onChange(of: typing) { if !typing { set() } }
      .onDisappear { set() }
    }
    if day.canAll {
      HStack(spacing: 8) {
        if day.canSkipDay {
          quiet(day.skipped ? String(localized: "Don’t skip") : String(localized: "Skip this day"), on: true) {
            tap(.skipDay)
          }
        }
        quiet(String(localized: "All \(Words.number(day.need))"), on: day.all) { tap(.all) }
      }
    }
  }

  private var amount: String {
    if day.kind == .avoid { return Words.number(day.amount) }
    return day.field
      ? Words.amount(day.amount, of: day.need, day.unit)
      : "\(Words.number(day.amount))/\(Words.number(day.need))"
  }

  private func reset() { typed = Words.number(day.amount) }

  /// What's typed, in the phone's way of writing numbers; what isn't one goes back.
  private func set() {
    guard let n = changed else { return reset() }
    tap(.set(n))
  }

  /// Onto what's typed, when that isn't written yet.
  private func add(_ step: Double) {
    guard let n = changed else { return tap(.by(step)) }
    let sum = min(Swift.max(n + step, 0), day.max)
    typed = Words.number(sum)
    tap(.set(sum))
  }

  /// The amount typed, if it's another one.
  private var changed: Double? {
    // Untouched: a number shown rounded stays what it is.
    guard day.field, typed != Words.number(day.amount),
      let n = try? Double(typed, format: .number), n >= 0, n != day.amount
    else { return nil }
    return min(n, day.max)
  }

  private func round(_ icon: Icon, _ label: String, on: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Glyph(icon, 20).foregroundStyle(Tone.foreground)
        .frame(width: 48, height: 48)
        .background(Tone.fillQuiet, in: .circle)
    }
    .buttonStyle(.plain)
    .disabled(!on)
    .opacity(on ? 1 : 0.5)
    .accessibilityLabel(label)
  }

  private func quiet(_ words: String, on: Bool, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(words).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .disabled(!on)
    .opacity(on ? 1 : 0.5)
  }
}
