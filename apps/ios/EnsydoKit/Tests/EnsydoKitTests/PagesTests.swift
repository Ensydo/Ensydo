import Foundation
import Testing

@testable import EnsydoKit

/// Updates and the calendar month, read from texts as the core writes them.
struct PagesTests {
  // @feature:updates.for-you
  @Test func aFeedIsRead() throws {
    let text = """
      {"screen":"updates","fresh":1,"nothingNew":false,"seenAt":1,"more":false,"look":["L1"],"empty":false,
      "missed":[{"last":{"id":"t1","at":1766000000000.0,"source":"start","occ":"2026-12-20",
        "subject":{"title":"Call Ben","icon":"house","color":null,"habit":false,"listId":"L1","listName":"Home","inbox":false},
        "kind":"task","date":"2026-12-20","time":"09:00","mark":{"kind":"lucide","name":"house"},
        "note":{"said":"nothing"},"checkable":true,"snoozable":true},"occs":["2026-12-20"],"seen":false,"today":false}],
      "cards":[{"key":"c1","item":"t2","day":{"date":"2026-12-24","time":null,"days":0,"word":"today"},
        "firstOfDay":true,"title":"Gone","onList":false,"folded":0,"fresh":1,"lines":[
        {"key":"e1","kind":"x","fresh":true,"viaAi":false,"entries":3,"when":{"today":true,"time":"09:12"},
         "says":[{"said":"sectionMoved","from":{"is":"none"},"to":{"is":"named","name":"Later"},"count":1},
                 {"said":"movedTo","list":null,"inbox":false,"count":2}],
         "detail":{"detail":"dates","old":null,"new":{"date":"2026-12-24","time":null,"days":0,"word":"today"}}},
        {"key":"e2","kind":"x","fresh":false,"viaAi":true,"entries":1,"when":{"ago":{"count":2,"unit":"hour"},"today":true,"time":"07:12"},
         "says":[{"said":"somethingNew","count":1}],"detail":{"detail":"alsoNew"}}]}]}
      """
    let page = try JSONDecoder().decode(Updates.self, from: Data(text.utf8))
    #expect(page.missed.first?.last.subject?.title == "Call Ben")
    let lines = page.cards[0].lines
    #expect(lines[0].says[0].to?.name == "Later")
    #expect(lines[0].says[1].list == nil)
    guard case .dates(let old, let new)? = lines[0].detail else { return #expect(Bool(false)) }
    #expect(old == nil && new?.word == .today)
    #expect(lines[1].detail == .other)
    #expect(lines[1].when.ago?.count == 2)
  }

  func day(bars: [Int], items: Int, more: Int = 0) throws -> CalendarMonth.Day {
    let each = (0..<items).map {
      #"{"key":"k\#($0)","kind":"task","taskId":"t","listId":"l","title":"T","color":null,"free":false,"done":false,"due":false}"#
    }
    let text = """
      {"date":"2026-12-24","day":24,"inMonth":true,"today":true,"barLines":\(bars),
      "items":[\(each.joined(separator: ","))],"more":\(more)}
      """
    return try JSONDecoder().decode(CalendarMonth.Day.self, from: Data(text.utf8))
  }

  // @feature:calendar.month
  @Test func aDaysItemsStandBetweenItsBars() throws {
    var fit = try day(bars: [1], items: 2).fit(3)
    #expect(fit.items.map(\.line) == [0, 2])
    #expect(fit.more == 0)
    // One too many: the last line says how many are left.
    fit = try day(bars: [1], items: 3).fit(3)
    #expect(fit.items.map(\.line) == [0])
    #expect(fit.more == 2)
    // The core left some out, and a bar lies below.
    fit = try day(bars: [0, 5], items: 1, more: 4).fit(3)
    #expect(fit.items.map(\.line) == [1])
    #expect(fit.more == 5)
    fit = try day(bars: [], items: 2).fit(0)
    #expect(fit.more == 2)
  }
}
