import Foundation
import Testing

@testable import EnsydoKit

/// Saved filters against the real core: made in the editor, changed, described, deleted.
extension SessionTests {
  // @feature:views.saved-filters
  @Test func aFilterIsMadeOfTapsAndShowsItsTasks() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Water the plants #garden !high", from: .list(home))
    await s.add("Mow #garden", from: .list(home))

    let editor = FilterEditor(s)
    editor.start()
    #expect(!editor.canSave && !editor.changed)
    #expect(editor.page?.draft.status == "open")
    editor.name = "  "
    #expect(!editor.canSave)
    editor.name = "Urgent"
    editor.change(.tag("garden"))
    editor.change(.priority(3))
    // Me, not me, and off again.
    editor.change(.assignee("me"))
    #expect(editor.page?.assignees.first?.pick == .only)
    editor.change(.assignee("me"))
    #expect(editor.page?.assignees.first?.pick == .without)
    editor.change(.assignee("me"))
    #expect(editor.page?.assignees.first?.pick == nil)
    editor.change(.icon(.lucide("star")))
    #expect(editor.name == "Urgent" && editor.changed)
    #expect(editor.page?.tags.first?.on == true && editor.page?.asksAll == false)
    let id = try #require(await editor.save())

    let browse = try await screen(s, .browse, as: Browse.self) { !$0.filters.isEmpty }
    #expect(browse.filters.map(\.id) == [id])
    #expect(browse.filters.first?.icon == .lucide("star"))
    let page = try await screen(s, .gathered(.filter(id)), as: Gathered.self)
    #expect(page.name == "Urgent")
    #expect(page.groups.flatMap(\.rows).map(\.title) == ["Water the plants"])
    #expect(s.problem == nil)
  }

  // @feature:views.saved-filters
  // @feature:notes.list-description
  @Test func aFilterIsChangedDescribedDeletedAndTakenBack() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Water the plants !high", from: .list(home))
    await s.add("Mow", from: .list(home))
    let new = FilterEditor(s)
    new.start()
    new.name = "Urgent"
    new.change(.priority(3))
    let id = try #require(await new.save())

    let editor = FilterEditor(s)
    editor.start(id)
    #expect(editor.name == "Urgent" && !editor.changed)
    #expect(editor.page?.draft.priorities == [3])
    editor.name = "All of it"
    editor.change(.priority(3))
    editor.details = "What's **left**"
    #expect(await editor.save() == id)
    let page = try await screen(s, .gathered(.filter(id)), as: Gathered.self) {
      $0.name == "All of it" && $0.description != nil
    }
    #expect(page.groups.flatMap(\.rows).count == 2)
    #expect(page.description == "What's **left**")

    s.trashFilter(id)
    _ = try await screen(s, .browse, as: Browse.self) { $0.filters.isEmpty }
    await until { s.undoable?.kind == "filterDeleted" }
    let toast = try #require(s.undoable)
    #expect(toast.name == "All of it")
    s.undo(toast)
    let browse = try await screen(s, .browse, as: Browse.self) { !$0.filters.isEmpty }
    #expect(browse.filters.map(\.name) == ["All of it"])

    // One that isn't there has no editor.
    let gone = FilterEditor(s)
    gone.start("nothing")
    #expect(gone.missing && !gone.canSave)
    #expect(s.problem == nil)
  }
}
