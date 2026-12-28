import EnsydoKit
import SwiftUI

/// Pages of the When sheet.
enum WhenPage: String, Identifiable, Hashable {
  case main, time, deadline, deadlineTime, repeats, reminders, deadlineReminders
  var id: Self { self }
}

/// The dates of a task, or of those selected: a date typed in words, the quick days, a month, then the time, the deadline,
/// the repeat and the reminders on pages of their own. Every tap is saved at once and the sheet
/// shows what the core says back.
struct WhenSheet: View {
  let dates: Dates
  /// Where the taps go.
  let edit: (WhenEdit) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var path: [WhenPage]

  init(_ dates: Dates, first: WhenPage = .main, edit: @escaping (WhenEdit) -> Void) {
    self.dates = dates
    self.edit = edit
    _path = State(initialValue: first == .main ? [] : [first])
  }

  var body: some View {
    NavigationStack(path: $path) {
      page { MainPage(dates: dates, edit: edit, close: { dismiss() }) { path.append($0) } }
        .toolbarVisibility(.hidden, for: .navigationBar)
        .safeAreaInset(edge: .bottom, spacing: 0) {
          bar(dates.many || dates.chip != nil ? "Clear" : nil, id: "when-clear") { edit(.clear) }
        }
        .navigationDestination(for: WhenPage.self) { at in
          page { content(at) }
            .navigationTitle(title(at))
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom, spacing: 0) {
              bar(at == .deadline && deadline != nil ? "Remove deadline" : nil, id: "remove-deadline") {
                edit(.deadline(nil))
                if !path.isEmpty { path.removeLast() }
              }
            }
        }
    }
    .presentationDetents([.height(620), .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }

  private var deadline: DateFact? { dates.chip?.deadline }

  private func page(@ViewBuilder _ content: () -> some View) -> some View {
    ScrollView {
      content()
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.immediately)
    .background(Tone.card)
  }

  private func title(_ page: WhenPage) -> LocalizedStringKey {
    switch page {
    case .main: "When"
    case .time: "Start time"
    case .deadline: "Deadline"
    case .deadlineTime: "Deadline time"
    case .repeats: "Repeat"
    case .reminders, .deadlineReminders: "Reminders"
    }
  }

  @ViewBuilder private func content(_ page: WhenPage) -> some View {
    switch page {
    case .main: EmptyView()
    case .time:
      TimePage(
        time: dates.picker.start?.time, length: dates.picker.length, deadline: false, edit: edit)
    case .deadlineTime:
      TimePage(time: deadline?.time, deadline: true, edit: edit)
    case .deadline: DeadlinePage(dates: dates, edit: edit) { path.append($0) }
    case .repeats: RepeatPage(dates: dates) { edit(.repeat($0)) }
    case .reminders:
      if let choices = dates.reminderChoices {
        ReminderPage(set: dates.reminders, choices: choices, deadline: false, edit: edit)
      }
    case .deadlineReminders:
      if let choices = dates.deadlineReminderChoices {
        ReminderPage(set: dates.deadlineReminders, choices: choices, deadline: true, edit: edit)
      }
    }
  }

  /// What takes the dates away, and the check that ends the page.
  private func bar(_ clear: LocalizedStringKey?, id: String, _ action: @escaping () -> Void)
    -> some View
  {
    HStack {
      if let clear {
        Button(action: action) {
          Text(clear).type(Typography.bodyMedium).foregroundStyle(Tone.destructive)
            .padding(.horizontal, 14).frame(minHeight: 44).contentShape(.rect)
        }
        .accessibilityIdentifier(id)
      }
      Spacer(minLength: 8)
      Button {
        if path.isEmpty { dismiss() } else { path.removeLast() }
      } label: {
        Glyph(.check, 18).foregroundStyle(Tone.primaryForeground)
          .frame(width: 96, height: 44)
          .background(Tone.primary, in: .rect(cornerRadius: Corner.control, style: .continuous))
      }
      .accessibilityLabel("Done")
      .accessibilityIdentifier(path.isEmpty ? "when-done" : "page-done")
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
    .background(Tone.card)
  }
}

// MARK: The first page

private struct MainPage: View {
  let dates: Dates
  let edit: (WhenEdit) -> Void
  let close: () -> Void
  let show: (WhenPage) -> Void
  @Environment(Session.self) private var session
  @State private var typed = ""
  /// The reading with the text it was read from: it counts only while that's what's typed.
  @State private var read: (text: String, reading: WhenReading?)?

  private var start: TaskCard.Picker.Due? { dates.picker.start }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      TextField(
        "fri 3pm, every mon, someday…", text: $typed, prompt: .quiet("fri 3pm, every mon, someday…"))
        .type(Typography.input)
        .submitLabel(.done)
        .autocorrectionDisabled()
        .onSubmit(apply)
        .padding(.horizontal, 14)
        .frame(minHeight: 44)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .accessibilityLabel("Type a date")
        .accessibilityIdentifier("when-type")
      if typed.trimmingCharacters(in: .whitespaces).isEmpty { quick } else { reading }
      MonthGrid(
        selected: start?.date, marked: dates.chip?.deadline?.date, week: dates.picker.week
      ) { edit(.start($0)) }
      tiles
    }
    .padding(.top, 24)
    .task(id: typed) {
      let text = typed
      let reading = await session.reading(text)
      if !Task.isCancelled { read = (text, reading) }
    }
  }

