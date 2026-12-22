import Foundation

extension Session {
  /// Fills a new profile with one believable person's week, the website's demo in small
  /// (apps/web/e2e-marketing), as the user would type it: every line goes through quick add. For
  /// screenshots, the video and trying the app out.
  public func fillDemo() async {
    // Two finished ones, for the page's end.
    var done: [String] = []
    for text in [
      "Book a table for four today 12:30", "Return the library books deadline in 2 days",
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
          "Order internet for the new flat today 10:00 !high", "Forward the mail in 2 days #paperwork",
          "Ask Tom to help carry tomorrow #family", "Label the boxes by room",
          "Change my address at the bank #paperwork", "Put up the shelves", "Plan a housewarming",
        ]
      ),
      (
        "Work", "briefcase", "indigo",
        [
          "Update the client on the timeline today 14:00 #client",
          "Slides for Thursday’s presentation deadline in 2 days #client",
          "Onboarding plan for Jonas #team", "Expense report for October #admin",
          "Send the meeting notes today",
        ]
      ),
      (
        "Groceries", "shopping-cart", "teal",
        ["Oat milk", "Coffee beans", "Lemons", "Sourdough", "Basil"]
      ),
    ]
    for (name, icon, color, tasks) in lists {
      guard let list = await createList(name, icon: "lucide:\(icon)", color: color) else { continue }
      for text in tasks {
        let id = await add(text, from: .list(list))
        if let id, text.hasPrefix("Send the") || text == "Lemons" { done.append(id) }
      }
    }
    complete(done)
    // Nobody ticked these: no Undo for them.
    for _ in 0..<200 where undoable == nil { try? await Task.sleep(for: .milliseconds(10)) }
    if let undoable { forget(undoable) }
  }
}
