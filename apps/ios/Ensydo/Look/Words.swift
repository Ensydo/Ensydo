import EnsydoKit
import SwiftUI

/// Dates as the rows say them: the core picks which word (`DayWord`), the phone's language and
/// region how it's written.
enum Words {
  /// Why Start syncing didn’t begin.
  static func notSyncing(_ why: String) -> String {
    if why == "files" {
      return String(localized: "A file is still being attached. Try again in a moment.")
    }
    if why == "new_files" {
      return String(localized: "A new task you haven’t added yet has files. Add it first.")
    }
    return String(localized: "Start syncing didn’t work. Your tasks are all still on this phone.")
  }

  /// "Every day, 9:00".
  static func nudge(_ nudge: Settings.Nudge) -> String {
    let days =
      switch nudge.days {
      case "daily": String(localized: "Every day")
      case "weekdays": String(localized: "Weekdays")
      default: String(localized: "Off")
      }
    return [days, nudge.time.map(time)].compactMap { $0 }.joined(separator: ", ")
  }

  static func day(_ fact: DateFact) -> String {
    switch fact.word {
    case .today: String(localized: "Today")
    case .tomorrow: String(localized: "Tomorrow")
    case .yesterday: String(localized: "Yesterday")
    case .weekday: date(fact.date).formatted(.dateTime.weekday(.wide))
    case .date: date(fact.date).formatted(.dateTime.day().month(.abbreviated))
    case .dateWithYear: date(fact.date).formatted(.dateTime.day().month(.abbreviated).year())
    }
  }

  /// `14:00` as the phone tells times.
  static func time(_ time: String) -> String {
    guard let at = clock(time) else { return time }
    return at.formatted(
      Date.FormatStyle(date: .omitted, time: .shortened, locale: Formats.shared.locale))
  }

  /// "9 AM", "09".
  static func hour(_ hour: Int) -> String {
    guard let at = clock(String(format: "%02d:00", hour)) else { return "\(hour)" }
    return at.formatted(Date.FormatStyle(locale: Formats.shared.locale).hour())
  }

  /// "3 days ago"; under a minute, "just now".
  static func ago(_ ago: Devices.Ago?) -> String {
    let unit: Calendar.Component =
      switch ago?.unit {
      case "day": .day
      case "hour": .hour
      default: .minute
      }
    guard let count = ago?.count, let at = Calendar.current.date(byAdding: unit, value: -count, to: .now)
    else { return String(localized: "just now") }
    return at.formatted(
      Date.RelativeFormatStyle(
        presentation: .numeric, unitsStyle: .wide, locale: Formats.shared.locale))
  }

  /// A signed-in device by its kind: "Firefox on Linux".
  static func device(_ name: Devices.Name) -> String {
    switch (name.kind, name.browser, name.os) {
    case ("app", _, _): String(localized: "Android app")
    case ("cli", _, _): String(localized: "Command line")
    case ("extension", let browser?, _): String(localized: "\(browser) extension")
    // Every browser on iOS says which it is: this is Ensydo's own app (Http.app).
    case ("browser", nil, "iOS"): String(localized: "iPhone app")
    case ("browser", let browser?, let os?): String(localized: "\(browser) on \(os)")
    case ("browser", let browser?, nil): browser
    case ("browser", nil, let os?): String(localized: "Browser on \(os)")
    case ("browser", nil, nil): String(localized: "Browser")
    default: String(localized: "Unknown device")
    }
  }

  /// A day gone by: "Yesterday", "Dec 24".
  static func past(_ iso: String, today: String) -> String {
    if days(from: iso, to: today) == 1 { return String(localized: "Yesterday") }
    let day = date(iso).formatted(.dateTime.day().month(.abbreviated))
    return iso.prefix(4) == today.prefix(4)
      ? day : date(iso).formatted(.dateTime.day().month(.abbreviated).year())
  }