  private func apply() {
    guard let read, read.text == typed, read.reading != nil else { return }
    edit(.typed(typed))
    close()
  }

  private var quick: some View {
    HStack(spacing: 8) {
      ForEach(dates.picker.quick) { day in
        QuickTile(
          label: Words.quickTile(day.kind), on: day.on && day.kind == "evening", deadline: false
        ) {
          edit(.quick(day.date, evening: day.kind == "evening"))
        } mark: {
          Glyph(Words.icon(day.kind), 18)
        }
        .accessibilityIdentifier("pick \(day.kind)")
      }
    }
  }

  /// In the quick days' place, at their height.
  @ViewBuilder private var reading: some View {
    if let read, read.text == typed {
      if let reading = read.reading {
        Button(action: apply) {
          HStack(spacing: 10) {
            Glyph(reading.someday ? .someday : .calendar, 18)
            Text(Words.reading(reading)).type(Typography.bodyMedium).lineLimit(1)
            Spacer(minLength: 0)
          }
          .foregroundStyle(Tone.primaryText)
          .padding(.horizontal, 14)
          .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
          .background(Tone.accent, in: .rect(cornerRadius: Corner.control, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("when-typed")
      } else {
        Text("No date in that").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.horizontal, 14).frame(minHeight: 56)
      }
    } else {
      Color.clear.frame(height: 56)
    }
  }

  private var time: String? { dates.chip?.start?.time.map(Words.time) }
  private var length: String? { dates.picker.length.picked.map(Words.length) }

  private var tiles: some View {
    TilePairs {
      PageTile(
        id: "time", icon: .clock, label: time == nil && length != nil ? "Duration" : "Start time",
        value: time == nil && length == nil
          ? nil : [time, length].compactMap { $0 }.joined(separator: " · "),
        clear: { edit(.clearTime) }
      ) { show(.time) }
      .disabled(start == nil)
      PageTile(
        id: "deadline", icon: .deadline, label: "Deadline", value: dates.chip.flatMap(Words.deadline),
        red: true, clear: { edit(.deadline(nil)) }
      ) { show(.deadline) }
    } below: {
      PageTile(
        id: "repeat", icon: .repeats, label: "Repeat", value: dates.picker.repeat.map(Words.repeats),
        clear: { edit(.repeat(.unit(nil))) }
      ) { show(.repeats) }
      .disabled(start == nil)
      PageTile(
        id: "reminder", icon: .bell, label: "Reminder", value: Words.reminders(dates.reminders),
        clear: { edit(.clearReminders(ofDeadline: false)) }
      ) { show(.reminders) }
      .disabled(start == nil)
    }
  }
}

// MARK: The other pages

private struct DeadlinePage: View {
  let dates: Dates
  let edit: (WhenEdit) -> Void
  let show: (WhenPage) -> Void

  var body: some View {
    let deadline = dates.chip?.deadline
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        ForEach(dates.picker.deadlineQuick) { day in
          QuickTile(label: Words.quickTile(day.kind), on: day.on, deadline: true) {
            edit(.deadline(day.date))
          } mark: {
            Text(day.note == "weekday" ? Words.shortWeekday(day.date) : Words.shortDate(day.date))
              .type(Typography.xs)
          }
          .accessibilityIdentifier("deadline \(day.kind)")
        }
      }
      MonthGrid(
        selected: deadline?.date, marked: dates.chip?.start?.date, deadline: true,
        week: dates.picker.week
      ) { edit(.deadline($0)) }
      TilePairs {
        PageTile(
          id: "deadline time", icon: .clock, label: "Time", value: deadline?.time.map(Words.time), red: true,
          clear: { edit(.time(nil, ofDeadline: true)) }
        ) { show(.deadlineTime) }
        PageTile(
          id: "deadline reminder", icon: .bell, label: "Reminder", value: Words.reminders(dates.deadlineReminders), red: true,
          clear: { edit(.clearReminders(ofDeadline: true)) }
        ) { show(.deadlineReminders) }
      } below: {
        EmptyView()
      }
      .disabled(deadline == nil)
    }
    .padding(.top, 8)
  }
}

