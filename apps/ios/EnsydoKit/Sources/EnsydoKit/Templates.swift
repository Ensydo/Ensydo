import Foundation

/// Settings › Templates: what new lists can be made from.
public struct Templates: Hashable, Sendable, Decodable {
  public struct Template: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    /// As stored: empty for one without a name.
    public let name: String
    public let icon: ListIcon
    /// None: the usual icon.
    public let storedIcon: String?
    public let color: String?
    /// How many tasks a list made from it gets, subtasks apart.
    public let tasks: Int
  }
  public let templates: [Template]
}

// @feature:settings.templates
extension Session {
  public func renameTemplate(_ id: String, to name: String) {
    send("lists", "renameTemplate", ["id": .string(id), "name": .string(name)])
  }
  public func deleteTemplate(_ id: String) { send("lists", "deleteTemplate", ["id": .string(id)]) }

  /// A new list with the template's name and look; its dates moved to today. Its id.
  // @feature:tasks.templates
  public func createList(from template: Templates.Template) async -> String? {
    await createList("", icon: template.storedIcon, color: template.color, template: template.id)
  }
}
