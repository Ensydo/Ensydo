import EnsydoKit
import SwiftUI

/// Which routines the page shows (Android's RoutineLayers): only what's relevant today, the kinds,
/// then the categories and the places. A tap shows or hides one, the button at its end solos it;
/// held, it offers to show only that.
// @feature:habits.sidebar
struct RoutineLayersSheet: View {
  @Environment(Session.self) private var session
  /// As the page has them; nil until it does.
  let layers: RoutineLayers?
  @Binding var switches: RoutineSwitches

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 12) {
        Text("Show on the page").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        if let layers { all(layers) }
      }
      .frame(minHeight: ControlSize.control)
      if let layers {
        VStack(spacing: 0) {
          Toggle(isOn: $switches.todayOnly) {
            HStack(spacing: 12) {
              Glyph(.calendarCheck, 20).foregroundStyle(Tone.foreground)
              Text("Relevant today").type(Typography.row).foregroundStyle(Tone.foreground)
            }
          }
          .frame(minHeight: 44)
          .accessibilityIdentifier("relevant today")
          rows(layers.kinds, layers)
        }
        if !layers.categories.isEmpty { group("Categories", layers.categories, layers) }
        if !layers.lists.isEmpty { group("Lists", layers.lists, layers) }
      } else {
        ProgressView().frame(maxWidth: .infinity, minHeight: 240)
      }
    }
    .padding(.horizontal, 20)
    .padding(.top, 16)
    .padding(.bottom, 20)
    .fitted()
  }

  private func act(_ act: RoutineLayers.Act) { session.changeRoutines(act, &switches) }

  @ViewBuilder private func all(_ layers: RoutineLayers) -> some View {
    if layers.hidden > 0 {
      TextAction("Show all") { act(layers.showAll) }
    } else {
      TextAction("Hide all") { act(layers.hideAll) }
    }
  }

  private func group(
    _ title: LocalizedStringKey, _ rows: [RoutineLayers.Row], _ layers: RoutineLayers
  ) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if layers.titled {
        Text(title).type(Typography.listSection).foregroundStyle(Tone.mutedForeground)
          .frame(minHeight: 44)
          .accessibilityAddTraits(.isHeader)
      }
      self.rows(rows, layers)
    }
  }

  private func rows(_ rows: [RoutineLayers.Row], _ layers: RoutineLayers) -> some View {
    ForEach(rows.filter { $0.under.map(switches.folded.contains) != true }) { row in
      LayerRow(
        row: row, folded: switches.folded.contains(row.key),
        showAll: layers.hidden > 0 ? layers.showAll : nil, act: act, fold: { fold(row.key) })
    }
  }

  private func fold(_ key: String) {
    withAnimation(.snappy) {
      if switches.folded.remove(key) == nil { switches.folded.insert(key) }
    }
  }
}

private struct LayerRow: View {
  let row: RoutineLayers.Row
  let folded: Bool
  /// Nil: nothing is hidden.
  let showAll: RoutineLayers.Act?
  let act: (RoutineLayers.Act) -> Void
  let fold: () -> Void

  var body: some View {
    HStack(spacing: 0) {
      shows
      solo
      if row.heading { folds }
    }
    .padding(.leading, row.nested ? 12 : 0)
    // The last button's icon ends where the switches do.
    .padding(.trailing, -13)
  }

  private var name: String {
    if let name = row.name { return Words.name(name) }
    return switch row.mark {
    case .kind(let kind): kind.name
    case .noCategory: String(localized: "No category")
    case .sharedWithMe: String(localized: "Shared with me")
    case .mine: String(localized: "Only me")
    case .people: String(localized: "Shared with people")
    case .area(_, _, let shared, _): String(localized: shared ? "Shared with you" : "Personal")
    case .category, .list, .other: Words.name("")
    }
  }

  private var shows: some View {
    let ink = row.shown ? Tone.foreground : Tone.mutedForeground
    return Button { act(row.toggle) } label: {
      HStack(spacing: 12) {
        mark
        Text(name).type(row.heading ? Typography.rowMedium : Typography.row).foregroundStyle(ink)
          .lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        if !row.shown { Glyph(.hidden, 18).foregroundStyle(ink) }
      }
      .padding(.vertical, 4)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .contextMenu { if row.only != nil || showAll != nil { HeldItems { choices } } }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(name)
    .accessibilityValue(row.shown ? "Shown" : "Hidden")
    .accessibilityAddTraits([.isButton, .isToggle])
    .accessibilityAction { act(row.toggle) }
    .accessibilityActions { choices }
    .accessibilityIdentifier("layer \(row.key)")
  }

  @ViewBuilder private var choices: some View {
    if let only = row.only { Button("Show only this") { act(only) } }
    if let showAll { Button("Show all") { act(showAll) } }
  }

  private var solo: some View {
    Button { act(row.soloing) } label: {
      Glyph(.solo, 18).foregroundStyle(row.soloed ? Tone.primaryText : Tone.subtleForeground)
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("Solo \(name)")
    .accessibilityAddTraits(row.soloed ? .isSelected : [])
    .accessibilityIdentifier("solo \(row.key)")
  }

  private var folds: some View {
    Button(action: fold) {
      Glyph(.chevronDown, 16).foregroundStyle(Tone.mutedForeground)
        .rotationEffect(.degrees(folded ? -90 : 0))
        .frame(width: 44, height: 44).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(folded ? "Unfold \(name)" : "Fold \(name)")
    .accessibilityIdentifier("fold \(row.key)")
  }

  private var mark: some View {
    let quiet = row.shown ? nil : Tone.mutedForeground
    let ink = Tone.mutedForeground
    return Group {
      switch row.mark {
      case .kind(let kind): Glyph(kind.icon, 20).foregroundStyle(quiet ?? kind.color)
      case .category, .noCategory: Glyph(.section, 20).foregroundStyle(ink)
      case .sharedWithMe: Glyph(.sharedIn, 20).foregroundStyle(ink)
      case .mine: Glyph(.lock, 20).foregroundStyle(ink)
      case .people: Glyph(.everyone, 20).foregroundStyle(ink)
      case .list(let icon, let color):
        ListIconView(icon: icon, color: quiet ?? Tone.list(color), size: 20)
      case .area(let icon?, let color, _, legacy: true):
        ListIconView(icon: icon, color: quiet ?? Tone.list(color), size: 20)
      case .area(let icon?, let color, _, legacy: false): AreaMark(icon: icon, color: color)
      case .area(_, _, let shared, _): Glyph(shared ? .people : .area, 20).foregroundStyle(ink)
      case .other: EmptyView()
      }
    }
    .opacity(row.shown ? 1 : 0.4)
    .accessibilityHidden(true)
  }
}