/// All day, or at a time.
private struct TimePage: View {
  let time: String?
  let length: TaskCard.Length?
  let deadline: Bool
  let edit: (WhenEdit) -> Void
  /// Where the wheels start: the time set last.
  @AppStorage private var last: String

  private static let suggested = ["09:00", "12:00", "15:00", "18:00"]

  init(
    time: String?, length: TaskCard.Length? = nil, deadline: Bool,
    edit: @escaping (WhenEdit) -> Void
  ) {
    self.time = time
    self.length = length
    self.deadline = deadline
    self.edit = edit
    _last = AppStorage(wrappedValue: "09:00", deadline ? "lastTime:deadline" : "lastTime:start")
  }

  private func set(_ time: String?) {
    if let time { last = time }
    edit(.time(time, ofDeadline: deadline))
  }

  var body: some View {
    VStack(spacing: 16) {
      Picker("Time", selection: Binding { time != nil } set: { set($0 ? last : nil) }) {
        Text("All day").tag(false)
        Text("Time").tag(true)
      }
      .pickerStyle(.segmented)
      if let time {
        HStack(spacing: 8) {
          ForEach(Self.suggested, id: \.self) { at in
            Choice(text: Words.time(at), on: at == time, wide: true) { set(at) }
          }
        }
        DatePicker(
          "Time",
          selection: Binding {
            Words.clock(time) ?? .now
          } set: {
            set(Words.clock($0))
          }, displayedComponents: .hourAndMinute
        )
        .datePickerStyle(.wheel)
        .labelsHidden()
      }
      if let length, let from = length.from { LengthPart(length: length, from: from, edit: edit) }
    }
    .padding(.top, 8)
  }
}

/// How long it takes: none, the usual lengths, one typed in words, and what it comes to.
private struct LengthPart: View {
  let length: TaskCard.Length
  let from: DateFact
  let edit: (WhenEdit) -> Void
  @State private var typing = false
  @State private var text = ""
  @FocusState private var focused: Bool

  private var span: String {
    if let time = from.time {
      return [time, length.ends].compactMap { $0 }.map(Words.time).joined(separator: " – ")
    }
    return [from, length.lastDay].compactMap { $0 }.map(Words.longDate).joined(separator: " – ")
  }

  /// Once only: the field's end and the page's can both come.
  private func send() {
    guard typing else { return }
    typing = false
    if !text.trimmingCharacters(in: .whitespaces).isEmpty { edit(.lengthTyped(text)) }
    text = ""
  }

  private func pick(_ minutes: Int?) {
    // A length tapped takes the place of one half typed.
    (typing, text) = (false, "")
    edit(.length(minutes))
  }

