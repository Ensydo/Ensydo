import EnsydoKit
import SwiftUI

/// Pages of the When sheet, each under the one it opens from.
enum WhenPage: String, Identifiable, Hashable {
  case main, time, otherTime, duration, repeats, customRepeat, reminders, otherReminder
  case deadline, deadlineTime, deadlineOtherTime, deadlineReminders, deadlineOtherReminder
  var id: Self { self }
}

/// The dates of a task, or of those selected: a date typed in words, the quick days, a month, then
/// the time, length, deadline, repeat and reminders on pages of their own. It opens small. Every tap
/// is saved at once and the sheet shows what the core says back; a quick day or a typed date closes
/// it, and a pick with nothing left to pick goes one page back (Android's WhenPages.kt).
struct WhenSheet: View {
  let dates: Dates
  let first: WhenPage
  /// Where the taps go.
  let edit: (WhenEdit) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var path: [WhenPage] = []
  @State private var sheet: SmallSheet
  @State private var typed: TypedDate

  /// `grown`: the whole of it at once, for who asked for more in a small one; `typed`: with the
  /// words that one had.
  init(
    _ dates: Dates, first: WhenPage = .main, grown: Bool = false, typed: TypedDate? = nil,
    edit: @escaping (WhenEdit) -> Void
  ) {
    self.dates = dates
    self.first = first
    self.edit = edit
    _sheet = State(initialValue: SmallSheet(grown: grown))
    _typed = State(initialValue: typed ?? TypedDate())
  }

  var body: some View {
    PickPages(
      first: first, path: $path, small: first == .main ? sheet : nil,
      done: { if typed.isEmpty { dismiss() } else { typed.asked = true } }, title: title
    ) {
      content($0)
    }
    // It goes on with the task: a date typed by then is meant. Pulled down it isn't. The sheet
    // changes with the date just as iOS would close it, and stayed open: so it closes itself.
    .background(
      TapBeside {
        typed.leave(edit)
        dismiss()
      })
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
    }
  }

  @ViewBuilder private func content(_ page: WhenPage) -> some View {
    switch page {
    case .main: MainPage(
        dates: dates, sheet: sheet, typed: typed, edit: edit, close: { dismiss() }
      ) { page in
        // What's picked there goes with the date that's been typed.
        typed.take(edit)
        show(page)
      }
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
        ReminderPage(set: dates.reminders, choices: choices, deadline: false, edit: edit) {
          show(.otherReminder)
        }
      }
    case .deadlineReminders:
      if let choices = dates.deadlineReminderChoices {
        ReminderPage(set: dates.deadlineReminders, choices: choices, deadline: true, edit: edit) {
          show(.deadlineOtherReminder)
        }
      }
    case .otherReminder:
      if let due = dates.reminderChoices?.due {
        OtherPart(due: due, set: dates.reminders, deadline: false, edit: edit) { done(page) }
      }
    case .deadlineOtherReminder:
      if let due = dates.deadlineReminderChoices?.due {
        OtherPart(due: due, set: dates.deadlineReminders, deadline: true, edit: edit) { done(page) }
      }
    }
  }
}

// MARK: The first page

/// It opens small: the typing field, the quick days and a row for the rest. Pulled up, the month and
/// the other dates come in the row's place.
private struct MainPage: View {
  let dates: Dates
  let sheet: SmallSheet
  let typed: TypedDate
  let edit: (WhenEdit) -> Void
  let close: () -> Void
  let show: (WhenPage) -> Void
  @Environment(\.dynamicTypeSize) private var size
  @Environment(\.verticalSizeClass) private var room

  var body: some View {
    // Where the small part alone about fills the screen there's no way up to follow.
    let still = size.isAccessibilitySize || room == .compact
    let pulled = still ? (sheet.grown ? 1 : 0) : sheet.pulled
    WhenTop(
      dates: dates, typed: typed, typing: Binding { sheet.typing } set: { sheet.typing = $0 },
      edit: edit, close: close)
    ZStack(alignment: .top) {
      WhenRest(dates: dates, edit: edit, close: close) {
        sheet.typing = false
        withAnimation(.snappy) { sheet.grown = true }
      }
        .endsSmall(sheet)
        .seen(1 - pulled)
      VStack(alignment: .leading, spacing: 10) {
        WholeWhen(dates: dates) {
          // A day picked after one was typed is the one meant.
          typed.text = ""
          edit($0)
        } show: {
          show($0)
        }
      }
      .seen(pulled)
    }
    .animation(.snappy(duration: 0.2), value: pulled)
  }
}

extension View {
  /// One of two that stand in the same place.
  fileprivate func seen(_ much: Double) -> some View {
    opacity(much).allowsHitTesting(much > 0.5).accessibilityHidden(much <= 0.5)
  }
}