  /// `1 h 15 min`, of hours at most.
  static func minutes(_ count: Int) -> String {
    Duration.seconds(count * 60).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
  }

  /// `2.5h`, where there's little room.
  static func hours(_ minutes: Int) -> String {
    Duration.seconds(minutes * 60).formatted(
      .units(allowed: [.hours], width: .narrow, fractionalPart: .show(length: 1)))
  }

  /// `1 h 15 min`, `3 days`.
  static func length(_ length: TaskCard.Length.Word) -> String {
    let whole = Duration.seconds(
      ((length.days * 24 + length.hours) * 60 + length.minutes) * 60)
    let units: Set<Duration.UnitsFormatStyle.Unit> =
      length.days > 0 ? [.days] : [.hours, .minutes]
    return whole.formatted(.units(allowed: units, width: .abbreviated))
  }

  /// So many minutes, as a length is said.
  static func minutes(_ count: Int) -> String {
    Duration.seconds(count * 60).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))
  }

  /// "Tomorrow, 12:30".
  static func due(_ fact: DateFact) -> String {
    [day(fact), fact.time.map(time)].compactMap { $0 }.joined(separator: ", ")
  }

  /// "3 days left, 9:00" when the core counts it down, else like a date.
  static func deadline(_ fact: DateFact, left: Int?) -> String {
    guard let left, left > 0 else { return due(fact) }
    return [String(localized: "\(left) days left"), fact.time.map(time)].compactMap { $0 }
      .joined(separator: ", ")
  }

  static func when(_ when: RowDate) -> String {
    switch when.said {
    case .nothing: return ""
    case .time: return when.date.time.map(time) ?? ""
    case .date:
      return when.deadline ? deadline(when.date, left: when.left) : due(when.date)
    }
  }

  static func due(_ due: QuickAdd.Due, evening: Bool = false) -> String {
    let days =
      Calendar.current.dateComponents(
        [.day], from: Calendar.current.startOfDay(for: .now), to: date(due.date)
      ).day ?? 0
    let day =
      switch days {
      case 0 where evening: String(localized: "This Evening")
      case 0: String(localized: "Today")
      case 1: String(localized: "Tomorrow")
      default: date(due.date).formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
      }
    return [day, due.time.map(time)].compactMap { $0 }.joined(separator: ", ")
  }

  /// A day's heading: "Tomorrow", "Saturday".
  static func dayName(_ iso: String, days: Int) -> String {
    switch days {
    case 0: String(localized: "Today")
    case 1: String(localized: "Tomorrow")
    default: date(iso).formatted(.dateTime.weekday(.wide))
    }
  }

  /// Said quietly after it: "Dec 26 · in 3 days", tomorrow's "Thu, Dec 24".
  static func dayHint(_ iso: String, days: Int) -> String? {
    if days <= 0 { return nil }
    let day = date(iso)
    let today = Calendar.current.date(byAdding: .day, value: -days, to: day) ?? day
    let sameYear = Calendar.current.isDate(day, equalTo: today, toGranularity: .year)
    var form = Date.FormatStyle.dateTime.day().month(.abbreviated)
    if !sameYear { form = form.year() }
    // Tomorrow's heading already says how far, but not which day of the week.
    if days == 1 { return day.formatted(form.weekday(.abbreviated)) }
    return day.formatted(form) + " · " + String(localized: "in \(days) days")
  }

  /// A card's start, nil without one.
  static func start(_ chip: TaskCard.WhenChip) -> String? {
    guard let start = chip.start else { return chip.someday ? String(localized: "Someday") : nil }
    var out = due(start)
    if let end = chip.ends.map(time) ?? chip.lastDay.map(day) { out += " – " + end }
    return out
  }

  static func deadline(_ chip: TaskCard.WhenChip) -> String? {
    chip.deadline.map { deadline($0, left: chip.left) }
  }

  /// A day of the When sheet's tiles (`QuickDay.kind`).
  static func quickTile(_ kind: String) -> String {
    switch kind {
    case "today": String(localized: "Today")
    case "evening": String(localized: "Evening")
    case "tomorrow": String(localized: "Tomorrow")
    case "friday": weekday(5, full: true)
    default: weekday(1, full: true)
    }
  }

  static func icon(_ kind: String) -> Icon {
    switch kind {
    case "today": .sun
    case "evening": .moon
    case "tomorrow": .sunrise
    default: .nextWeek
    }
  }

  static func priority(_ level: Int) -> String {
    switch level {
    case 3: String(localized: "High")
    case 2: String(localized: "Medium")
    case 1: String(localized: "Low")
    default: String(localized: "None")
    }
  }

  /// A day as the core takes it, `2026-12-22`.
  static func iso(_ day: Date, plus days: Int) -> String {
    iso(Calendar(identifier: .gregorian).date(byAdding: .day, value: days, to: day) ?? day)
  }

  static func days(from: String, to: String) -> Int {
    Calendar(identifier: .gregorian)
      .dateComponents([.day], from: date(from), to: date(to)).day ?? 0
  }

  static func iso(_ day: Date) -> String {
    let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: day)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }

  /// `18:00` as the core takes it, and back.
  static func clock(_ time: Date) -> String {
    let c = Calendar.current.dateComponents([.hour, .minute], from: time)
    return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
  }

  static func clock(_ time: String) -> Date? {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return nil }
    return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: .now)
  }

  /// An ISO time as the core writes it, with or without fractions of a second.
  static func moment(_ iso: String) -> Date? {
    (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
      ?? (try? Date(iso, strategy: .iso8601))
  }

  /// `2026-12-22` in the phone's time zone.
  /// A day's month as a page's name, with its year where that isn't said elsewhere.
  static func month(of iso: String, year: Bool = false) -> String {
    let words = date(iso).formatted(
      (year ? Date.FormatStyle().month(.wide).year() : .dateTime.month(.wide))
        .locale(Formats.shared.locale))
    return words.prefix(1).uppercased() + words.dropFirst()
  }

  static func date(_ iso: String) -> Date {
    let p = iso.split(separator: "-").compactMap { Int($0) }
    guard p.count == 3 else { return .now }
    return Calendar(identifier: .gregorian).date(
      from: DateComponents(year: p[0], month: p[1], day: p[2])) ?? .now
  }

  /// What keeps changes from the server, and what helps.
  static func limit(_ limit: SyncLimit) -> (what: String, helps: String) {
    switch limit {
    case .storage:
      (
        String(
          localized:
            "Your changes can’t sync: your account has reached this server’s storage limit."
        ),
        String(
          localized:
            "They stay on this device. Delete tasks or lists you no longer need to make room, or ask the server’s admin."
        )
      )
    case .sharedStorage:
      (
        String(
          localized:
            "A shared list isn’t syncing: its owner’s account has reached this server’s storage limit."
        ),
        String(
          localized:
            "Your changes stay on this device until there’s room again."
        )
      )
    case .lists:
      (
        String(
          localized:
            "Your new list can’t sync: you’ve reached this server’s limit for lists."
        ),
        String(
          localized:
            "It stays on this device. Delete lists you no longer need to make room, or ask the server’s admin."
        )
      )
    case .writes:
      (
        String(
          localized:
            "Sync is paused for a few minutes: there were a lot of changes at once."
        ),
        String(
          localized:
            "Your changes are kept on this device and sync once the pause is over."
        )
      )
    case .refused:
      (
        String(
          localized:
            "Some of your changes can’t sync: the server doesn’t accept them."
        ),
        String(
          localized:
            "They stay on this device and are tried again every hour. Everything else syncs."
        )
      )
    case .update:
      (
        String(
          localized:
            "Update the app to keep syncing."
        ),
        String(
          localized:
            "Your changes are kept on this device and sync once the app is updated."
        )
      )
    }
  }

  /// The core's codes in words; what isn't one is a sentence already.
  static func problem(_ code: String) -> String {
    switch code {
    case "not_known": String(localized: "Can’t save this right now. Try again in a moment.")
    case "backup_folder":
      String(
        localized:
          "The app can’t save backups to your folder any more: it was deleted, or the app’s access to it was taken away. Choose a folder again in Settings › Backup & export."
      )
    case "shared_unreadable": String(localized: "What you shared couldn’t be read.")
    case "shared_kept":
      String(localized: "Something you shared couldn’t be added. Ensydo tries again later.")
    case "shared_file": String(localized: "A picture you shared couldn’t be saved. Ensydo tries again later.")
    default: code
    }
  }

  /// What went wrong with a file; `opening`: one that's there already.
  static func file(problem code: String, opening: Bool = false) -> String {
    switch code {
    case "quota", "too_large", "too_many_files":
      String(
        localized: "That file is too big, or you’ve reached this server’s limit for attachments.")
    case "no_access": String(localized: "You can’t add files to this list.")
    case "edit_failed": String(localized: "Couldn’t save the edited picture.")
    case "unreachable": String(localized: "Attachments need a connection. Try again when you’re online.")
    default:
      opening
        ? String(localized: "This file couldn’t be loaded.")
        : String(localized: "The file couldn’t be saved. Try again.")
    }
  }

  /// "2.4 MB".
  static func size(_ size: Attachment.Size) -> String {
    switch size.unit {
    case "kb": String(localized: "\(size.n) KB")
    case "mb": String(localized: "\(size.n) MB")
    case "gb": String(localized: "\(size.n) GB")
    default: String(localized: "\(size.n) B")
    }
  }

  /// A task's title by its words, with those that `spans` name marked (the places are the written
  /// title's). `links`: its links open.
  static func title(_ task: TaskRow, marking spans: [SearchResults.Span] = [], links: Bool = false)
    -> AttributedString
  {
    var out = AttributedString()
    for piece in task.titlePieces {
      var part = AttributedString(piece.text)
      if links { part.link = piece.url }
      for span in spans {
        guard let start = piece.start else { continue }
        let length = piece.text.utf16.count
        let from = max(span.start - start, 0)
        let to = min(span.end - start, length)
        guard from < to, let range = Range(NSRange(location: from, length: to - from), in: piece.text),
          let there = Range(range, in: part)
        else { continue }
        part[there].backgroundColor = Tone.highlight
        part[there].foregroundColor = Tone.foreground
      }
      out += part
    }
    return out
  }

  static func undone(_ done: Undoable) -> String? {
    switch done.kind {
    case "archived" where done.routine != nil:
      String(localized: "“\(listName(done))” archived")
    case "trashed" where done.routine != nil:
      String(localized: "“\(listName(done))” deleted")
    case "routineMoved":
      if let list = done.list {
        String(
          localized:
            "“\(listName(done))” moved to \(list.isEmpty ? String(localized: "Untitled") : list)")
      } else {
        String(localized: "“\(listName(done))” is only yours again")
      }
    case "routineInvited":
      String(localized: "Invited \(names(done.names)) to “\(name(done.list ?? ""))”")
    case "routineInviteFailed":
      String(
        localized: "Not everyone could be invited: share it with them again in a moment.")
    case "pictureEdited": String(localized: "Picture edited")
    case "drawingSaved": String(localized: "Drawing saved")
    case "categoryDeleted": String(localized: "Category deleted; its routines stay")
    case "routineUnwatched": String(localized: "You stopped watching “\(listName(done))”")
    case "routineLeft": String(localized: "You left “\(listName(done))”")
    case "crashed": String(localized: "Something went wrong. Nothing was lost.")
    case "doneByYou": String(localized: "Done by you")
    case "slipLogged": String(localized: "Slip logged")
    case "done" where done.movedOn: String(localized: "Done, on to the next date")
    case "done": String(localized: "\(done.count) tasks done")
    case "wontDo" where done.movedOn: String(localized: "Won’t do. Next: \(next(done))")
    case "wontDo": String(localized: "\(done.count) tasks won’t be done")
    case "skipped": String(localized: "Skipped. Next: \(next(done))")
    case "trashed": String(localized: "\(done.count) tasks deleted")
    case "moved" where done.inbox || done.list != nil:
      String(
        localized: "\(done.count) tasks moved to \(done.list ?? String(localized: "Inbox"))")
    // @feature:history.trash
    case "restoredToInbox" where done.count == 1:
      String(localized: "Restored to your Inbox, because its list is deleted")
    case "restoredToInbox":
      String(localized: "\(done.count) tasks restored to your Inbox, because their list is deleted")
    case "kinded" where done.into == "note":
      String(localized: "\(done.count) tasks turned into notes")
    case "kinded": String(localized: "\(done.count) notes turned into tasks")
    case "unnested": String(localized: "\(done.count) tasks no longer subtasks")
    case "dated", "pinned", "prioritized":
      done.isSilent ? nil : String(localized: "\(done.count) tasks changed")
    case "tagRenamed": String(localized: "Tag renamed on \(done.count) tasks")
    case "tagRemoved": String(localized: "Tag removed from \(done.count) tasks")
    case "rescheduled": String(localized: "\(done.count) tasks rescheduled")
    case "listArchived":
      done.archived
        ? String(localized: "“\(listName(done))” archived")
        : String(localized: "“\(listName(done))” is back from the archive")
    case "listDuplicated":
      ([String(localized: "\(done.count) open tasks copied")] + stayed(done.left))
        .joined(separator: "\n")
    case "templateSaved": String(localized: "Saved \(listName(done)) as a template")
    case "templateDeleted": String(localized: "Template \(listName(done)) deleted")
    case "taskPurged": String(localized: "Task deleted for good")
    case "listPurged": String(localized: "List deleted for good")
    case "sectionDeleted": String(localized: "Section deleted")
    case "calendarRemoved": String(localized: "Calendar removed")
    case "taskMade": String(localized: "Task added to the Inbox")
    case "commentDeleted": String(localized: "Comment deleted")
    case "fileRemoved": String(localized: "Attachment removed")
    case "lineDeleted": String(localized: "Checklist item deleted")
    // Dragged in a sorted list, it took its neighbour's.
    case "droppedDay":
      if let day = done.next {
        String(localized: "Moved to \(due(day))")
      } else {
        String(localized: "Date removed")
      }
    case "droppedPriority":
      if done.level == 0 {
        String(localized: "No priority")
      } else {
        String(localized: "Priority: \(priority(done.level))")
      }
    case "listTrashed": String(localized: "“\(listName(done))” moved to the trash")
    // @feature:views.saved-filters
    case "filterDeleted": String(localized: "Filter “\(listName(done))” deleted")
    case "tourEnded": String(localized: "Tour ended")
    case "startHidden": String(localized: "Get started hidden. It’s in your account now.")
    case "startLater": String(localized: "Okay. I’ll ask again after a few more tasks.")
    case "startDone": String(localized: "All set up.")
    case "guideDone": String(localized: "That’s the basics. Get started has the rest.")
    case "guideDoneAway":
      String(localized: "That’s the basics. Get started, in your Inbox, has the rest.")
    case "draftMoved":
      String(
        localized: "Your changes to “\(listName(done))” were kept: it was moved to a list you can’t edit")
    case "draftDeleted":
      String(
        localized: "Your changes to “\(listName(done))” were kept: it was deleted on another device")
    case "usageThanks":
      String(localized: "Thank you. Settings › Privacy & security turns it off.")
    case "usageClosed":
      String(localized: "Nothing is shared. Settings › Privacy & security can change that.")
    case "guideSkipped":
      String(localized: "First steps skipped. Settings › Help starts them again.")
    default: nil
    }
  }

  private static func next(_ done: Undoable) -> String {
    done.next.map(due) ?? String(localized: "soon")
  }

  /// What a list's copy came without, if anything.
  private static func stayed(_ left: [String]) -> [String] {
    let what = left.compactMap {
      switch $0 {
      case "done": String(localized: "done tasks")
      case "comments": String(localized: "comments")
      case "files": String(localized: "files")
      case "assignees": String(localized: "assignees")
      default: nil
      }
    }
    if what.isEmpty { return [] }
    let all = what.formatted(.list(type: .and))
    return [String(localized: "\(all.prefix(1).uppercased() + all.dropFirst()) stay in the original.")]
  }

  private static func listName(_ done: Undoable) -> String {
    if let name = done.name, !name.isEmpty { name } else { String(localized: "Untitled") }
  }

  /// A palette colour, for who doesn't see it.
  static func color(_ name: String) -> String {
    switch name {
    case "red": String(localized: "Red")
    case "orange": String(localized: "Orange")
    case "amber": String(localized: "Amber")
    case "yellow": String(localized: "Yellow")
    case "lime": String(localized: "Lime")
    case "green": String(localized: "Green")
    case "emerald": String(localized: "Emerald")
    case "teal": String(localized: "Teal")
    case "cyan": String(localized: "Cyan")
    case "sky": String(localized: "Sky")
    case "blue": String(localized: "Blue")
    case "indigo": String(localized: "Indigo")
    case "violet": String(localized: "Violet")
    case "purple": String(localized: "Purple")
    case "magenta": String(localized: "Magenta")
    case "pink": String(localized: "Pink")
    case "rose": String(localized: "Rose")
    case "sand": String(localized: "Sand")
    case "sage": String(localized: "Sage")
    case "slate": String(localized: "Slate")
    case "mauve": String(localized: "Mauve")
    case "gray": String(localized: "Gray")
    default: name
    }
  }

  // MARK: Notifications

  static func notice(_ notice: Notice) -> NoticeWords {
    switch notice.subject {
    case .one(let a):
      let line =
        switch a.source {
        case .deadline: String(localized: "Deadline")
        case .snooze: String(localized: "Snoozed")
        case .streak: String(localized: "Last day to keep your streak")
        case .start, .habit: String(localized: "Reminder")
        }
      return NoticeWords(
        title: titled(a.subject?.title),
        body: a.asked.flatMap(asked)
          ?? [line, a.subject.map(place)].compactMap { $0 }.joined(separator: " · "))
    case .routines(let all):
      return NoticeWords(
        title: String(localized: "\(all.count) routines to do"),
        body: all.map { titled($0.subject?.title) }.joined(separator: "\n"))
    case .nudge(let n): return nudge(n)
    case .event(let e):
      return NoticeWords(
        title: titled(e.title),
        body: [event(e), e.location, e.calendar].compactMap { $0 }.filter { !$0.isEmpty }
          .joined(separator: " · "))
    }
  }

  /// From the second time on: "Asked at 8:00 and 8:10. Asks again at 8:20."
  // @feature:reminders.ask-until-done
  private static func asked(_ a: Alarms.Asked) -> String? {
    guard a.times > 1 else { return nil }
    let so =
      a.times == 2
      ? String(localized: "Asked at \(time(a.first)) and \(time(a.now)).")
      : String(localized: "Asked \(a.times) times since \(time(a.first)).")
    return [so, a.next.map { String(localized: "Asks again at \(time($0)).") }]
      .compactMap { $0 }.joined(separator: " ")
  }

  private static func titled(_ title: String?) -> String {
    if let title, !title.isEmpty { title } else { String(localized: "Untitled task") }
  }

  private static func place(_ of: Alarms.Subject) -> String {
    if of.habit { return String(localized: "Routine") }
    if let name = of.listName, !name.isEmpty, !of.inbox { return name }
    return String(localized: "Inbox")
  }

  /// "3 overdue, 1 routine behind", the tasks' titles on one line and a line per routine.
  private static func nudge(_ n: Alarms.Nudge) -> NoticeWords {
    var title: [String] = []
    var lines: [String] = []
    if n.tasks > 0 {
      title.append(String(localized: "\(n.tasks) overdue"))
      var names = n.titles.map(titled)
      let more = n.tasks - names.count
      if more > 0 { names.append(String(localized: "+\(more) more")) }
      lines.append(names.joined(separator: " · "))
    }
    if !n.routines.isEmpty {
      title.append(String(localized: "\(n.routines.count) routines behind"))
      lines += n.routines.map { r in
        let name = titled(r.name)
        return r.why == "due"
          ? String(localized: "\(name): due \(r.days) days ago")
          : String(localized: "\(name): missed \(r.days) times in a row")
      }
    }
    return NoticeWords(title: title.joined(separator: ", "), body: lines.joined(separator: "\n"))
  }

  /// "All day today", "At 14:00", "tomorrow at 00:30".
  private static func event(_ e: Alarms.Event) -> String {
    guard !e.allDay, let start = e.start.time.map(time) else {
      return String(localized: "All day \(within(e.start))")
    }
    return e.start.days == 0
      ? String(localized: "At \(start)") : String(localized: "\(day(e.start)) at \(start)")
  }

  // MARK: Reminders

  /// What a reminder is for: "Deadline tomorrow 18:00", "Routine · 1 of 3 today".
  static func reminder(_ note: RemindersPage.Note) -> String {
    let when = [note.when?.day.map(within), note.when?.time.map(time)].compactMap { $0 }
      .joined(separator: " ")
    let at = note.time.map(time) ?? ""
    switch note.said {
    case "source":
      return switch note.source {
      case "deadline": String(localized: "Deadline")
      case "snooze": String(localized: "Snoozed")
      case "habit": String(localized: "Routine")
      case "streak": String(localized: "Routine · last day of the streak")
      default: String(localized: "Date")
      }
    case "overdue": return String(localized: "Overdue since \(when)")
    case "deadline": return String(localized: "Deadline \(when)")
    case "snoozed": return String(localized: "Snoozed")
    case "snoozedAt": return String(localized: "Snoozed, was at \(at)")
    case "snoozedWas": return String(localized: "Snoozed, was \(when)")
    case "due": return String(localized: "Due \(note.day.map(within) ?? "")")
    case "at": return String(localized: "At \(at)")
    case "atDay": return String(localized: "\(note.day.map(day) ?? "") at \(at)")
    case "routine": return String(localized: "Routine")
    case "routineStreak": return String(localized: "Routine · last day of the streak")
    case "routineGoal":
      let count = (note.count ?? 0).formatted()
      let target = (note.target ?? 0).formatted()
      return String(localized: "Routine · \(count) of \(target) today")
    case "routineOpen": return String(localized: "Routine · still open")
    default: return ""
    }
  }

  /// With the task's list: "At 19:30 · Work".
  static func placed(_ line: String, _ reminder: RemindersPage.Reminder) -> String {
    guard let of = reminder.subject, let list = of.listName else { return line }
    let name = of.inbox || list.isEmpty ? String(localized: "Inbox") : list
    return line.isEmpty ? name : line + " · " + name
  }

  /// `Mon`
  static func weekday(_ iso: String) -> String {
    date(iso).formatted(.dateTime.weekday(.abbreviated))
  }

  /// A day inside a sentence.
  private static func within(_ fact: DateFact) -> String {
    switch fact.word {
    case .today: String(localized: "today")
    case .tomorrow: String(localized: "tomorrow")
    case .yesterday: String(localized: "yesterday")
    default: day(fact)
    }
  }
}
