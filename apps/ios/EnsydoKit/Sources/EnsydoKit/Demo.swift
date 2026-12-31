import Foundation

extension Session {
  /// Fills a new profile with one believable person's week, the website's demo in small
  /// (apps/web/e2e-marketing), as the user would type it: every line goes through quick add. For
  /// screenshots, the video and trying the app out. `long`: the move has more to it than a screen
  /// shows at once, and so has Upcoming.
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
              "Borrow a hand truck in 3 days", "Clean the old flat in 4 days",
              "Hand over the keys in 5 days", "Buy a shower curtain in 6 days",
              "Hang the pictures", "Find a new doctor",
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

  /// A task with long notes and a few comments, and the link to one in their middle.
  public func demoCommentLink() async -> URL? {
    let stops = (1...12).map { "- Stop \($0): a place to swim and something to eat" }.joined(separator: "\n")
    guard let (task, screen, reading) = await demoTask("Plan the trip to the lake", stops) else { return nil }
    defer { reading.cancel() }
    let words = [
      "The train leaves at nine", "Bring the big towel", "We meet at the north gate",
      "Tickets: https://example.com/lake", "Back by eight",
    ]
    for (n, text) in words.enumerated() {
      comment(on: task, text)
      for _ in 0..<200 where (screen.shown.model?.comments.count ?? 0) <= n {
        try? await Task.sleep(for: .milliseconds(10))
      }
    }
    guard let card = screen.shown.model, let comment = card.comments.first(where: { $0.body == words[2] })
    else { return nil }
    return URL(string: "https://app.ensydo.com/t/\(card.code)#c-\(comment.code)")
  }

  /// A task with a diagram in its notes, and one Mermaid can't draw, and the link to it.
  public func demoDiagramLink() async -> URL? {
    let notes = """
      The order of things:

      ```mermaid
      flowchart TD
        A[Pack the boxes] --> B{Van booked?}
        B -->|Yes| C[Load it]
        B -->|No| D[Ask Tom]
        D --> C
        C --> E[Hand over the keys]
      ```

      And one with a mistake:

      ```mermaid
      flowchart TD
        A[Never closed --> B
      ```
      """
    guard let (_, screen, reading) = await demoTask("Plan the moving day", notes) else { return nil }
    defer { reading.cancel() }
    return (screen.shown.model?.code).flatMap { URL(string: "https://app.ensydo.com/t/\($0)") }
  }

  /// A task with notes, its card being read until `reading` is cancelled.
  private func demoTask(_ title: String, _ notes: String) async
    -> (id: String, screen: ScreenModel<TaskCard>, reading: Task<Void, Never>)?
  {
    guard let task = await add(title, from: .other) else { return nil }
    let screen = ScreenModel<TaskCard>(.task(task), hub)
    let reading = Task { await screen.run() }
    for _ in 0..<200 where screen.shown.model == nil { try? await Task.sleep(for: .milliseconds(10)) }
    guard let row = screen.shown.model?.row else {
      reading.cancel()
      return nil
    }
    note(row, notes, over: "")
    return (task, screen, reading)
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