/// A small When over the keyboard, in a new task: the keyboard and the text above it stay.
struct WhenPart: View {
  let dates: Dates
  let typed: TypedDate
  @Binding var typing: Bool
  let edit: (WhenEdit) -> Void
  let close: () -> Void
  /// The whole sheet.
  let more: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 12) {
        Text("When").type(Typography.section).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("when part")
        Spacer(minLength: 0)
        Button(action: close) {
          Glyph(.close, 20).foregroundStyle(Tone.mutedForeground)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Close")
        .accessibilityIdentifier("close when")
      }
      .padding(.leading, 8)
      WhenTop(dates: dates, typed: typed, typing: $typing, edit: edit, close: close)
      WhenRest(dates: dates, edit: edit, close: close, more: more)
    }
    .padding(.horizontal, 12)
    .padding(.top, 4)
    .padding(.bottom, 12)
    .background(Tone.ground, in: .rect(cornerRadius: Corner.popover, style: .continuous))
    .padding(.horizontal, 8)
    .padding(.bottom, 8)
    .accessibilityElement(children: .contain)
    .accessibilityAction(.escape, close)
  }
}

/// What's typed as a date, and what it reads as.
@MainActor
@Observable
final class TypedDate {
  var text = "" {
    didSet { if text != oldValue { asked = false } }
  }
  /// The reading with the text it was read from: it counts only while that's what's typed.
  var read: (text: String, reading: WhenReading?)?
  /// Done was tapped with words in the field: they're set once they're read, or they stay and it says
  /// that there's no date in them.
  var asked = false

  init(_ text: String = "") { self.text = text }

  var isEmpty: Bool { text.trimmingCharacters(in: .whitespaces).isEmpty }
  var reading: WhenReading? { read?.text == text ? read?.reading : nil }

  /// Sets what it reads as and empties it, without closing anything; nothing while it isn't a date.
  func take(_ edit: (WhenEdit) -> Void) {
    guard !isEmpty, reading != nil else { return }
    edit(.typed(text))
    text = ""
  }

  /// The same as the picker closes for good: what isn't read yet goes to the core as it is, which
  /// reads it again and sets nothing where it's no date.
  func leave(_ edit: (WhenEdit) -> Void) {
    guard !isEmpty, read?.text != text else { return take(edit) }
    edit(.typed(text))
    text = ""
  }
}

/// A date typed in words, and the quick days: either sets it and closes.
private struct WhenTop: View {
  let dates: Dates
  @Bindable var typed: TypedDate
  /// The keyboard is on its field; set to false, it goes.
  @Binding var typing: Bool
  let edit: (WhenEdit) -> Void
  let close: () -> Void
  @Environment(Session.self) private var session
  @FocusState private var focused: Bool

  var body: some View {
    TextField(
      "fri 3pm, every mon, someday…", text: $typed.text, prompt: .quiet("fri 3pm, every mon, someday…")
    )
    .type(Typography.input)
    .focused($focused)
    .submitLabel(.done)
    .autocorrectionDisabled()
    .onSubmit(apply)
    .onChange(of: focused) { typing = focused }
    .onChange(of: typing) { if !typing { focused = false } }
    .padding(.horizontal, 16)
    .frame(minHeight: 44)
    .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .accessibilityLabel("Type a date")
    .accessibilityIdentifier("when-type")
    .task(id: typed.text) {
      let text = typed.text
      let reading = await session.reading(text)
      if Task.isCancelled { return }
      typed.read = (text, reading)
      settle()
    }
    .onChange(of: typed.asked) { settle() }
    if typed.isEmpty { quick } else { reading }
  }

  private func set(_ to: WhenEdit, _ name: String) {
    edit(to)
    AccessibilityNotification.Announcement(String(localized: "Set to \(name)")).post()
    close()
  }

  private func apply() {
    guard !typed.isEmpty, let reading = typed.reading else { return }
    let text = typed.text
    // Once: it may still be there for a moment.
    typed.text = ""
    set(.typed(text), Words.reading(reading))
  }

  /// Answers Done, once what's typed has been read.
  private func settle() {
    guard typed.asked, typed.read?.text == typed.text else { return }
    typed.asked = false
    if typed.reading == nil {
      focused = true
      AccessibilityNotification.Announcement(String(localized: "No date in that")).post()
    } else {
      apply()
    }
  }

  private var quick: some View {
    QuickRow {
      ForEach(dates.picker.quick) { day in
        QuickTile(label: Words.quickTile(day.kind), on: day.on && dates.chip?.start != nil, deadline: false) {
          set(.quick(day.date, evening: day.kind == "evening"), Words.quickTile(day.kind))
        } mark: {
          Glyph(Words.icon(day.kind), 20)
        }
        .accessibilityIdentifier("pick \(day.kind)")
      }
    }
  }

  /// In the quick days' place, at their height.
  @ViewBuilder private var reading: some View {
    if let read = typed.read, read.text == typed.text {
      if let reading = read.reading {
        PickGroup {
          PickRow(
            verbatim: Words.reading(reading), reading.someday ? .someday : .calendar, lit: true,
            id: "when-typed", tap: apply)
        }
      } else {
        Text("No date in that").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.horizontal, 16).frame(minHeight: 56)
      }
    } else {
      Color.clear.frame(height: 56)
    }
  }
}

