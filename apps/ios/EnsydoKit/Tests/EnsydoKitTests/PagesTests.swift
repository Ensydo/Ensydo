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

  // @feature:calendars.events-in-today
  // @feature:calendars.events-under-day
  @Test func eventsAreRead() throws {
    func event(_ key: String, _ start: Int, _ time: String) -> String {
      """
      {"key":"\(key)","calendarId":"c","title":"E","color":"teal","free":false,"joinUrl":null,
      "allDay":false,"startMs":\(start),"endMs":9,"past":false,"time":\(time)}
      """
    }
    let chips = [
      event("a", 1, #"{"kind":"allDay"}"#),
      event("b", 1, #"{"kind":"until","day":"2026-12-29","days":1,"thisYear":true}"#),
      event("c", 1, #"{"kind":"untilTime","end":660}"#),
    ]
    let rows = [
      event("d", 10, #"{"kind":"between","start":540,"end":600}"#),
      event("e", 20, #"{"kind":"at","start":700}"#),
      event("f", 30, #"{"kind":"from","start":1400}"#),
    ]
    let text = """
      {"days":[{"date":"2026-12-28","days":0,"chips":[\(chips.joined(separator: ","))],
      "rows":[\(rows.joined(separator: ","))]}],"count":6,"nextChangeAt":9,"byDay":true}
      """
    let week = try JSONDecoder().decode(WeekEvents.self, from: Data(text.utf8))
    let day = try #require(week.under("2026-12-28"))
    #expect(week.under("2026-12-29") == nil && week.under(nil) == nil)
    #expect(
      day.chips.map(\.time) == [
        .allDay, .until(day: "2026-12-29", days: 1, thisYear: true), .untilTime(660),
      ])
    #expect(day.rows.map(\.time) == [.between(540, 600), .at(700), .from(1400)])
    #expect(day.rows.next(after: 10) == "e")
    #expect(day.rows.next(after: 30) == nil)
  }

  // @feature:calendars.events-in-today
  // @feature:views.smart-board
  @Test func aBoardsEventsAreAColumnOrInTheirDays() throws {
    let day = """
      {"date":"2026-12-28","days":1,"chips":[],"rows":[{"key":"d","calendarId":"c","title":"E",
      "color":"teal","free":false,"joinUrl":null,"allDay":false,"startMs":1,"endMs":9,
      "past":false,"time":{"kind":"at","start":700}}]}
      """
    func board(_ rest: String) throws -> SmartBoard {
      let text = """
        {"today":"2026-12-27","routines":[],"options":{"group":"due","sort":"manual","dir":"asc",
        "dirApplies":false,"groupings":["due"],"sortings":["manual"],"lines":0,"lineChoices":[],
        "notes":false,"changed":[],"doneMode":"off","view":{"cards":true}},\(rest)}
        """
      return try JSONDecoder().decode(SmartBoard.self, from: Data(text.utf8))
    }

    let apart = try board(#""schedule":[\#(day)],"columns":[]"#)
    #expect(apart.schedule?.map(\.date) == ["2026-12-28"])

    let byDate = try board(
      #""columns":[{"key":{"kind":"group","group":{"kind":"day","date":"2026-12-28","days":1}},"rows":[],"count":0,"drops":true,"events":\#(day)}]"#
    )
    #expect(byDate.schedule == nil)
    let column = try #require(byDate.columns.first)
    #expect(column.events?.rows.map(\.key) == ["d"])
    #expect(column.cards.isEmpty && column.takes)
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

  // @feature:calendar.drag-move
  @Test func aDraggedTaskGoesToTheQuarterHourUnderIt() {
    func place(_ x: Double, _ y: Double, mirrored: Bool = false) -> CalendarDrag.Place {
      CalendarDrag.place(
        x: x, y: y, grab: 12, top: 100, width: 300, days: 3, hour: 48, mirrored: mirrored)
    }
    // Held 12 points below its top: a quarter hour.
    #expect(place(150, 48 * 9 + 12) == .init(day: 1, minute: 9 * 60))
    #expect(place(299, 48 * 9 + 17) == .init(day: 2, minute: 9 * 60))
    #expect(place(299, 48 * 9 + 19) == .init(day: 2, minute: 9 * 60 + 15))
    // Above the hours that show it's all day; beside the days, the nearest.
    #expect(place(-5, 99) == .init(day: 0, minute: nil))
    #expect(place(900, 5000) == .init(day: 2, minute: 23 * 60 + 45))
    #expect(place(20, 200, mirrored: true).day == 2)
    #expect(CalendarDrag.snapped(-20) == 0 && CalendarDrag.snapped(7) == 0 && CalendarDrag.snapped(8) == 15)

    #expect(CalendarDrag.end(y: 48 * 10, start: 540, hour: 48) == 600)
    #expect(CalendarDrag.end(y: 0, start: 540, hour: 48) == 555)
    #expect(CalendarDrag.times(around: 610) == [550, 600, 615, 670].map(CalendarDrag.snapped))
    #expect(CalendarDrag.times(around: 0) == [15, 60])
    #expect(CalendarDrag.ends(start: 540, end: 600) == [585, 615])
    #expect(CalendarDrag.ends(start: 540, end: 540) == [555])
    // One that starts at the very end of the day can't end later in it.
    #expect(CalendarDrag.ends(start: 1425, end: 1425) == [])
  }
}
