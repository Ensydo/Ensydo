import Testing

@testable import EnsydoKit

@Suite struct KeyMapTests {
  private func act(
    _ keys: String, command: Bool = false, option: Bool = false, shift: Bool = false,
    task: Bool = false, calendar: Bool = false, can: (KeyAct) -> Bool = { _ in true }
  ) -> KeyAct? {
    KeyChord(characters: keys, command: command, option: option, shift: shift)
      .flatMap { KeyMap.act($0, taskOpen: task, calendar: calendar, can: can) }
  }

  // @feature:keys.search-palette
  // @feature:keys.global
  @Test func commandTakesNoOtherModifier() {
    #expect(act("/") == .search)
    #expect(act("k", command: true) == .palette)
    #expect(act("K", command: true) == .palette)
    #expect(act(",", command: true) == .settings)
    #expect(act("z", command: true) == .undo)
    // Redo isn't Undo.
    #expect(act("z", command: true, shift: true) == nil)
    #expect(act("k", command: true, option: true) == nil)
    #expect(act("/", command: true) == nil)
    #expect(act("z", command: true, can: { $0 != .undo }) == nil)
  }

  // @feature:keys.shortcuts-dialog
  @Test func onlyWhatIsTypedCounts() {
    // Shift+7 on a German keyboard, a key of its own on another.
    #expect(act("/", shift: true) == .search)
    #expect(act("?", shift: true) == .help)
    #expect(act("?", option: true) == nil)
    #expect(act("#", option: true, task: true) == .tag)
    #expect(act("@", option: true, task: true) == .assignee)
    for none in ["", " ", "\r", "\t", "\u{8}", "\u{7F}", "UIKeyInputF1"] { #expect(act(none) == nil) }
  }

  // @feature:keys.layout
  // @feature:keys.new-task
  // @feature:keys.new-note-habit-section
  @Test func onAPage() {
    #expect(act("l") == .listLayout)
    #expect(act("b", task: true) == .boardLayout)
    #expect(act("b", can: { $0 != .boardLayout }) == nil)
    #expect(act("t", task: true) == .newTask)
    #expect(act("s") == .newSection)
    #expect(act("s", task: true) == .today)
    #expect(act("a") == nil)
    #expect(act("m") == nil)
  }

  // @feature:keys.calendar
  @Test func theCalendarTakesItsLettersFirst() {
    let keys: [(String, KeyAct)] = [
      ("d", .calendarDay), ("w", .calendarWeek), ("m", .calendarMonth), ("x", .calendarDays),
      ("a", .calendarList), ("1", .calendarDay), ("5", .calendarList), ("p", .plan),
      ("j", .later), ("k", .earlier), ("l", .layers),
    ]
    for (key, wanted) in keys { #expect(act(key, calendar: true) == wanted) }
    #expect(KeyMap.act(.right, taskOpen: false, calendar: true) { _ in true } == .later)
    #expect(KeyMap.act(.right, taskOpen: true, calendar: true) { _ in true } == nil)
    #expect(act("t", calendar: true) == .newTask)
    #expect(act("D", shift: true, calendar: true) == nil)
    // With a task open they're the task's.
    #expect(act("m", task: true, calendar: true) == .move)
    #expect(act("a", task: true, calendar: true) == .subtask)
  }

  // @feature:keys.complete-date-priority
  // @feature:keys.task-menu-keys
  @Test func theOpenTasks() {
    #expect(act("c", task: true) == .complete)
    #expect(act("C", shift: true, task: true) == .wontDo)
    #expect(act("0", task: true) == .priority0)
    #expect(act("c") == nil)
    #expect(KeyMap.act(.delete, taskOpen: true, calendar: false) { _ in true } == .delete)
    #expect(KeyMap.act(.delete, taskOpen: false, calendar: false) { _ in true } == nil)
  }

  @Test func everythingHasAKey() {
    #expect(Set(KeyMap.bindings.values.flatMap(\.values)) == Set(KeyAct.allCases))
  }

  // @feature:keys.title-fields
  @Test func theMarkAtTheCursor() {
    let marks = [4..<9, 12..<20]
    #expect(KeyMap.mark(at: 6, of: marks) == 4..<9)
    #expect(KeyMap.mark(at: 9, of: marks) == 4..<9)
    #expect(KeyMap.mark(at: 11, of: marks) == 4..<9)
    #expect(KeyMap.mark(at: 30, of: marks) == 12..<20)
    #expect(KeyMap.mark(at: 0, of: marks) == 4..<9)
    #expect(KeyMap.mark(at: 0, of: []) == nil)
  }
}
