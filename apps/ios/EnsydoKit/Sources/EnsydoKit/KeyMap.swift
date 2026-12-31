// The keys of a connected keyboard (features keys.*), Android's and the web's: which key does what
// where. What it does is the app's (Look/Keys.swift). A new key is a line here and one in the
// overview (Screens/KeysSheet.swift).
//
// Only keys nothing on screen took come here: a field being typed in types its letters.

/// What a key does.
public enum KeyAct: String, CaseIterable, Sendable {
  case search, palette, settings, undo, close, help
  case newTask, newNote, newInInbox, newRoutine, newSection
  case filter, listLayout, boardLayout
  /// The calendar's: its views, Plan mode, a page earlier or later, what it shows.
  case calendarDay, calendarWeek, calendarMonth, calendarDays, calendarList, plan, earlier, later
  case layers
  /// The open task's.
  case complete, wontDo, today, tomorrow, duplicate, priority0, priority1, priority2, priority3
  case move, subtask, checklist, tag, comment, attach, draw, evening, when, deadline, assignee, pin
  case link, follow, activity, convert, delete
}

/// A key as it was pressed.
public enum KeyChord: Hashable, Sendable {
  /// The character it types: with Shift, a capital.
  case typed(Character)
  case command(Character)
  case escape, delete, left, right

  /// Nil: with modifiers it's none of the app's, or it types nothing to see.
  public init?(characters: String, command: Bool, option: Bool, shift: Bool) {
    guard characters.count == 1, let character = characters.first, !character.isWhitespace,
      !character.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 })
    else { return nil }
    if command {
      guard !option, !shift else { return nil }
      self = .command(Character(character.lowercased()))
      return
    }
    // Some keyboards type these two with Option.
    guard !option || character == "#" || character == "@" else { return nil }
    self = .typed(character)
  }
}

public enum KeyMap {
  /// Where a key does it. The first that applies wins.
  enum Place: CaseIterable {
    /// The calendar is on screen, and no task is open.
    case calendar
    case taskOpen, noTaskOpen, anywhere
  }

  static let bindings: [Place: [KeyChord: KeyAct]] = [
    .anywhere: [
      // @feature:keys.search-palette
      .typed("/"): .search, .command("k"): .palette,
      // @feature:keys.global
      .command(","): .settings, .command("z"): .undo, .escape: .close,
      // @feature:keys.shortcuts-dialog
      .typed("?"): .help,
      // @feature:keys.new-task
      .typed("t"): .newTask, .typed("i"): .newInInbox,
      // @feature:keys.new-note-habit-section
      .typed("n"): .newNote, .typed("h"): .newRoutine,
      // @feature:keys.layout
      .typed("f"): .filter, .typed("l"): .listLayout, .typed("b"): .boardLayout,
    ],
    .noTaskOpen: [.typed("s"): .newSection],
    // @feature:keys.calendar
    .calendar: [
      .typed("d"): .calendarDay, .typed("1"): .calendarDay,
      .typed("w"): .calendarWeek, .typed("2"): .calendarWeek,
      .typed("m"): .calendarMonth, .typed("3"): .calendarMonth,
      .typed("x"): .calendarDays, .typed("4"): .calendarDays,
      .typed("a"): .calendarList, .typed("5"): .calendarList,
      .typed("p"): .plan, .typed("l"): .layers,
      .typed("j"): .later, .right: .later, .typed("k"): .earlier, .left: .earlier,
    ],
    .taskOpen: [
      // @feature:keys.complete-date-priority
      .typed("c"): .complete, .typed("C"): .wontDo, .typed("s"): .today, .typed("S"): .tomorrow,
      .typed("d"): .duplicate, .typed("0"): .priority0, .typed("1"): .priority1,
      .typed("2"): .priority2, .typed("3"): .priority3, .typed("m"): .move,
      // @feature:keys.task-menu-keys
      .typed("a"): .subtask, .typed("x"): .checklist, .typed("#"): .tag, .typed("r"): .comment,
      .typed("u"): .attach, .typed("U"): .draw, .typed("e"): .evening, .typed("w"): .when,
      .typed("W"): .deadline, .typed("@"): .assignee, .typed("p"): .pin, .typed("L"): .link,
      .typed("F"): .follow, .typed("A"): .activity, .typed("N"): .convert,
      // Backspace doesn't: it's too easily pressed.
      .delete: .delete,
    ],
  ]

  /// What `chord` does now: of the places that apply, the first with a binding that `can` be done.
  public static func act(
    _ chord: KeyChord, taskOpen: Bool, calendar: Bool, can: (KeyAct) -> Bool
  ) -> KeyAct? {
    for place in Place.allCases {
      let applies =
        switch place {
        case .calendar: calendar && !taskOpen
        case .taskOpen: taskOpen
        case .noTaskOpen: !taskOpen
        case .anywhere: true
        }
      if applies, let act = bindings[place]?[chord], can(act) { return act }
    }
    return nil
  }

  // @feature:keys.title-fields
  /// The mark Option+Return keeps as text, with the cursor at `at`: the one it's in, else the last
  /// before it, else the first.
  public static func mark(at: Int, of marks: [Range<Int>]) -> Range<Int>? {
    marks.first { $0.lowerBound <= at && at <= $0.upperBound }
      ?? marks.last { $0.upperBound <= at } ?? marks.first
  }
}
