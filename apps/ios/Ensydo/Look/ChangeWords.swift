import EnsydoKit
import SwiftUI

// What changed in a list, in words (Android's strings `history_*`).

extension Words {
  /// Who a task is assigned to.
  static func assigned(_ who: Assignee) -> String {
    if who.you { return String(localized: "Assigned to you") }
    return String(localized: "Assigned to \(who.name.isEmpty ? String(localized: "Someone") : who.name)")
  }

  /// "2 hours ago"; nil: just now.
  static func ago(_ ago: SearchResults.Ago?) -> String {
    guard let ago else { return String(localized: "just now") }
    let past =
      switch ago.unit {
      case .day: DateComponents(day: -ago.count)
      case .hour: DateComponents(hour: -ago.count)
      case .minute: DateComponents(minute: -ago.count)
      }
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = Formats.shared.locale
    return formatter.localizedString(from: past)
  }

  /// "Completed, moved to Home ×2".
  static func said(_ says: [Updates.Said]) -> String {
    says.enumerated().map { at, one in
      let words = said(one)
      // Within a sentence English goes on in small letters; German's participles do too, but its
      // nouns don't, so there each stays as it is.
      let small = at > 0 && Formats.shared.locale.language.languageCode == .english
      let start = small ? words.prefix(1).lowercased() + words.dropFirst() : words
      return one.count > 1 ? "\(start) ×\(one.count)" : start
    }
    .joined(separator: ", ")
  }

  private static func said(_ one: Updates.Said) -> String {
    let area = one.area == true
    switch one.said {
    case "created": return String(localized: "Created")
    case "completed": return String(localized: "Completed")
    case "cancelled": return String(localized: "history.wontdo")
    case "reopened": return String(localized: "Reopened")
    case "deleted": return String(localized: "Moved to the trash")
    case "restored": return String(localized: "Restored from the trash")
    case "movedTo": return String(localized: "history.movedTo \(list(one))")
    case "movedFrom": return String(localized: "Moved here from \(list(one))")
    case "commented": return String(localized: "Commented")
    case "unassigned": return String(localized: "Unassigned")
    case "assignedYou": return String(localized: "Assigned to you")
    case "assigned": return String(localized: "Assigned to \(one.name ?? String(localized: "Someone"))")
    case "renamed": return String(localized: "Renamed")
    case "setBody": return String(localized: "Description edited")
    case "setDue": return String(localized: "Date changed")
    case "setDeadline": return String(localized: "Deadline changed")
    case "setPriority": return String(localized: "Priority changed")
    case "setTags": return String(localized: "Tags changed")
    case "setRepeat": return String(localized: "Repeat changed")
    case "setSection": return String(localized: "Section changed")
    case "sectionMoved": return String(localized: "Moved from \(section(one.from)) → \(section(one.to))")
    case "setParent": return String(localized: "Parent task changed")
    case "toNote": return String(localized: "Turned into a note")
    case "toTask": return String(localized: "Turned into a task")
    case "toSomeday": return String(localized: "Put off to Someday")
    case "fromSomeday": return String(localized: "Taken out of Someday")
    case "setChecklist": return String(localized: "Checklist changed")
    case "setAttachments": return String(localized: "Attachments changed")
    case "listCreated": return area ? String(localized: "Area created") : String(localized: "List created")
    case "listDeleted":
      return area
        ? String(localized: "Area moved to the trash") : String(localized: "List moved to the trash")
    case "listRestored":
      return area
        ? String(localized: "Area restored from the trash")
        : String(localized: "List restored from the trash")
    case "listArchived": return area ? String(localized: "Area archived") : String(localized: "List archived")
    case "listUnarchived":
      return area
        ? String(localized: "Area taken out of the archive")
        : String(localized: "List taken out of the archive")
    case "listRenamed": return area ? String(localized: "Area renamed") : String(localized: "List renamed")
    default: return String(localized: "Changed")
    }
  }

  private static func list(_ one: Updates.Said) -> String {
    if one.inbox == true { return String(localized: "Inbox") }
    return one.list ?? String(localized: "another list")
  }

  private static func section(_ section: Updates.Section?) -> String {
    switch section?.is {
    case .named: section?.name ?? ""
    case .gone: String(localized: "a deleted section")
    default: String(localized: "No section")
    }
  }

  /// The values that changed: "Today → Friday".
  static func detail(_ detail: Updates.Detail?) -> String? {
    let none = String(localized: "none")
    switch detail {
    case .names(let old, let new): return String(localized: "“\(old)” → “\(new)”")
    case .dates(let old, let new): return "\(old.map(due) ?? none) → \(new.map(due) ?? none)"
    case .priorities(let old, let new): return "\(priority(old)) → \(priority(new))"
    case .tags(let text): return text
    case .noRepeat: return none
    case .other, nil: return nil
    }
  }
}
