import EnsydoKit
import SwiftUI

/// Under a page's title: which tags it shows. Not there while its tasks have none.
struct TagFilter: View {
  let offers: ListFilters
  @Binding var filter: ListFilter
  @Binding var open: Bool

  /// It, where the page's tasks have tags.
  static func below(_ offers: ListFilters?, _ filter: Binding<ListFilter>, open: Binding<Bool>)
    -> AnyView?
  {
    guard let offers, !offers.tags.isEmpty else { return nil }
    return AnyView(TagFilter(offers: offers, filter: filter, open: open))
  }

  var body: some View {
    if !offers.tags.isEmpty {
      let chosen = offers.chosen
      HStack(spacing: 6) {
        chip(chosen)
        if chosen != nil {
          Button { filter.clear() } label: {
            HStack(spacing: 8) {
              Glyph(.reset, 16)
              Text("Reset").type(Typography.body)
            }
            .foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 10)
            .frame(minHeight: 44)
            .contentShape(.rect)
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("reset filter")
        }
      }
      // The icon under the title's, the shape out to the rows' highlight.
      .padding(.horizontal, 6)
    }
  }

  private func chip(_ chosen: (tag: ListFilters.Tag, more: Int)?) -> some View {
    Button { open = true } label: {
      HStack(spacing: 8) {
        if let chosen {
          Circle().fill(Tints.color(chosen.tag.color)).frame(width: 10, height: 10)
            .frame(width: 16)
        } else {
          Glyph(.tag, 16)
        }
        Text(chosen.map(says) ?? String(localized: "Tags")).type(Typography.body).lineLimit(1)
        Glyph(.chevronDown, 14)
      }
      .foregroundStyle(chosen == nil ? Tone.mutedForeground : Tone.foreground)
      .padding(.horizontal, 10)
      .frame(minHeight: 32)
      .background(chosen == nil ? Color.clear : Tone.accent, in: .capsule)
      // 44 to the finger.
      .padding(.vertical, 6)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("tag filter")
  }

  private func says(_ chosen: (tag: ListFilters.Tag, more: Int)) -> String {
    let name =
      chosen.tag.pick == .without ? String(localized: "Not \(chosen.tag.tag)") : chosen.tag.tag
    return chosen.more > 0 ? "\(name) +\(chosen.more)" : name
  }
}

/// The page's tags to choose from: a tap shows only its tasks, another leaves them out.
struct TagFilterSheet: View {
  let offers: ListFilters?
  @Binding var filter: ListFilter
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          row(String(localized: "All"), on: filter.tags.isEmpty) { filter.clear() }
          ForEach(offers?.tags ?? []) { tag in
            let pick = filter.tags[tag.tag]
            row(tag.tag, color: tag.color, count: tag.count, on: pick == .only, out: pick == .without) {
              filter.tap(tag.tag)
            }
            .accessibilityIdentifier("filter \(tag.tag)")
          }
          Text("Choose again to leave them out")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 12)
            .padding(.top, 8)
        }
        .padding(16)
      }
      .background(Tone.popover)
      .navigationTitle("Tags")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .sensoryFeedback(.selection, trigger: filter)
  }

  private func row(
    _ name: String, color: String? = nil, count: Int? = nil, on: Bool, out: Bool = false,
    tap: @escaping () -> Void
  ) -> some View {
    Button(action: tap) {
      HStack(spacing: 10) {
        if let color {
          Circle().fill(Tints.color(color)).frame(width: 10, height: 10).frame(width: 20)
        }
        Text(name).strikethrough(out)
          .type(on ? Typography.rowSemibold : Typography.row)
          .foregroundStyle(out ? Tone.mutedForeground : Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if let count {
          Text("\(count)").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
        ZStack {
          if on { Glyph(.check, 18).foregroundStyle(Tone.foreground) }
          if out { Glyph(.none, 18).foregroundStyle(Tone.mutedForeground) }
        }
        .frame(width: 18)
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(out ? String(localized: "Not \(name)") : name)
    .accessibilityValue(count.map { "\($0)" } ?? "")
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
