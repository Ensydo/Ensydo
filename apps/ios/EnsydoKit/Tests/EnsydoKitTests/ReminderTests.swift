import Foundation
import Testing

@testable import EnsydoKit

/// The phone's notifications against the real core: what's scheduled, and what the buttons do.
@MainActor
struct ReminderTests {
  /// iOS's notification centre, as far as the app uses it.
  final class Center: NoticeCenter {
    var may = true
    var asked = 0
    var coming: [String: NoticeRequest] = [:]
    var onScreen: [String: [String]] = [:]
    var told: Set<String> = []
    /// iOS fires what's due.
    func fire(_ r: NoticeRequest) {
      coming[r.id] = nil
      onScreen[r.id] = r.members
    }
    var added = 0
    /// Before iOS has a request; false: its time has gone by, so it's dropped without a word.
    var takes: (NoticeRequest) -> Bool = { _ in true }
    var language = "en"

    func allowed(asking: Bool) async -> Bool {
      if asking { asked += 1 }
      return may
    }
    func pending() async -> [String: String] { coming.mapValues(\.mark) }
    func add(_ request: NoticeRequest) async {
      added += 1
      coming[request.id] = takes(request) ? request : nil
    }
    func removePending(_ ids: [String]) { for id in ids { coming[id] = nil } }
    func delivered() async -> [String: [String]] { onScreen }
    func removeDelivered(_ ids: [String]) { for id in ids { onScreen[id] = nil } }
    func tell(_ news: NewsRequest) async {}
    func words(_ notice: Notice) -> NoticeWords {
      switch notice.subject {
      case .one(let a): NoticeWords(title: a.subject?.title ?? "", body: "\(language) \(a.source)")
      case .routines(let all): NoticeWords(title: "\(all.count)", body: "")
      case .nudge(let n): NoticeWords(title: "\(n.tasks) overdue", body: n.titles.joined())
      case .event(let e): NoticeWords(title: e.title, body: "")
      }
    }

    func titles(_ kind: NoticeRequest.Kind) -> [String] {
      coming.values.filter { $0.kind == kind }.map(\.words.title).sorted()
    }
    /// The one of the task's.
    func of(_ id: String) -> NoticeRequest? { coming.values.first { $0.target?.ids == [id] } }
  }

  final class Clock: @unchecked Sendable {
    var now = SessionTests.now
    func pass(minutes: Double) { now += minutes * 60 }
  }

  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let keys = MemoryKeys()
  let center = Center()
  let clock = Clock()

