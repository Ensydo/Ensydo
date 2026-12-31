import EnsydoKit
import UIKit
import WebKit

/// Draws diagrams with the Mermaid the web ships, on Android's page for it (`drawing/diagram/`, put
/// there by scripts/drawing.sh), in a web view that is never on screen and loads nothing but the
/// app's own files (`DrawingAssets`). It answers with a picture, so nothing it makes runs here.
// @feature:tasks.description-diagrams
final class DiagramPage: NSObject, DiagramRenderer, WKNavigationDelegate {
  static let diagrams = Diagrams(DiagramPage())

  private static let call = """
    return await new Promise((done) => {
      window.Android = { done: (_, answer) => done(answer) };
      EnsydoDiagram.draw(0, source, JSON.parse(theme), scale);
    });
    """
  /// Sharp enough on every iPhone, and when zoomed a little.
  private static let scale = 3.0

  private var view: WKWebView?
  private var loaded = false
  /// Mermaid takes its colours once: others need a new page.
  private var theme: DiagramTheme?
  private var source = ""
  private var waiting: CheckedContinuation<DiagramAnswer, Never>?
  /// Which drawing it is: a late answer to an earlier one is dropped.
  private var turn = 0
  /// How often the app left the screen: iOS stops its page then, which says nothing about a diagram.
  private var left = 0

  override init() {
    super.init()
    NotificationCenter.default.addObserver(
      self, selector: #selector(leaves), name: UIApplication.didEnterBackgroundNotification, object: nil)
  }

  @objc private func leaves() { left += 1 }

  /// One at a time (`Diagrams`).
  func draw(_ source: String, _ theme: DiagramTheme) async -> DiagramAnswer {
    while UIApplication.shared.applicationState == .background {
      try? await Task.sleep(for: .milliseconds(300))
      if Task.isCancelled { return .away }
    }
    if self.theme != theme { close() }
    (self.source, self.theme) = (source, theme)
    turn += 1
    let mine = turn
    // Making the first one takes a moment of the main thread: not while the card still opens.
    if view == nil { try? await Task.sleep(for: .milliseconds(400)) }
    let before = left
    let limit = Task {
      try await Task.sleep(for: .seconds(30), clock: .suspending)
      guard mine == turn else { return }
      close()
      answer(left == before ? .failed : .away, mine)
    }
    defer { limit.cancel() }
    return await withCheckedContinuation {
      waiting = $0
      if view == nil { open(mine) } else { ask(mine) }
    }
  }

  private func answer(_ answer: DiagramAnswer, _ its: Int) {
    guard its == turn, let waiting else { return }
    self.waiting = nil
    waiting.resume(returning: answer)
  }

  private func close() {
    view?.navigationDelegate = nil
    view?.stopLoading()
    (view, loaded) = (nil, false)
  }

  /// It's gone: whoever waits asks again later.
  private func lost(_ page: WKWebView) {
    guard page === view else { return }
    close()
    answer(.away, turn)
  }

  private func open(_ its: Int) {
    let setup = WKWebViewConfiguration()
    setup.websiteDataStore = .nonPersistent()
    setup.setURLSchemeHandler(DrawingAssets(), forURLScheme: DrawingAssets.scheme)
    setup.dataDetectorTypes = []
    setup.preferences.javaScriptCanOpenWindowsAutomatically = false
    // Mermaid measures its words, so the page has a size.
    let page = WKWebView(frame: .init(x: 0, y: 0, width: 1080, height: 1080), configuration: setup)
    page.navigationDelegate = self
    page.isInspectable = false
    view = page
    Task {
      let rules = try? await WKContentRuleListStore.default().compileContentRuleList(
        forIdentifier: "drawing", encodedContentRuleList: DrawingAssets.rules)
      guard page === view else { return }
      // Without the rule it isn't opened at all.
      guard let rules else { return lost(page) }
      page.configuration.userContentController.add(rules)
      page.load(URLRequest(url: DrawingAssets.diagram))
    }
  }

  private func ask(_ its: Int) {
    // Still loading: `didFinish` asks.
    guard loaded, let view, let theme else { return }
    view.callAsyncJavaScript(
      Self.call, arguments: ["source": source, "theme": theme.json, "scale": Self.scale], in: nil, in: .page
    ) { [weak self] result in
      // What went wrong isn't logged: it could quote the diagram.
      let json = (try? result.get()) as? String
      self?.answer(json.map(DiagramAnswer.init(page:)) ?? .away, its)
    }
  }

  func webView(_ page: WKWebView, didFinish _: WKNavigation!) {
    guard page === view else { return }
    loaded = true
    ask(turn)
  }

  func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    action.navigationType == .other && action.request.url == DrawingAssets.diagram
      && action.targetFrame?.isMainFrame == true ? .allow : .cancel
  }

  func webView(_ page: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError _: any Error) { lost(page) }
  func webView(_ page: WKWebView, didFail _: WKNavigation!, withError _: any Error) { lost(page) }
  func webViewWebContentProcessDidTerminate(_ page: WKWebView) { lost(page) }
}
