import EnsydoKit
import Foundation
import UserNotifications

/// iOS's notifications: hands it the reminders (`Reminders` in EnsydoKit says which) and takes
/// what's tapped on them, also when that is what started the app.
final class Notices: NSObject, NoticeCenter {
  private let center = UNUserNotificationCenter.current()
  weak var session: Session?

  /// Before the app has finished launching, or a button that started it is lost.
  override init() {
    super.init()
    center.delegate = self
    center.setNotificationCategories(Set(NoticeRequest.Kind.allCases.map(Self.category)))
  }

  func allowed(asking: Bool) async -> Bool {
    let status = await withCheckedContinuation { c in
      center.getNotificationSettings { @Sendable settings in
        c.resume(returning: settings.authorizationStatus)
      }
    }
    guard status == .notDetermined else { return status != .denied }
    guard asking else { return false }
    return await withCheckedContinuation { c in
      center.requestAuthorization(options: [.alert, .sound]) { @Sendable yes, _ in
        c.resume(returning: yes)
      }
    }
  }

  /// The user said no: iOS asks no second time.
  static func denied() async -> Bool {
    await withCheckedContinuation { c in
      UNUserNotificationCenter.current().getNotificationSettings { @Sendable settings in
        c.resume(returning: settings.authorizationStatus == .denied)
      }
    }
  }

  /// Settings' test: what a reminder looks like on this phone. False when it can't show.
  // @feature:reminders.notifications
  static func test() async -> Bool {
    let center = UNUserNotificationCenter.current()
    let status = await withCheckedContinuation { c in
      center.getNotificationSettings { @Sendable settings in
        c.resume(returning: settings.authorizationStatus)
      }
    }
    var allowed = status != .denied
    if status == .notDetermined {
      allowed = await withCheckedContinuation { c in
        center.requestAuthorization(options: [.alert, .sound]) { @Sendable yes, _ in
          c.resume(returning: yes)
        }
      }
    }
    guard allowed else { return false }
    let content = UNMutableNotificationContent()
    content.title = String(localized: "Test reminder")
    content.body = String(localized: "This is how a reminder looks on this device.")
    content.sound = .default
    return await withCheckedContinuation { c in
      // Again and again: each takes the last one's place.
      center.add(UNNotificationRequest(identifier: "test", content: content, trigger: nil)) {
        @Sendable error in c.resume(returning: error == nil)
      }
    }
  }

  func pending() async -> [String: String] {
    await withCheckedContinuation { c in
      center.getPendingNotificationRequests { @Sendable all in
        c.resume(
          returning: Dictionary(
            all.map { ($0.identifier, $0.content.userInfo["mark"] as? String ?? "") },
            uniquingKeysWith: { $1 }))
      }
    }
  }

  func add(_ request: NoticeRequest) async {
    let content = UNMutableNotificationContent()
    content.title = request.words.title
    content.body = request.words.body
    content.sound = .default
    content.categoryIdentifier = request.kind.rawValue
    var info: [String: Any] = ["mark": request.mark, "members": request.members]
    if let target = request.target, let json = try? JSONEncoder().encode(target) {
      info["target"] = String(decoding: json, as: UTF8.self)
      // A repeating task's reminders stack.
      content.threadIdentifier = target.ids.joined(separator: " ")
    }
    content.userInfo = info
    let trigger: UNNotificationTrigger =
      switch request.fires {
      case .wall(let year, let month, let day, let hour, let minute):
        // No time zone in it: iOS goes by the clock where the phone is then.
        UNCalendarNotificationTrigger(
          dateMatching: DateComponents(
            // Else the user's own calendar, where 2026 can be long ago.
            calendar: Calendar(identifier: .gregorian), year: year, month: month, day: day, hour: hour, minute: minute),
          repeats: false)
      case .instant(let at):
        UNTimeIntervalNotificationTrigger(
          timeInterval: max(1, at / 1000 - Date.now.timeIntervalSince1970), repeats: false)
      }
    let made = UNNotificationRequest(identifier: request.id, content: content, trigger: trigger)
    await withCheckedContinuation { c in
      center.add(made) { @Sendable _ in c.resume() }
    }
  }

  func removePending(_ ids: [String]) { center.removePendingNotificationRequests(withIdentifiers: ids) }

  func delivered() async -> [String: [String]] {
    await withCheckedContinuation { c in
      center.getDeliveredNotifications { @Sendable all in
        c.resume(
          returning: Dictionary(
            all.map(\.request).map { ($0.identifier, $0.content.userInfo["members"] as? [String] ?? []) },
            uniquingKeysWith: { $1 }))
      }
    }
  }

  func removeDelivered(_ ids: [String]) { center.removeDeliveredNotifications(withIdentifiers: ids) }

  func words(_ notice: Notice) -> NoticeWords { Words.notice(notice) }

  /// Ids and times, no titles.
  var told: Set<String> {
    get { Set(UserDefaults.standard.stringArray(forKey: "reminders told") ?? []) }
    set { UserDefaults.standard.set(newValue.sorted(), forKey: "reminders told") }
  }

  /// The buttons, and what the lock screen says instead of the text when previews are hidden.
  private static func category(_ kind: NoticeRequest.Kind) -> UNNotificationCategory {
    let hidden =
      switch kind {
      case .task, .event: String(localized: "Reminder")
      case .routine, .routines: String(localized: "Routine reminder")
      case .nudge: String(localized: "Overdue tasks")
      }
    let buttons = kind.actions.map { action in
      let title =
        switch action {
        case .done: String(localized: "notice.done", defaultValue: "Done")
        case .snooze: String(localized: "Snooze 15 min")
        case .morning: String(localized: "Tomorrow morning")
        case .seen: ""
        }
      return UNNotificationAction(identifier: action.rawValue, title: title)
    }
    return UNNotificationCategory(
      identifier: kind.rawValue, actions: buttons, intentIdentifiers: [],
      hiddenPreviewsBodyPlaceholder: hidden, options: kind.tellsSeen ? .customDismissAction : [])
  }
}

extension Notices: UNUserNotificationCenterDelegate {
  /// Shown with the app open too.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let tapped = response.actionIdentifier
    // A tap on the notification itself only opens the app.
    let action =
      tapped == UNNotificationDismissActionIdentifier ? NoticeAction.seen : NoticeAction(rawValue: tapped)
    let info = response.notification.request.content.userInfo["target"] as? String
    let finished = Finished(call: completionHandler)
    Task { @MainActor in
      if let action, let info,
        let target = try? JSONDecoder().decode(NoticeTarget.self, from: Data(info.utf8))
      {
        await self.session?.act(action, on: target)
      }
      // iOS may stop the app from here on.
      finished.call()
    }
  }

  /// iOS's completion handler, called once and on the main thread.
  private nonisolated struct Finished: @unchecked Sendable { let call: () -> Void }
}