  func session() -> Session {
    Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: "Europe/Berlin", language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: { [clock] in clock.now }, notices: center)
  }

  func started() async throws -> Session {
    let s = session()
    await s.start()
    await s.startLocal()
    try #require(s.phase == .open)
    return s
  }

  func wait(_ what: String, _ is: () -> Bool) async throws {
    for _ in 0..<500 {
      if `is`() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  // @feature:reminders.notifications
  @Test func aTaskWithATimeIsToldAtThatTimeOnTheWall() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 18:00", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    let r = try #require(center.of(id))
    #expect(r.kind == .task)
    #expect(r.words.title == "Call Grandma")
    #expect(r.fires == .wall(year: 2026, month: 11, day: 10, hour: 18, minute: 0))
    #expect(center.asked > 0)

    // Done in the app: nothing is left to tell.
    s.complete([id])
    try await wait("the reminder gone") { center.of(id) == nil }
  }

  /// The question comes with the first reminder, not with the first date.
  @Test func aDateAloneAsksForNothing() async throws {
    let s = try await started()
    center.may = false
    await s.add("Water the plants today", from: .today)
    try await Task.sleep(for: .milliseconds(300))
    #expect(center.asked == 0)
    await s.add("Call Grandma 18:00", from: .today)
    try await wait("the question") { center.asked == 1 }
    #expect(center.coming.isEmpty)
    // Allowed in the settings meanwhile.
    center.may = true
    s.visible(true)
    try await wait("the reminder") { center.titles(.task) == ["Call Grandma"] }
  }

  // @feature:reminders.overdue-digest
  @Test func aMorningTellsWhatIsOverdue() async throws {
    let s = try await started()
    await s.add("Pay the rent by today", from: .other)
    try await wait("the nudge") { !center.titles(.nudge).isEmpty }
    #expect(center.titles(.nudge).allSatisfy { $0 == "1 overdue" })
    #expect(center.coming.count <= Reminders.most)
  }

  /// A start with nothing new leaves iOS's list alone; another language words it again.
  @Test func onlyWhatChangedIsHandedOver() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 18:00", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    s.close()
    let before = center.added
    let again = session()
    await again.start()
    again.visible(true)
    try await Task.sleep(for: .milliseconds(300))
    #expect(center.added == before)
    center.language = "de"
    again.visible(true)
    try await wait("the new words") { center.of(id)?.words.body == "de start" }
  }

  // @feature:reminders.snooze
  @Test func snoozeComesBackAfterAQuarterOfAnHour() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 09:45", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    let r = try #require(center.of(id))
    clock.pass(minutes: 5)
    // iOS fired it, and takes it off the screen with the tap.
    center.coming[r.id] = nil
    await s.act(.snooze, on: try #require(r.target))
    // With iOS already when the button's work is over: the app may be stopped then.
    #expect(
      center.of(id)?.fires == .instant((clock.now.timeIntervalSince1970 + 15 * 60) * 1000))
    #expect(center.of(id)?.id != r.id)
    #expect(s.problem == nil)
  }

  /// The button starts the app: nothing is open yet.
  // @feature:reminders.snooze
  @Test func doneWorksWithTheAppClosed() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 09:45", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    let r = try #require(center.of(id))
    s.close()
    clock.pass(minutes: 5)
    center.fire(r)

    let again = session()
    await again.act(.done, on: try #require(r.target))
    #expect(again.phase == .open)
    let model = ScreenModel<TaskCard>(.task(id), again.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the task done") { model.shown.model?.row.done == true }
    #expect(center.onScreen.isEmpty)
  }

  // @feature:reminders.snooze
  @Test func aRepeatingTasksNextReminderIsScheduledWhenDoneIsOver() async throws {
    let s = try await started()
    let id = try #require(await s.add("Stretch every day 09:45", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    let r = try #require(center.coming.values.filter { $0.target?.ids == [id] }.min { $0.id < $1.id })
    clock.pass(minutes: 5)
    center.coming[r.id] = nil
    await s.act(.done, on: try #require(r.target))
    let next = center.coming.values.filter { $0.target?.ids == [id] }.map(\.id).min()
    #expect(next == "start:\(id)@2026-11-11T09:45")
  }

  @Test func swipedAwayIsSeen() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 09:45", from: .today))
    try await wait("the reminder") { center.of(id) != nil }
    let target = try #require(center.of(id)?.target)
    clock.pass(minutes: 5)
    await s.act(.seen, on: target)
    #expect(s.problem == nil)
  }

  // What the core's screen can hold beyond the tests above.

  private func alarms(_ text: String) throws -> Alarms {
    try JSONDecoder().decode(Alarms.self, from: Data(text.utf8))
  }

  // @feature:habits.reminders
  // @feature:reminders.streak
  @Test func routinesOfOneMinuteComeTogether() throws {
    func routine(_ id: String, _ minute: Int, _ source: String = "habit") -> String {
      """
      {"id":"\(id)","at":\(1_000_000 * 60_000 + minute * 60_000),"source":"\(source)",
       "occ":"2026-11-10","local":"2026-11-10T07:0\(minute)",
       "subject":{"title":"\(id)","habit":true,"inbox":false}}
      """
    }
    let some = try alarms(
      """
      {"screen":"alarms","nudges":[],"events":[],"reminders":[
        \(routine("walk", 0)),\(routine("read", 0)),\(routine("stretch", 5, "streak"))]}
      """)
    let requests = some.notices.map { NoticeRequest($0, center.words($0)) }
    #expect(requests.map(\.kind) == [.routines, .routine])
    #expect(requests[0].target?.ids == ["walk", "read"])
    #expect(requests[0].kind.actions.isEmpty)
    #expect(requests[1].kind.actions == [.done])
  }

  // @feature:calendars.notifications
  @Test func anEventIsToldAtItsInstantAndAnAllDayOneByTheWall() throws {
    let some = try alarms(
      """
      {"screen":"alarms","nudges":[],"reminders":[],"nextChangeAt":5000,"events":[
        {"id":"event:c/1","at":5000,"local":null,"occ":"2026-11-10","title":"Standup",
         "calendar":"Work","location":"Room 2","allDay":false,
         "start":{"date":"2026-11-10","time":"14:00","days":0,"word":"today"}},
        {"id":"event:c/2","at":6000,"local":"2026-11-11T09:00","occ":"2026-11-11","title":"",
         "calendar":"Work","location":null,"allDay":true,
         "start":{"date":"2026-11-11","time":null,"days":0,"word":"today"}}]}
      """)
    let requests = some.notices.map { NoticeRequest($0, center.words($0)) }
    #expect(requests[0].fires == .instant(5000))
    #expect(requests[1].fires == .wall(year: 2026, month: 11, day: 11, hour: 9, minute: 0))
    #expect(requests.allSatisfy { $0.kind.actions.isEmpty && !$0.kind.tellsSeen })
  }

  /// iOS drops what's over 64 on its own, and not the latest ones for sure.
  @Test func onlyTheSoonestAreHandedOver() async throws {
    let reminders = Reminders(
      center: center, clock: { Date(timeIntervalSince1970: 0) }, zone: { .gmt })
    let many = (1...80).map {
      Alarms.Alarm(
        id: "t\($0)", at: Double($0) * 60_000, source: .start, occ: "", local: nil,
        subject: .init(title: "\($0)", habit: false, listName: nil, inbox: true))
    }
    reminders.show(Alarms(reminders: many.reversed(), nudges: [], events: []))
    try await wait("all of them") { center.coming.count == Reminders.most }
    #expect(center.of("t1") != nil)
    #expect(center.of("t60") != nil)
    #expect(center.of("t61") == nil)
    await reminders.clear()
    #expect(center.coming.isEmpty)
    #expect(center.told.isEmpty)
  }

  // @feature:reminders.ask-until-done
  @Test func oneThatKeepsAskingComesBackUntilItsPutOffOrDone() async throws {
    let s = try await started()
    let id = try #require(await s.add("Take the tablets 09:45", from: .today))
    s.when(id, .askEvery(10))
    func ids() -> [String] { center.coming.values.filter { $0.target?.ids == [id] }.map(\.id).sorted() }
    try await wait("every time it asks") { ids().count == 13 }
    #expect(ids().first == "start:\(id)@2026-11-10T09:45")
    #expect(ids().last == "start:\(id)@2026-11-10T11:45")
    let first = try #require(center.coming[ids()[0]])
    #expect(first.kind == .asking)
    #expect(first.kind.actions == [.done, .hour])
    // It has asked three times.
    let asked = ids().prefix(3).compactMap { center.coming[$0] }
    asked.forEach(center.fire)
    clock.pass(minutes: 26)

    await s.act(.hour, on: try #require(asked.last?.target))
    // An hour from now, then every ten minutes again; nothing before.
    let after = center.coming.values.compactMap { r -> Double? in
      guard r.target?.ids == [id], case .instant(let at) = r.fires else { return nil }
      return at / 60_000 - clock.now.timeIntervalSince1970 / 60
    }.sorted()
    #expect(after.count == ids().count)
    #expect(after.first == 60 && after.dropFirst().first == 70)
    // None of the three stays.
    #expect(center.onScreen.isEmpty)

    let next = try #require(center.coming[ids()[0]]?.target)
    clock.pass(minutes: 61)
    await s.act(.done, on: next)
    #expect(ids().isEmpty)
    #expect(s.problem == nil)
  }

  /// `count` times every ten minutes from minute `from` on, the reminder itself first.
  private func asking(_ id: String, from: Int, count: Int) -> [Alarms.Alarm] {
    (0..<count).map { n in
      Alarms.Alarm(
        id: id, at: Double(from + n * 10) * 60_000, source: .start, occ: "", local: nil,
        subject: .init(title: id, habit: false, listName: nil, inbox: true),
        asked: .init(
          times: n + 1, first: "", now: "", next: n + 1 < count ? "" : nil,
          nextIn: n + 1 < count ? 600_000 : nil))
    }
  }

  /// iOS takes only so many: what comes back leaves the reminders themselves their places.
  // @feature:reminders.ask-until-done
  @Test func whatComesBackCrowdsOutNoReminder() async throws {
    let reminders = Reminders(
      center: center, clock: { Date(timeIntervalSince1970: 0) }, zone: { .gmt })
    let repeats = (0..<5).flatMap { asking("ask\($0)", from: 1 + $0 * 200, count: 13) }
    func plain(_ count: Int) -> [Alarms.Alarm] {
      (1...count).map {
        Alarms.Alarm(
          id: "t\($0)", at: Double($0) * 1_440 * 60_000, source: .start, occ: "", local: nil,
          subject: .init(title: "\($0)", habit: false, listName: nil, inbox: true))
      }
    }
    func again() -> Int { center.coming.keys.filter { $0.contains("ask") }.count - 5 }
    reminders.show(Alarms(reminders: repeats + plain(50), nudges: [], events: []))
    try await wait("all of them") { reminders.idle }
    #expect(center.coming.count == Reminders.most)
    #expect(again() == Reminders.repeats)
    #expect(center.of("t31") != nil)
    #expect(center.of("t32") == nil)
    // With few others they take what's free.
    reminders.show(Alarms(reminders: repeats + plain(5), nudges: [], events: []))
    try await wait("the free places") { reminders.idle }
    #expect(center.coming.count == Reminders.most)
    #expect(again() == 50)
    // Those that come after every place is taken leave none empty.
    let late = asking("ask-late", from: 90 * 1_440, count: 13)
    reminders.show(Alarms(reminders: plain(70) + late, nudges: [], events: []))
    try await wait("the last places") { reminders.idle }
    #expect(center.coming.count == Reminders.most)
    #expect(center.coming.keys.allSatisfy { !$0.contains("ask") })
  }

  /// The list is from before the app was put away: only the newest that's due is told.
  // @feature:reminders.ask-until-done
  @Test func onlyTheNewestOfThoseMissedIsTold() async throws {
    let reminders = Reminders(
      center: center, clock: { Date(timeIntervalSince1970: 26 * 60) }, zone: { .gmt })
    reminders.show(Alarms(reminders: asking("late", from: 5, count: 4), nudges: [], events: []))
    try await wait("a pass") { reminders.idle }
    #expect(center.coming.values.filter { $0.fires == .instant(0) }.map(\.target?.at) == [1_500_000])
    #expect(center.coming.count == 2)
  }

  private func one(_ id: String, _ local: String, habit: Bool = false) -> Alarms.Alarm {
    Alarms.Alarm(
      id: id, at: Notice.at(member: "@\(local)", in: .gmt), source: habit ? .habit : .start, occ: "",
      local: local, subject: .init(title: id, habit: habit, listName: nil, inbox: true))
  }
  private func only(_ all: Alarms.Alarm...) -> Alarms {
    Alarms(reminders: all, nudges: [], events: [])
  }
  /// Its clock at `now` in GMT, the phone in `zone`.
  private func reminders(_ now: String, _ place: Place = Place()) -> Reminders {
    clock.now = Date(timeIntervalSince1970: Notice.at(member: "@\(now)", in: .gmt) / 1000)
    return Reminders(center: center, clock: { [clock] in clock.now }, zone: { place.zone })
  }
  private final class Place: @unchecked Sendable { var zone = TimeZone.gmt }
  private func settled(_ r: Reminders) async throws { try await wait("a pass") { r.idle } }

  // @feature:habits.reminders
  @Test func routinesToldTogetherStayWhileOneWaits() async throws {
    let r = reminders("2026-11-10T06:59")
    let (walk, read) = (one("walk", "2026-11-10T07:00", habit: true), one("read", "2026-11-10T07:00", habit: true))
    r.show(only(walk, read))
    try await settled(r)
    center.fire(try #require(center.coming.values.first))
    clock.pass(minutes: 5)
    r.show(only(read))
    try await settled(r)
    #expect(center.onScreen.count == 1)
    // Told already, so not told again on its own.
    #expect(center.coming.isEmpty)
    r.show(only())
    try await settled(r)
    #expect(center.onScreen.isEmpty)
  }

  /// Another device set it, and it got here after its time.
  @Test func aMissedOneIsToldOnce() async throws {
    let r = reminders("2026-11-10T09:00")
    r.show(only(one("late", "2026-11-10T08:50")))
    try await settled(r)
    let told = try #require(center.of("late"))
    #expect(told.fires == .instant(0))
    center.fire(told)
    // Swiped away, and the app started again.
    center.onScreen = [:]
    let again = reminders("2026-11-10T09:10")
    again.show(only(one("late", "2026-11-10T08:50")))
    try await settled(again)
    #expect(center.coming.isEmpty)
  }

  @Test func aPassAtTheDueMomentLeavesItToIOS() async throws {
    let r = reminders("2026-11-10T08:59")
    let alarm = one("now", "2026-11-10T09:00")
    r.show(only(alarm))
    try await settled(r)
    clock.pass(minutes: 1.1)
    let added = center.added
    r.show(only(alarm))
    try await settled(r)
    #expect(center.of("now")?.fires == .wall(year: 2026, month: 11, day: 10, hour: 9, minute: 0))
    #expect(center.added == added)
  }

  /// Renamed on another device, and that got here the moment it was due: the new words take the
  /// waiting one's place too late for iOS to fire them.
  // @feature:reminders.notifications
  @Test func oneChangedAsItsTimeComesIsStillTold() async throws {
    let r = reminders("2026-11-10T08:59")
    r.show(only(one("call", "2026-11-10T09:00")))
    try await settled(r)
    #expect(center.of("call") != nil)
    clock.pass(minutes: 0.99)
    center.language = "de"
    center.takes = { [clock] in
      if $0.fires == .instant(0) { return true }
      clock.pass(minutes: 0.02)
      return false
    }
    r.again()
    try await settled(r)
    #expect(center.of("call")?.fires == .instant(0))
    // Once.
    center.fire(try #require(center.of("call")))
    r.again()
    try await settled(r)
    #expect(center.coming.isEmpty)
  }

  /// A flight: the core still reckons in the zone before.
  @Test func aFlightWestKeepsWhatIsToComeAndEastTellsWhatWasPassedOver() async throws {
    let place = Place()
    let r = reminders("2026-11-10T08:00", place)
    let alarm = one("call", "2026-11-10T09:00")
    r.show(only(alarm))
    try await settled(r)
    clock.pass(minutes: 120)
    place.zone = try #require(TimeZone(identifier: "America/New_York"))
    r.again()
    try await settled(r)
    #expect(center.of("call")?.fires == .wall(year: 2026, month: 11, day: 10, hour: 9, minute: 0))
    // 10:00 GMT is 19:00 in Tokyo: nine o'clock never came.
    place.zone = try #require(TimeZone(identifier: "Asia/Tokyo"))
    r.again()
    try await settled(r)
    #expect(center.of("call")?.fires == .instant(0))
  }

  @Test func whatOnlyGrewOldStaysUntilSignedOut() async throws {
    let r = reminders("2026-11-10T17:59")
    r.show(only(one("evening", "2026-11-10T18:00")))
    try await settled(r)
    center.fire(try #require(center.of("evening")))
    clock.pass(minutes: 13 * 60)
    r.show(only())
    try await settled(r)
    #expect(center.onScreen.count == 1)
    await r.clear()
    #expect(center.onScreen.isEmpty)
  }

  /// The app was killed in a sign-out, or its files are gone.
  @Test func aStartWithoutAProfileLeavesNoReminders() async throws {
    center.onScreen = ["start:x@2026-11-09T09:00": ["start:x@2026-11-09T09:00"]]
    let s = session()
    await s.start()
    #expect(s.phase == .welcome)
    #expect(center.onScreen.isEmpty)
  }
}
