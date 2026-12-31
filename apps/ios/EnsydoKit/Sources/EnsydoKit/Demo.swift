import Foundation

extension Session {
  /// Fills a new profile with one believable person's week, the website's demo in small
  /// (apps/web/e2e-marketing), as the user would type it: every line goes through quick add. For
  /// screenshots, the video and trying the app out. `long`: the move has more to it than a screen
  /// shows at once.
  public func fillDemo(long: Bool = false) async {
    // Two finished ones, for the page's end.
    var done: [String] = []
    for text in [
      "Book a table for four today 12:30", "Return the library books {in 2 days}",
      "Look into a standing desk", "Dentist tomorrow 08:30 #health",
    ] { await add(text, from: .other) }
    let lists: [(String, String, String, [String])] = [
      (
        "Home", "house", "green",
        [
          "Water the plants today", "Call Grandma tonight #family",
          "Pay the electricity bill today !high #money", "Fix the bike light tomorrow",
          "Sort old photos",
        ]
      ),
      (
        "Moving to the new flat", "truck", "amber",
        [
          "Order internet for the new flat today 17:30 !high", "Forward the mail in 2 days #paperwork",
          "Ask Tom to help carry tomorrow #family", "Label the boxes by room",
          "Change my address at the bank #paperwork", "Put up the shelves", "Plan a housewarming",
        ]
          + (long
            ? [
              "Measure the kitchen", "Cancel the old electricity contract", "Pack the books",
              "Borrow a hand truck", "Clean the old flat", "Hand over the keys",
              "Buy a shower curtain", "Hang the pictures", "Find a new doctor",
            ] : [])
      ),
      (
        "Work", "briefcase", "indigo",
        [
          "Update the client on the timeline today 14:00 #client",
          "Slides for the client presentation {in 2 days} #client",
          "Onboarding plan for Jonas #team", "Expense report for October #admin",
          "Send the meeting notes today",
        ]
      ),
      (
        "Groceries", "shopping-cart", "teal",
        ["Oat milk", "Coffee beans", "Lemons", "Sourdough", "Basil"]
      ),
    ]
    var templates: [(list: String, name: String)] = []
    for (name, icon, color, tasks) in lists {
      guard let list = await createList(name, icon: "lucide:\(icon)", color: color) else { continue }
      if name == "Groceries" { templates.append((list, "Weekly shop")) }
      if name.hasPrefix("Moving") { templates.append((list, "Moving house")) }
      for text in tasks {
        let id = await add(text, from: .list(list))
        if let id, text.hasPrefix("Send the") || text == "Lemons" { done.append(id) }
      }
    }
    complete(done)
    // Nobody ticked these: no Undo for them.
    for _ in 0..<200 where undoable == nil { try? await Task.sleep(for: .milliseconds(10)) }
    if let undoable { forget(undoable) }
    for template in templates {
      send(
        "lists", "saveTemplate",
        ["id": .string(template.list), "name": .string(template.name)])
      for _ in 0..<200 where undoable == nil { try? await Task.sleep(for: .milliseconds(10)) }
      if let undoable { forget(undoable) }
    }
  }

  /// A task that a note, an open task and a finished one link to: "Pick up the keys".
  public func fillDemoMentions() async {
    guard let keys = await add("Pick up the keys", from: .other) else { return }
    let card = ScreenModel<TaskCard>(.task(keys), hub)
    let reading = Task { await card.run() }
    defer { reading.cancel() }
    for _ in 0..<200 where card.shown.model == nil { try? await Task.sleep(for: .milliseconds(10)) }
    guard let model = card.shown.model else { return }
    var made: [String] = []
    for title in ["Handover checklist", "Meet the landlord", "Call the landlord"] {
      guard let id = await add(title, from: .other) else { return }
      made.append(id)
      send(
        "sync", "write",
        [
          "record": ["spaceId": .string(model.row.listId), "id": .string(id)],
          "fields": ["body": .string("Before https://app.ensydo.com/t/\(model.code)")],
        ])
    }
    guard made.count == 3 else { return }
    convert([made[0]], toNote: true)
    complete([made[2]])
    for _ in 0..<200 where undoable == nil { try? await Task.sleep(for: .milliseconds(10)) }
    if let undoable { forget(undoable) }
  }

  /// A few routines with some days behind them, one of each kind and one counted in pages.
  public func fillDemoRoutines() async {
    let all: [(String, [RoutineEditor.Change], [Int])] = [
      ("Stretch", [.icon(.lucide("dumbbell")), .color("green")], [1, 2, 3, 4, 6, 7, 8, 9]),
      (
        "Read", [.icon(.lucide("book-open")), .color("orange"), .amountUnit("pages"), .target(20), .step(10)],
        [1, 2, 4, 5]
      ),
      ("Smoking", [.kind(.avoid), .icon(.lucide("cigarette-off")), .color("indigo")], [5]),
      ("Water the plants inside", [.kind(.chore), .icon(.lucide("sprout")), .color("teal")], [6]),
    ]
    let screen = ScreenModel<RoutinesPage>(.routines(), hub)
    let reading = Task { await screen.run() }
    defer { reading.cancel() }
    for (name, changes, _) in all {
      let editor = RoutineEditor(self)
      editor.start()
      editor.name = name
      for change in changes { editor.change(change) }
      _ = await editor.save()
    }
    func cards() -> [RoutineCard] { screen.shown.model?.groups.flatMap(\.routines) ?? [] }
    for _ in 0..<200 where cards().count < all.count {
      try? await Task.sleep(for: .milliseconds(10))
    }
    for (name, _, ago) in all {
      guard let card = cards().first(where: { $0.name == name }), let days = card.recent else { continue }
      for n in ago where n < days.count {
        tap(routine: card.id, on: days[days.count - 1 - n].date, name == "Read" ? .all : name == "Smoking" ? .set(1) : .day)
      }
    }
    for _ in 0..<200 where cards().contains(where: { $0.stats.total == 0 }) {
      try? await Task.sleep(for: .milliseconds(10))
    }
    if let undoable { forget(undoable) }
  }
}
