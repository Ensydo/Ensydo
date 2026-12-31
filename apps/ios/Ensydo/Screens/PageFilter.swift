import EnsydoKit
import SwiftUI

// @feature:views.page-filter
/// Under a page's title: the words its tasks must have, while that's open, and what else it
/// is filtered by.
struct PageFilter: View {
  let offers: ListFilters?
  @Binding var filter: ListFilter
  /// The sheet open.
  @Binding var open: FilterBy?
  @Binding var finding: Bool

  /// It, where there's anything of it.
  static func below(
    _ offers: ListFilters?, _ filter: Binding<ListFilter>, open: Binding<FilterBy?>,
    finding: Binding<Bool>
  ) -> AnyView? {
    guard finding.wrappedValue || offers?.any == true else { return nil }
    return AnyView(PageFilter(offers: offers, filter: filter, open: open, finding: finding))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if finding { Find(filter: $filter, finding: $finding).transition(.opacity) }
      if let offers { FilterChips(offers: offers, filter: $filter, open: $open) }
    }
  }

  private struct Find: View {
    @Binding var filter: ListFilter
    @Binding var finding: Bool
    @State private var words = ""

    var body: some View {
      HeaderField(
        "Filter tasks", icon: .filter, text: $words, id: "page filter", closes: "Close the filter"
      ) {
        filter.find("")
        withAnimation(.snappy) { finding = false }
      }
      .padding(.top, 6)
      .padding(.bottom, 8)
      .task(id: words) { [words] in
        guard words != filter.query else { return }
        // Not a new page for each letter; all tasks are back at once.
        if !words.isEmpty { try? await Task.sleep(for: .milliseconds(150)) }
        if !Task.isCancelled { filter.find(words) }
      }
    }
  }
}

/// How a page is shown, and more that it can do.
struct PageMenu<Model: Viewed>: View {
  let page: Listing<Model>
  @Binding var finding: Bool
  /// Whether it has tasks to select.
  let selects: Bool
  /// Whether they can be filtered.
  var finds = true
  /// A saved filter's own page: its editor, and what leaves the page once it's deleted.
  var edit: (() -> Void)?
  var delete: (() -> Void)?
  @State var viewing = false
  @Environment(Picking.self) private var picking: Picking?

  var body: some View {
    HeldMenu {
      ViewItem(open: $viewing)
      if finds { FindButton(finding: $finding) }
      if let picking, selects { SelectButton(picking: picking) }
      if let edit {
        Button(action: edit) { Label { Text("Edit filter") } icon: { Icon.edit.image() } }
          .accessibilityIdentifier("edit filter")
      }
      if let delete {
        Button(role: .destructive, action: delete) {
          Label { Text("Delete") } icon: { Icon.trash.image() }
        }
        .accessibilityIdentifier("delete filter")
      }
    } label: {
      Tool(.more)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("More")
    .accessibilityIdentifier("page menu")
    .viewCard(of: page, open: $viewing)
    // @feature:keys.layout
    .keys(keys) { act, _ in
      if act == .filter {
        withAnimation(.snappy) { finding = true }
      } else {
        page.isBoard = act == .boardLayout
      }
    }
  }

  private var keys: Set<KeyAct> {
    let layouts: Set<KeyAct> = page.boards == nil ? [] : [.listLayout, .boardLayout]
    return finds ? layouts.union([.filter]) : layouts
  }
}

struct FindButton: View {
  @Binding var finding: Bool

  var body: some View {
    Button { withAnimation(.snappy) { finding = true } } label: {
      Label { Text("Filter tasks") } icon: { Icon.filter.image() }
    }
    .accessibilityIdentifier("find tasks")
  }
}

struct SelectButton: View {
  let picking: Picking

  var body: some View {
    Button { picking.start() } label: {
      Label { Text("Select tasks") } icon: { Icon.completed.image() }
    }
    .accessibilityIdentifier("select tasks")
  }
}
