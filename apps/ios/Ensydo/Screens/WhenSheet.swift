import EnsydoKit
import SwiftUI

/// Pages of the When sheet, each under the one it opens from.
enum WhenPage: String, Identifiable, Hashable {
  case main, time, otherTime, duration, repeats, customRepeat, reminders, otherReminder
  case deadline, deadlineTime, deadlineOtherTime, deadlineReminders, deadlineOtherReminder
  case askEvery
  var id: Self { self }
}

/// The dates of a task, or of those selected: a date typed in words, the quick days, a month, then
/// the time, length, deadline, repeat and reminders on pages of their own. Every tap
/// is saved at once and the sheet shows what the core says back; a pick with nothing left to pick
/// goes one page back (Android's WhenPages.kt).
struct WhenSheet: View {
  let dates: Dates
  let first: WhenPage
  /// Where the taps go.
  let edit: (WhenEdit) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var path: [WhenPage] = []

  init(_ dates: Dates, first: WhenPage = .main, edit: @escaping (WhenEdit) -> Void) {
    self.dates = dates
    self.first = first
    self.edit = edit
  }

  var body: some View {
    PickPages(first: first, path: $path, title: title) { content($0) }
  }

  private var deadline: DateFact? { dates.chip?.deadline }

  /// One page back from this one, or the sheet's end; nothing when it's on its way out already.
  private func done(_ page: WhenPage) {
    if path.isEmpty { dismiss() } else if path.last == page { path.removeLast() }
  }

  private func show(_ page: WhenPage) {
    if !path.contains(page), page != first { path.append(page) }
  }

  private func title(_ page: WhenPage) -> LocalizedStringKey {
    switch page {
    case .main: "When"
    case .time, .otherTime: "Start time"
    case .duration: "Duration"
    case .deadline: "Deadline"
    case .deadlineTime, .deadlineOtherTime: "Deadline time"
    case .repeats: "Repeat"
    case .customRepeat: "Custom"
    case .reminders, .deadlineReminders: "Reminders"
    case .otherReminder, .deadlineOtherReminder: "Reminder"
    case .askEvery: "How often"
    }
  }