  var body: some View {
    let columns = Array(
      repeating: GridItem(.flexible(), spacing: 8), count: from.time == nil ? 3 : 4)
    VStack(alignment: .leading, spacing: 8) {
      Text("Duration").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      LazyVGrid(columns: columns, spacing: 8) {
        Choice(text: String(localized: "None"), on: length.picked == nil, wide: true) { pick(nil) }
          .accessibilityIdentifier("duration none")
        ForEach(length.choices, id: \.minutes) { choice in
          Choice(text: Words.length(choice.word), on: choice.on, wide: true) {
            pick(choice.minutes)
          }
          .accessibilityIdentifier("duration \(choice.minutes)")
        }
        if typing {
          TextField("Custom", text: $text, prompt: .quiet("Custom"))
            .type(Typography.body)
            .multilineTextAlignment(.center)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .focused($focused)
            .onAppear { focused = true }
            .onSubmit(send)
            .onChange(of: focused) { if !focused { send() } }
            .onDisappear(perform: send)
            .padding(.horizontal, 6)
            .frame(minHeight: 40)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            .accessibilityIdentifier("duration typed")
        } else {
          Choice(
            text: length.other
              ? length.picked.map(Words.length) ?? "" : String(localized: "Custom"),
            on: length.other, wide: true
          ) { typing = true }
          .accessibilityIdentifier("duration custom")
        }
      }
      Text(span).type(Typography.section).foregroundStyle(Tone.foreground)
        .accessibilityIdentifier("duration span")
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct RepeatPage: View {
  let dates: Dates
  let edit: (RepeatEdit) -> Void
  /// Week stays Week while its days come to Monday to Friday, which reads as every weekday.
  @State private var week = false

  private var unit: RepeatFacts.Unit? {
    guard let r = dates.picker.repeat else { return nil }
    return week && r.freq == .weekly ? .week : r.unit
  }

  var body: some View {
    let r = dates.picker.repeat
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(Words.repeatSummary(r, start: dates.picker.start?.date))
          .type(Typography.section).foregroundStyle(Tone.foreground)
          .accessibilityIdentifier("repeat summary")
        if r == nil {
          Text("Pick how often it repeats below.")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 14).padding(.vertical, 12)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      Picker(
        "Repeat",
        selection: Binding {
          unit
        } set: { picked in
          week = picked == .week
          if picked != unit { edit(.unit(picked)) }
        }
      ) {
        Text("Never").tag(RepeatFacts.Unit?.none)
        Text("Day").tag(RepeatFacts.Unit?.some(.day))
        Text("Week").tag(RepeatFacts.Unit?.some(.week))
        Text("Month").tag(RepeatFacts.Unit?.some(.month))
        Text("Year").tag(RepeatFacts.Unit?.some(.year))
      }
      .pickerStyle(.segmented)
      if let r { details(r) }
    }
    .padding(.top, 8)
    .animation(.snappy, value: r)
  }

  @ViewBuilder private func details(_ r: RepeatFacts) -> some View {
    switch unit {
    case .day:
      Picker("Day", selection: Binding { r.workdays } set: { edit(.daily(workdays: $0)) }) {
        Text("Every day").tag(false)
        Text("Weekdays").tag(true)
      }
      .pickerStyle(.segmented)
    case .week:
      HStack(spacing: 4) {
        ForEach(dates.picker.week, id: \.self) { day in
          Choice(text: String(Words.weekday(day).prefix(2)), on: r.days.contains(day), wide: true) {
            week = true
            edit(.day(day))
          }
          .accessibilityLabel(Words.weekday(day, full: true))
        }
      }
    case .month:
      Picker("Month", selection: Binding { r.last } set: { edit(.last($0)) }) {
        Text("On day \(String(r.monthDay))").tag(false)
        Text("Last day of the month").tag(true)
      }
      .pickerStyle(.segmented)
    case .year, nil: EmptyView()
    }
    VStack(spacing: 0) {
      if !(unit == .day && r.workdays) {
        Stepper {
          line("Every", Words.step(r))
        } onIncrement: {
          if r.interval < 999 { edit(.step(1)) }
        } onDecrement: {
          if r.interval > 1 { edit(.step(-1)) }
        }
        .padding(.vertical, 6)
      }
      Toggle(isOn: Binding { r.fromDone } set: { edit(.fromDone($0)) }) {
        VStack(alignment: .leading, spacing: 0) {
          Text("Count from completion").type(Typography.row)
          Text("The next date follows when you tick it off").type(Typography.meta)
            .foregroundStyle(Tone.mutedForeground)
        }
      }
      .padding(.vertical, 8)
      Toggle(isOn: Binding { r.paused } set: { edit(.paused($0)) }) {
        Text("Pause").type(Typography.row)
      }
      .padding(.vertical, 8)
      line("Ends", Words.repeatEnd(r)).padding(.vertical, 12)
      Picker("Ends", selection: Binding { r.end } set: { edit(.end($0)) }) {
        Text("Never").tag(RepeatFacts.End.never)
        Text("On date").tag(RepeatFacts.End.date)
        Text("After a count").tag(RepeatFacts.End.count)
      }
      .pickerStyle(.segmented)
      .padding(.bottom, 12)
      if r.end == .count, let left = r.left {
        Stepper(
          "Number of times", value: Binding { left } set: { edit(.left($0)) }, in: 1...9999
        )
        .type(Typography.row)
        .padding(.bottom, 12)
      }
    }
    .tint(Tone.primary)
    .foregroundStyle(Tone.foreground)
    .padding(.horizontal, 14)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    if r.end == .date {
      MonthGrid(selected: r.until, week: dates.picker.week) { edit(.until($0)) }
    }
  }

  private func line(_ label: LocalizedStringKey, _ value: String) -> some View {
    HStack {
      Text(label).type(Typography.row)
      Spacer(minLength: 8)
      Text(value).type(Typography.row).foregroundStyle(Tone.mutedForeground)
    }
  }
}

private struct ReminderPage: View {
  let set: [TaskCard.Reminder]
  let choices: TaskCard.ReminderChoices
  let deadline: Bool
  let edit: (WhenEdit) -> Void

  var body: some View {
    let ink = deadline ? Tone.destructive : Tone.mutedForeground
    VStack(alignment: .leading, spacing: 12) {
      if let due = choices.due {
        let at = due.time.map { Words.longDate(due) + ", " + Words.time($0) }
          ?? String(localized: "\(Words.longDate(due)) (all day)")
        Text(deadline ? "Deadline \(at)" : "For \(at)")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      VStack(spacing: 2) {
        if set.isEmpty {
          Text("No reminders yet.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12).background(Tone.fillQuiet)
        }
        ForEach(set, id: \.minutes) { reminder in
          HStack(spacing: 12) {
            Glyph(.bell, 16).foregroundStyle(ink)
            VStack(alignment: .leading, spacing: 0) {
              if let fires = reminder.fires {
                Text([Words.longDate(fires), fires.time.map(Words.time)].compactMap { $0 }
                  .joined(separator: ", "))
                  .type(Typography.row)
                  .foregroundStyle(deadline ? Tone.destructive : Tone.foreground)
              }
              Text(Words.reminder(reminder.word)).type(Typography.meta)
                .foregroundStyle(Tone.mutedForeground)
            }
            Spacer(minLength: 0)
            Button {
              edit(.reminder(minutes: reminder.minutes, on: false, ofDeadline: deadline))
            } label: {
              Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
                .frame(width: 44, height: 44).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove reminder")
          }
          .padding(.leading, 12)
          .frame(minHeight: 52)
          .background(Tone.fillQuiet)
        }
      }
      .clipShape(.rect(cornerRadius: Corner.surface, style: .continuous))
      if !choices.chips.isEmpty {
        Group {
          if choices.tonight {
            Text("Add")
          } else if choices.due?.time != nil {
            Text("How long before")
          } else {
            Text("How many days before, at \(Words.time("09:00"))")
          }
        }
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        Flow(spacing: 6) {
          ForEach(Array(zip(choices.chips, zip(choices.words, choices.on))), id: \.0) { chip in
            let (minutes, (word, on)) = chip
            Choice(text: Words.reminderChip(word), on: on) {
              edit(.reminder(minutes: Double(minutes), on: !on, ofDeadline: deadline))
            }
            .disabled(choices.full && !on)
            .accessibilityIdentifier("reminder \(minutes)")
          }
        }
      }
      if let due = choices.due { OtherPart(due: due, set: set, deadline: deadline, edit: edit) }
    }
    .padding(.top, 8)
    .animation(.snappy, value: set)
  }
}

/// A reminder of one's own on wheels: how long before a time, or which day before an all-day date
/// and when on it. The core says what that comes to.
private struct OtherPart: View {
  let due: DateFact
  let set: [TaskCard.Reminder]
  let deadline: Bool
  let edit: (WhenEdit) -> Void
  @Environment(Session.self) private var session
  @State private var open = false
  @State private var wheel = ReminderWheel()
  /// The answer with what it's for: Add waits for the one for where the wheels stand.
  @State private var answer: (asked: Ask, other: OtherReminder)?

  private struct Ask: Hashable {
    let due: DateFact
    let wheel: ReminderWheel
    let set: [Double]
  }
  private var ask: Ask { Ask(due: due, wheel: wheel, set: set.map(\.minutes)) }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Button {
        withAnimation(.snappy) { open.toggle() }
      } label: {
        HStack(spacing: 6) {
          Glyph(.add, 16)
          Text("Add custom…").type(Typography.bodyMedium)
        }
        .foregroundStyle(Tone.primaryText)
        .frame(minHeight: 44)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("reminder custom")
      if open, let now = answer?.other {
        if now.timed { before(now) } else { onDay(now) }
        adding(now)
      }
    }
    .task(id: ask) {
      let asked = ask
      guard let other = await session.reminder(asked.wheel, before: due, set: asked.set),
        !Task.isCancelled
      else { return }
      answer = (asked, other)
      // Fewer of a longer unit: 48 hours at most, of 60 minutes.
      if other.amount != asked.wheel.amount { wheel.amount = other.amount }
    }
  }

  private func before(_ now: OtherReminder) -> some View {
    HStack(spacing: 0) {
      Picker("How long before", selection: $wheel.amount) {
        ForEach(1...max(now.most, 1), id: \.self) { Text(verbatim: "\($0)").tag($0) }
      }
      .accessibilityIdentifier("reminder amount")
      Picker("Unit", selection: $wheel.unit) {
        ForEach(now.units, id: \.self) { Text(Words.reminderUnit($0)).tag($0) }
      }
      .accessibilityIdentifier("reminder unit")
      Text("before").type(Typography.body).foregroundStyle(Tone.mutedForeground)
        .padding(.leading, 8)
    }
    .pickerStyle(.wheel)
    .frame(height: 150)
  }

  private func onDay(_ now: OtherReminder) -> some View {
    HStack(spacing: 0) {
      Picker("Day", selection: $wheel.day) {
        ForEach(now.days, id: \.self) { Text(Words.reminderDay($0)).tag($0) }
      }
      .pickerStyle(.wheel)
      .accessibilityIdentifier("reminder day")
      DatePicker(
        "Time",
        selection: Binding {
          Calendar.current.date(
            bySettingHour: wheel.hour, minute: wheel.minute, second: 0, of: .now) ?? .now
        } set: {
          let at = Calendar.current.dateComponents([.hour, .minute], from: $0)
          (wheel.hour, wheel.minute) = (at.hour ?? 9, at.minute ?? 0)
        }, displayedComponents: .hourAndMinute
      )
      .datePickerStyle(.wheel)
      .labelsHidden()
    }
    .frame(height: 150)
    .clipped()
  }

  private func adding(_ now: OtherReminder) -> some View {
    HStack(spacing: 12) {
      if let fires = now.fires {
        Text([Words.longDate(fires), fires.time.map(Words.time)].compactMap { $0 }
          .joined(separator: ", "))
          .type(Typography.section)
          .foregroundStyle(deadline ? Tone.destructive : Tone.foreground)
          .accessibilityIdentifier("reminder fires")
      }
      Spacer(minLength: 0)
      Button {
        edit(.reminder(minutes: Double(now.minutes), on: true, ofDeadline: deadline))
        withAnimation(.snappy) { open = false }
      } label: {
        Text("Add").type(Typography.bodyMedium)
          .foregroundStyle(deadline ? Tone.onDestructive : Tone.stateForeground)
          .padding(.horizontal, 28).frame(minHeight: 44)
          .background(
            deadline ? Tone.destructive : Tone.state,
            in: .rect(cornerRadius: Corner.control, style: .continuous))
      }
      .buttonStyle(.plain)
      .disabled(!now.canAdd || answer?.asked != ask)
      .accessibilityIdentifier("reminder add")
    }
  }
}

// MARK: Parts

/// A choice that's on or off, as a chip.
private struct Choice: View {
  let text: String
  let on: Bool
  var wide = false
  let tap: () -> Void

  var body: some View {
    Button(action: tap) {
      Text(text).type(Typography.body).lineLimit(1).minimumScaleFactor(0.7)
        .foregroundStyle(on ? Tone.stateForeground : Tone.foreground)
        .padding(.horizontal, wide ? 2 : 14)
        .frame(maxWidth: wide ? .infinity : nil, minHeight: 40)
        .background(
          on ? Tone.state : Tone.fillQuiet,
          in: .rect(cornerRadius: Corner.control, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// A day at one tap.
private struct QuickTile<Mark: View>: View {
  let label: String
  let on: Bool
  let deadline: Bool
  let tap: () -> Void
  @ViewBuilder let mark: Mark

  var body: some View {
    let ink = deadline ? Tone.onDestructive : Tone.stateForeground
    Button(action: tap) {
      VStack(spacing: 4) {
        // A deadline's hint stands under its day.
        if !deadline { mark.foregroundStyle(on ? ink : Tone.mutedForeground) }
        Text(label).type(Typography.meta).lineLimit(1).minimumScaleFactor(0.7)
          .foregroundStyle(on ? ink : Tone.foreground)
        if deadline { mark.foregroundStyle(on ? ink.opacity(0.8) : Tone.mutedForeground) }
      }
      .padding(.horizontal, 4)
      .frame(maxWidth: .infinity, minHeight: 56)
      .background(
        on ? (deadline ? Tone.destructive : Tone.state) : Tone.fillQuiet,
        in: .rect(cornerRadius: Corner.control, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// What a page holds: its name, or what's set there with a cross that takes it away.
private struct PageTile: View {
  let id: String
  let icon: Icon
  let label: LocalizedStringKey
  let value: String?
  var red = false
  let clear: () -> Void
  let open: () -> Void
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    HStack(spacing: 0) {
      Button(action: open) {
        HStack(spacing: 10) {
          Glyph(icon, 18)
            .foregroundStyle(value != nil && red ? Tone.destructive : Tone.mutedForeground)
          Group {
            if let value { Text(value) } else { Text(label) }
          }
          .type(Typography.body).lineLimit(2).multilineTextAlignment(.leading)
          .foregroundStyle(value != nil && red ? Tone.destructive : Tone.foreground)
          Spacer(minLength: 0)
        }
        .padding(.leading, 14)
        .frame(maxHeight: .infinity)
        .contentShape(.rect)
      }
      .accessibilityLabel(label)
      .accessibilityValue(value ?? "")
      .accessibilityIdentifier("tile \(id)")
      if value != nil {
        Button(action: clear) {
          Glyph(.close, 14).foregroundStyle(Tone.mutedForeground)
            .frame(width: 40).frame(maxHeight: .infinity).contentShape(.rect)
        }
        .accessibilityLabel("Remove")
        .accessibilityIdentifier("clear \(id)")
      }
    }
    .buttonStyle(.plain)
    .frame(maxWidth: .infinity, minHeight: 48)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .opacity(enabled ? 1 : 0.4)
  }
}

/// Tiles two by two, each pair as tall as its taller one; one under the other in large text.
private struct TilePairs<Above: View, Below: View>: View {
  @ViewBuilder let above: Above
  @ViewBuilder let below: Below
  @Environment(\.dynamicTypeSize) private var size

  var body: some View {
    let pair = size.isAccessibilitySize
      ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    VStack(spacing: 8) {
      pair { above }.fixedSize(horizontal: false, vertical: true)
      pair { below }.fixedSize(horizontal: false, vertical: true)
    }
  }
}