/// Under the small part's quick days: what else is set and the way to it, and no date at all.
private struct WhenRest: View {
  let dates: Dates
  let edit: (WhenEdit) -> Void
  let close: () -> Void
  let more: () -> Void

  var body: some View {
    VStack(spacing: 10) {
      PickGroup {
        PickRow("Date, time, repeat…", .calendar, note: summary, up: true, id: "when more", tap: more)
      }
      if dates.chip?.start != nil || dates.chip?.someday == true {
        PickGroup {
          PickRow("No date", .noDate, id: "no date") {
            edit(.noStart)
            AccessibilityNotification.Announcement(String(localized: "No date")).post()
            close()
          }
        }
      }
    }
  }

  /// What the whole sheet has set, in a line.
  private var summary: String? {
    func named(_ name: String, _ value: String) -> String { "\(name): \(value)" }
    let all = [
      dates.chip.flatMap(Words.start), dates.picker.repeat.map(Words.repeats),
      dates.reminders.isEmpty
        ? nil : named(String(localized: "Reminders"), Words.remindersSet(dates.reminders)),
      dates.chip.flatMap(Words.deadline).map { named(String(localized: "Deadline"), $0) },
    ].compactMap { $0 }
    return all.isEmpty ? nil : all.joined(separator: " · ")
  }
}

/// The rest of the whole sheet. A day of the month leaves it open: a time may follow.
private struct WholeWhen: View {
  let dates: Dates
  let edit: (WhenEdit) -> Void
  let show: (WhenPage) -> Void

  private var start: TaskCard.Picker.Due? { dates.picker.start }
  private var none: String { String(localized: "None") }
  private var someday: Bool { dates.chip?.someday == true }

  var body: some View {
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
  let edit: (WhenEdit) -> Void
  let other: () -> Void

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
        PickRow("Add custom…", opens: true, id: "reminder custom", tap: other)
          .disabled(choices.full)
      }
    }
    PickGroup {
      PickRow("No reminders", checked: set.isEmpty, id: "no reminders") {
        if !set.isEmpty { edit(.clearReminders(ofDeadline: deadline)) }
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

/// The quick days, joined. Their words are all one size: the largest up to the chosen one at which
/// the longest fits its tile.
private struct QuickRow<Tiles: View>: View {
  @ViewBuilder let tiles: Tiles

  var body: some View {
    ViewThatFits(in: .horizontal) {
      row
      row.dynamicTypeSize(...DynamicTypeSize.accessibility3)
      row.dynamicTypeSize(...DynamicTypeSize.accessibility1)
      row.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      row.dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
    .clipShape(.rect(cornerRadius: Corner.card, style: .continuous))
  }

  private var row: some View {
    EvenRow { tiles }.fixedSize(horizontal: false, vertical: true)
  }
}

/// Side by side, all as wide as each other and as tall as the tallest. Left to itself it's as wide
/// as the widest needs, so ViewThatFits knows whether that one fits.
private nonisolated struct EvenRow: Layout {
  private let gap: CGFloat = 2

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard !subviews.isEmpty else { return .zero }
    let gaps = gap * CGFloat(subviews.count - 1)
    let widest = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
    let width = proposal.width ?? widest * CGFloat(subviews.count) + gaps
    let each = max((width - gaps) / CGFloat(subviews.count), 0)
    let tallest = subviews.map { $0.sizeThatFits(.init(width: each, height: nil)).height }.max() ?? 0
    return CGSize(width: width, height: tallest)
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    guard !subviews.isEmpty else { return }
    let each = max((bounds.width - gap * CGFloat(subviews.count - 1)) / CGFloat(subviews.count), 0)
    for (at, tile) in subviews.enumerated() {
      tile.place(
        at: CGPoint(x: bounds.minX + (each + gap) * CGFloat(at), y: bounds.minY),
        proposal: .init(width: each, height: bounds.height))
    }
  }
}

/// How a quick day looks, chosen or not: only here.
private struct TileLook {
  let fill: Color
  let text: Color
  let mark: Color

  init(on: Bool, deadline: Bool) {
    if on && deadline {
      (fill, text, mark) = (Tone.destructive, Tone.onDestructive, Tone.onDestructive.opacity(0.8))
    } else if on {
      (fill, text, mark) = (Tone.state, Tone.stateForeground, Tone.stateForeground)
    } else {
      (fill, text, mark) = (Tone.cardsCard, Tone.foreground, Tone.mutedForeground)
    }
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
    let look = TileLook(on: on, deadline: deadline)
    Button(action: tap) {
      VStack(spacing: 2) {
        // A deadline's hint stands under its day.
        if !deadline { mark.foregroundStyle(look.mark) }
        Text(label).type(Typography.meta).lineLimit(1).minimumScaleFactor(0.7)
          .foregroundStyle(look.text)
        if deadline { mark.foregroundStyle(look.mark) }
      }
      .padding(.horizontal, 4)
      // Room for the icon in large text; the usual size has it already.
      .padding(.vertical, 6)
      .frame(maxWidth: .infinity, minHeight: 56, maxHeight: .infinity)
      .contentShape(.rect)
    }
    .buttonStyle(PickPress(fill: look.fill))
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