  @ViewBuilder private func content(_ page: WhenPage) -> some View {
    switch page {
    case .main: MainPage(dates: dates, edit: edit, close: { dismiss() }, show: show)
    case .time:
      TimePage(time: dates.picker.start?.time, deadline: false, edit: edit, done: { done(page) }) {
        show(.otherTime)
      }
    case .otherTime: TimeWheels(time: dates.picker.start?.time, deadline: false, edit: edit)
    case .duration: LengthPage(length: dates.picker.length, edit: edit) { done(page) }
    case .repeats:
      RepeatsPage(dates: dates, edit: { edit(.repeat($0)) }, done: { done(page) }) {
        show(.customRepeat)
      }
    case .customRepeat: RepeatPage(dates: dates) { edit(.repeat($0)) }
    case .deadline: DeadlinePage(dates: dates, edit: edit, done: { done(page) }, show: show)
    case .deadlineTime:
      TimePage(time: deadline?.time, deadline: true, edit: edit, done: { done(page) }) {
        show(.deadlineOtherTime)
      }
    case .deadlineOtherTime: TimeWheels(time: deadline?.time, deadline: true, edit: edit)
    case .reminders:
      if let choices = dates.reminderChoices {
        ReminderPage(dates, choices: choices, deadline: false, edit: edit, show: show)
      }
    case .deadlineReminders:
      if let choices = dates.deadlineReminderChoices {
        ReminderPage(dates, choices: choices, deadline: true, edit: edit, show: show)
      }
    case .otherReminder:
      if let due = dates.reminderChoices?.due {
        OtherPart(due: due, set: dates.reminders, deadline: false, edit: edit) { done(page) }
      }
    case .deadlineOtherReminder:
      if let due = dates.deadlineReminderChoices?.due {
        OtherPart(due: due, set: dates.deadlineReminders, deadline: true, edit: edit) { done(page) }
      }
    // @feature:reminders.ask-until-done
    case .askEvery:
      PickGroup {
        ForEach(dates.askChoices, id: \.every) { choice in
          PickRow(
            verbatim: Words.minutes(choice.every), checked: choice.every == dates.askEvery,
            id: "ask every \(choice.every)"
          ) {
            if choice.every != dates.askEvery { edit(.askEvery(choice.every)) }
            done(page)
          }
        }
      }
    }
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
  private var none: String { String(localized: "None") }

  var body: some View {
    TextField(
      "fri 3pm, every mon, someday…", text: $typed, prompt: .quiet("fri 3pm, every mon, someday…")
    )
    .type(Typography.input)
    .submitLabel(.done)
    .autocorrectionDisabled()
    .onSubmit(apply)
    .padding(.horizontal, 14)
    .frame(minHeight: 44)
    .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .accessibilityLabel("Type a date")
    .accessibilityIdentifier("when-type")
    .task(id: typed) { [typed] in
      let reading = await session.reading(typed)
      if !Task.isCancelled { read = (typed, reading) }
    }
    if typed.trimmingCharacters(in: .whitespaces).isEmpty { quick } else { reading }
    // Without a start none is marked: today is only what a time would go with.
    MonthGrid(
      selected: dates.many || dates.chip?.start != nil ? start?.date : nil,
      marked: dates.chip?.deadline?.date, week: dates.picker.week
    ) { edit(.start($0)) }
    PickGroup {
      PickRow(
        "Start time", .clock, value: dates.chip?.start?.time.map(Words.time) ?? none, opens: true,
        id: "tile time"
      ) { show(.time) }
      .disabled(start == nil)
      // @feature:tasks.duration
      PickRow(
        "Duration", .timer, value: dates.picker.length.picked.map(Words.length) ?? none,
        opens: true, id: "tile duration"
      ) { show(.duration) }
      .disabled(dates.picker.length.from == nil)
      PickRow(
        "Deadline", .deadline, value: dates.chip.flatMap(Words.deadline) ?? none, opens: true,
        id: "tile deadline"
      ) { show(.deadline) }
      PickRow(
        "Repeat", .repeats, value: dates.picker.repeat.map(Words.repeats) ?? none, opens: true,
        id: "tile repeat"
      ) { show(.repeats) }
      .disabled(start == nil)
      PickRow(
        "Reminders", .bell, value: Words.remindersSet(dates.reminders), opens: true,
        id: "tile reminder"
      ) { show(.reminders) }
      .disabled(start == nil || dates.reminderChoices == nil)
    }
    PickGroup {
      PickRow(
        "No date", .noDate, checked: !dates.many && dates.chip?.start == nil && !someday,
        id: "no date"
      ) { edit(.noStart) }
    }
  }

  private var someday: Bool { dates.chip?.someday == true }

  private func apply() {
    guard let read, read.text == typed, read.reading != nil else { return }
    edit(.typed(typed))
    close()
  }

  private var quick: some View {
    QuickRow {
      ForEach(dates.picker.quick) { day in
        QuickTile(label: Words.quickTile(day.kind), on: day.on, deadline: false) {
          edit(.quick(day.date, evening: day.kind == "evening"))
        } mark: {
          Glyph(Words.icon(day.kind), 20)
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
          .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.control, style: .continuous))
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
}

// MARK: The other pages

private struct DeadlinePage: View {
  let dates: Dates
  let edit: (WhenEdit) -> Void
  let done: () -> Void
  let show: (WhenPage) -> Void

  private func pick(_ date: String?) {
    edit(.deadline(date))
    done()
  }

  var body: some View {
    let deadline = dates.chip?.deadline
    QuickRow {
      ForEach(dates.picker.deadlineQuick) { day in
        QuickTile(label: Words.quickTile(day.kind), on: day.on, deadline: true) {
          pick(day.date)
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
    ) { pick($0) }
    PickGroup {
      PickRow(
        "Time", .clock, value: deadline?.time.map(Words.time) ?? String(localized: "None"),
        opens: true, id: "tile deadline time"
      ) { show(.deadlineTime) }
      PickRow(
        "Reminders", .bell, value: Words.remindersSet(dates.deadlineReminders), opens: true,
        id: "tile deadline reminder"
      ) { show(.deadlineReminders) }
      .disabled(dates.deadlineReminderChoices == nil)
    }
    .disabled(deadline == nil)
    PickGroup {
      PickRow(
        "No deadline", .noDate, checked: deadline == nil && !dates.many, id: "remove-deadline"
      ) { pick(nil) }
    }
  }
}

/// The time set last on this device, where the wheels start.
private enum LastTime {
  static func key(_ deadline: Bool) -> String { deadline ? "lastTime:deadline" : "lastTime:start" }
  static func get(_ deadline: Bool) -> String {
    UserDefaults.standard.string(forKey: key(deadline)) ?? "09:00"
  }
  static func set(_ time: String, _ deadline: Bool) {
    UserDefaults.standard.set(time, forKey: key(deadline))
  }
}

/// The suggested times, then any other on the wheels.
private struct TimePage: View {
  let time: String?
  let deadline: Bool
  let edit: (WhenEdit) -> Void
  let done: () -> Void
  let other: () -> Void

  private static let suggested = ["09:00", "12:00", "15:00", "18:00", "20:00"]

  private func set(_ time: String?) {
    if let time { LastTime.set(time, deadline) }
    edit(.time(time, ofDeadline: deadline))
  }

  var body: some View {
    // One set that isn't suggested is Custom's.
    let own = time.flatMap { Self.suggested.contains($0) ? nil : $0 }
    PickGroup {
      ForEach(Self.suggested, id: \.self) { at in
        PickRow(verbatim: Words.time(at), checked: at == time, id: "time \(at)") {
          set(at)
          done()
        }
      }
      PickRow(
        "Custom", value: own.map(Words.time), checked: own != nil, opens: true, id: "time custom"
      ) {
        // The wheels stand on a time, so there is one from here on.
        if time == nil { set(LastTime.get(deadline)) }
        other()
      }
    }
    PickGroup {
      PickRow(deadline ? "No time" : "No start time", checked: time == nil, id: "all day") {
        if time != nil { set(nil) }
        done()
      }
    }
  }
}

private struct TimeWheels: View {
  let time: String?
  let deadline: Bool
  let edit: (WhenEdit) -> Void

  var body: some View {
    DatePicker(
      "Time",
      selection: Binding {
        Words.clock(time ?? LastTime.get(deadline)) ?? .now
      } set: {
        let at = Words.clock($0)
        LastTime.set(at, deadline)
        edit(.time(at, ofDeadline: deadline))
      }, displayedComponents: .hourAndMinute
    )
    .datePickerStyle(.wheel)
    .labelsHidden()
    .frame(maxWidth: .infinity)
  }
}

/// How long it takes: the usual lengths, one typed in words, or none. The one set says what it
/// comes to.
private struct LengthPage: View {
  let length: TaskCard.Length
  let edit: (WhenEdit) -> Void
  let done: () -> Void
  @State private var typing = false
  @State private var text = ""
  @FocusState private var focused: Bool

  private var span: String? {
    guard let from = length.from else { return nil }
    if let time = from.time {
      return length.ends.map { Words.time(time) + " – " + Words.time($0) }
    }
    return length.lastDay.map { Words.longDate(from) + " – " + Words.longDate($0) }
  }

  /// Once only: the field's end and the page's can both come. True when a length was sent.
  @discardableResult private func send() -> Bool {
    guard typing else { return false }
    let words = text.trimmingCharacters(in: .whitespaces)
    (typing, text) = (false, "")
    if !words.isEmpty { edit(.lengthTyped(words)) }
    return !words.isEmpty
  }

  private func pick(_ minutes: Int?) {
    // A length tapped takes the place of one half typed.
    (typing, text) = (false, "")
    edit(.length(minutes))
    done()
  }

  var body: some View {
    PickGroup {
      ForEach(length.choices, id: \.minutes) { choice in
        PickRow(
          verbatim: Words.length(choice.word), note: choice.on ? span : nil, checked: choice.on,
          id: "duration \(choice.minutes)"
        ) { pick(choice.minutes) }
      }
      if typing {
        TextField("Custom", text: $text, prompt: .quiet("Custom"))
          .type(Typography.row)
          .autocorrectionDisabled()
          .submitLabel(.done)
          .focused($focused)
          .onAppear { focused = true }
          .onSubmit { if send() { done() } }
          .onChange(of: focused) { if !focused { send() } }
          .onDisappear { send() }
          .padding(.horizontal, 16)
          .frame(minHeight: 52)
          .pickSurface()
          .accessibilityIdentifier("duration typed")
      } else {
        PickRow(
          "Custom", note: length.other ? span : nil,
          value: length.other ? length.picked.map(Words.length) : nil, checked: length.other,
          id: "duration custom"
        ) { typing = true }
      }
    }
    PickGroup {
      PickRow("No duration", checked: length.picked == nil, id: "duration none") {
        if length.picked == nil { done() } else { pick(nil) }
      }
    }
  }
}

/// The plain repeats, then a rule of one's own.
private struct RepeatsPage: View {
  let dates: Dates
  let edit: (RepeatEdit) -> Void
  let done: () -> Void
  let custom: () -> Void

  private static let plain: [(unit: RepeatFacts.Unit, workdays: Bool, name: LocalizedStringKey)] = [
    (.day, false, "Daily"), (.day, true, "Every weekday"), (.week, false, "Weekly"),
    (.month, false, "Monthly"), (.year, false, "Yearly"),
  ]

  private func on(_ unit: RepeatFacts.Unit, _ workdays: Bool) -> Bool {
    dates.picker.repeat.map { $0.plain && $0.unit == unit && $0.workdays == workdays } ?? false
  }

  var body: some View {
    let r = dates.picker.repeat
    PickGroup {
      ForEach(Self.plain.indices, id: \.self) { at in
        let one = Self.plain[at]
        PickRow(
          one.name,
          checked: on(one.unit, one.workdays),
          id: "repeat \(one.workdays ? "weekday" : one.unit.rawValue)"
        ) {
          edit(.plain(one.unit, workdays: one.workdays))
          done()
        }
      }
      PickRow(
        "Custom", note: r.flatMap { $0.plain ? nil : Words.repeats($0) },
        checked: r.map { !$0.plain } ?? false, opens: true, id: "repeat custom", tap: custom)
    }
    PickGroup {
      PickRow("Doesn’t repeat", checked: r == nil, id: "repeat none") {
        if r != nil { edit(.unit(nil)) }
        done()
      }
    }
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
      .padding(.horizontal, 16).padding(.vertical, 12)
      .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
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
    .padding(.horizontal, 16)
    .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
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

/// The usual reminders and those set, on and off; then one of one's own. It stays open.
private struct ReminderPage: View {
  let set: [TaskCard.Reminder]
  let choices: TaskCard.ReminderChoices
  let deadline: Bool
  let askEvery: Int?
  let askChoices: [TaskCard.AskChoice]
  let edit: (WhenEdit) -> Void
  let show: (WhenPage) -> Void

  init(
    _ dates: Dates, choices: TaskCard.ReminderChoices, deadline: Bool,
    edit: @escaping (WhenEdit) -> Void, show: @escaping (WhenPage) -> Void
  ) {
    set = deadline ? dates.deadlineReminders : dates.reminders
    (askEvery, askChoices) = (dates.askEvery, dates.askChoices)
    (self.choices, self.deadline, self.edit, self.show) = (choices, deadline, edit, show)
  }

  private struct Line: Identifiable {
    let id: Int
    let word: ReminderWord
    let on: Bool
  }
  private var lines: [Line] {
    let usual = zip(choices.chips, zip(choices.words, choices.on)).map {
      Line(id: $0, word: $1.0, on: $1.1)
    }
    let rest = set.filter { !choices.chips.contains(Int($0.minutes)) }
    return usual + rest.map { Line(id: Int($0.minutes), word: $0.word, on: true) }
  }

  /// When a set one fires.
  private func fires(_ minutes: Int) -> String? {
    set.first { Int($0.minutes) == minutes }?.fires.map {
      [Words.longDate($0), $0.time.map(Words.time)].compactMap { $0 }.joined(separator: ", ")
    }
  }

  var body: some View {
    PickGroup {
      ForEach(lines) { line in
        PickRow(
          verbatim: Words.reminder(line.word), note: line.on ? fires(line.id) : nil,
          checked: line.on, id: "reminder \(line.id)"
        ) { edit(.reminder(minutes: Double(line.id), on: !line.on, ofDeadline: deadline)) }
        .disabled(choices.full && !line.on)
      }
      if choices.due != nil {
        PickRow("Add custom…", opens: true, id: "reminder custom") {
          show(deadline ? .deadlineOtherReminder : .otherReminder)
        }
        .disabled(choices.full)
      }
    }
    // Nothing asks without a reminder.
    if !set.isEmpty, let usual = askChoices.first { asking(usual) }
    PickGroup {
      PickRow("No reminders", checked: set.isEmpty, id: "no reminders") {
        if !set.isEmpty { edit(.clearReminders(ofDeadline: deadline)) }
      }
    }
  }
}

extension ReminderPage {
  /// "Ask until it's done", and while it's on how often. Off, it starts with the `usual` one.
  // @feature:reminders.ask-until-done
  fileprivate func asking(_ usual: TaskCard.AskChoice) -> some View {
    let now = askChoices.first { $0.every == askEvery } ?? usual
    return VStack(alignment: .leading, spacing: 8) {
      PickGroup {
        Toggle(isOn: Binding { askEvery != nil } set: { edit(.askEvery($0 ? usual.every : nil)) }) {
          VStack(alignment: .leading, spacing: 2) {
            Text("Ask until it’s done").type(Typography.rowTitle).foregroundStyle(Tone.foreground)
            Text(
              "Comes back until you say done or later, for up to \(Words.minutes(now.endsAfter))."
            )
            .type(Typography.rowMeta).foregroundStyle(Tone.mutedForeground)
          }
        }
        .tint(Tone.primary)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(minHeight: 52)
        .pickSurface()
        .accessibilityIdentifier("ask until done")
        if let askEvery {
          PickRow("How often", value: Words.minutes(askEvery), opens: true, id: "ask how often") {
            show(.askEvery)
          }
        }
      }
      if askEvery != nil {
        Text(
          "An iPhone keeps only a limited number of reminders planned, so open Ensydo every few days."
        )
        .type(Typography.rowMeta).foregroundStyle(Tone.mutedForeground)
        .padding(.horizontal, 16)
      }
    }
  }
}

/// A reminder of one's own on wheels: how long before a time, or which day before an all-day date
/// and when on it. The core says what that comes to.
private struct OtherPart: View {
  let due: DateFact
  let set: [TaskCard.Reminder]
  let deadline: Bool
  let edit: (WhenEdit) -> Void
  let done: () -> Void
  @Environment(Session.self) private var session
  @State private var own = OwnReminder()

  private struct Given: Hashable {
    let due: DateFact
    let set: [Double]
  }

  private var given: Given { .init(due: due, set: set.map(\.minutes)) }

  var body: some View {
    VStack(spacing: 10) {
      if let now = own.answer {
        if now.timed { before(now) } else { onDay(now) }
        adding(now)
      } else {
        // As tall as the wheels, for the moment until the core has said what's on them.
        Color.clear.frame(height: 212)
      }
    }
    .task(id: given) { [given] in
      await own.run(before: given.due, set: given.set) {
        await session.reminder($0.wheel, before: $0.due, set: $0.set)
      }
    }
  }

  private func before(_ now: OtherReminder) -> some View {
    HStack(spacing: 0) {
      Picker("How long before", selection: $own.wheel.amount) {
        ForEach(1...max(now.most, 1), id: \.self) { Text(verbatim: "\($0)").tag($0) }
      }
      .accessibilityIdentifier("reminder amount")
      Picker("Unit", selection: $own.wheel.unit) {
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
      Picker("Day", selection: $own.wheel.day) {
        ForEach(now.days, id: \.self) { Text(Words.reminderDay($0)).tag($0) }
      }
      .pickerStyle(.wheel)
      .accessibilityIdentifier("reminder day")
      DatePicker(
        "Time",
        selection: Binding {
          Calendar.current.date(
            bySettingHour: own.wheel.hour, minute: own.wheel.minute, second: 0, of: .now) ?? .now
        } set: {
          let at = Calendar.current.dateComponents([.hour, .minute], from: $0)
          (own.wheel.hour, own.wheel.minute) = (at.hour ?? 9, at.minute ?? 0)
        }, displayedComponents: .hourAndMinute
      )
      .datePickerStyle(.wheel)
      .labelsHidden()
    }
    .frame(height: 150)
    .clipped()
  }

  private func adding(_ now: OtherReminder) -> some View {
    PickGroup {
      PickRow(
        "Add", .add,
        note: now.fires.map {
          [Words.longDate($0), $0.time.map(Words.time)].compactMap { $0 }.joined(separator: ", ")
        }, id: "reminder add"
      ) {
        edit(.reminder(minutes: Double(now.minutes), on: true, ofDeadline: deadline))
        done()
      }
      .disabled(!own.canAdd(before: given.due, set: given.set))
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
          on ? Tone.state : Tone.cardsCard,
          in: .rect(cornerRadius: Corner.control, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// The quick days, joined.
private struct QuickRow<Tiles: View>: View {
  @ViewBuilder let tiles: Tiles

  var body: some View {
    HStack(spacing: 2) { tiles }
      .fixedSize(horizontal: false, vertical: true)
      .clipShape(.rect(cornerRadius: Corner.card, style: .continuous))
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
    let red = on && deadline
    Button(action: tap) {
      VStack(spacing: 2) {
        // A deadline's hint stands under its day.
        if !deadline { mark.foregroundStyle(on ? Tone.primaryText : Tone.mutedForeground) }
        Text(label).type(Typography.meta).lineLimit(1).minimumScaleFactor(0.7)
          .foregroundStyle(red ? Tone.onDestructive : Tone.foreground)
        if deadline {
          mark.foregroundStyle(red ? Tone.onDestructive.opacity(0.8) : Tone.mutedForeground)
        }
      }
      .padding(.horizontal, 4)
      .frame(maxWidth: .infinity, minHeight: 56, maxHeight: .infinity)
      .contentShape(.rect)
    }
    .buttonStyle(PickPress(fill: red ? Tone.destructive : on ? Tone.accent : Tone.cardsCard))
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
