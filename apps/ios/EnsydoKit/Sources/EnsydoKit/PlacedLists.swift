import EnsydoGlance
import Foundation

/// Works out what the list widgets on the home screen show, while a profile is open: a screen of the
/// core's for each place one is of, and the lists there are to choose from.
// @feature:capture.list-widget
@MainActor
final class PlacedLists {
  private let glancing: Glancing
  private let hub: ScreenHub
  private var store: String?
  /// The store has all there is: it's this device's own, or a sync went through since it opened.
  /// Before that a list that isn't there may only not have come yet, as after a log-in.
  private var whole = false
  /// As iOS last told the app; nil before that.
  private var told: Set<GlancePlace>?
  private var running: [GlancePlace: (screen: ScreenModel<GlanceList>, task: Task<Void, Never>)] =
    [:]
  private var knowing: Task<Void, Never>?
  private var offering: Task<Void, Never>?

  init(_ glancing: Glancing, _ hub: ScreenHub) {
    self.glancing = glancing
    self.hub = hub
  }

  func open(_ store: String, whole: Bool) {
    close()
    (self.store, self.whole) = (store, whole)
    let offers = ScreenModel<GlancePlaces>(.glancePlaces, hub)
    offers.onModel = { [glancing] in glancing.offer($0, of: store) }
    offering = Task { await offers.run() }
    if let told {
      show(told)
    } else {
      knowing = Task {
        let known = await glancing.placed(of: store)
        // Not over what iOS told meanwhile.
        if self.store == store, told == nil { known.forEach(run) }
      }
    }
  }

  func close() {
    store = nil
    knowing?.cancel()
    offering?.cancel()
    (knowing, offering) = (nil, nil)
    for one in running.values { one.task.cancel() }
    running = [:]
  }

  /// Exactly these.
  func show(_ places: Set<GlancePlace>) {
    told = places
    guard let store else { return }
    for (place, one) in running where !places.contains(place) {
      one.task.cancel()
      running[place] = nil
    }
    glancing.only(places, of: store)
    places.forEach(run)
  }

  func add(_ place: GlancePlace) {
    told?.insert(place)
    run(place)
  }

  private func run(_ place: GlancePlace) {
    guard let store, running[place] == nil else { return }
    let screen = ScreenModel<GlanceList>(.glanceList(place), hub)
    screen.onModel = { [glancing] in glancing.show($0, at: place, of: store) }
    screen.onMissing = { [weak self, glancing] in
      glancing.gone(place, of: store, surely: self?.whole == true)
    }
    running[place] = (screen, Task { await screen.run() })
  }

  /// A sync went through: what isn't there now is gone.
  func synced() {
    guard let store, !whole else { return }
    whole = true
    for (place, one) in running {
      Task {
        await one.screen.written()
        if !one.task.isCancelled, case .missing = one.screen.shown {
          glancing.gone(place, of: store, surely: true)
        }
      }
    }
  }

  /// Each has what was sent to the core before, or shows its first.
  func written() async {
    await knowing?.value
    for one in running.values {
      while case .loading = one.screen.shown, !one.task.isCancelled {
        try? await Task.sleep(for: .milliseconds(10))
      }
      if !one.task.isCancelled { await one.screen.written() }
    }
  }
}
