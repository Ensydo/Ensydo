import EnsydoKit
import SwiftUI
import WebKit

/// The drawing editor's page (`Ensydo/drawing/`, built by scripts/drawing.sh): the web's Excalidraw,
/// and nothing else.
///
/// - It loads from the app's own files alone: every request is answered here, by a file of that
///   folder or refused; the network is off, nothing is stored, and it can't navigate.
/// - It speaks over one message port, handed over by a script in a world of its own, which the
///   page's code can't reach (`Drawing` checks what comes). No keys, no names.
// @feature:attachments.drawing
struct DrawingPage: UIViewRepresentable {
  let drawing: Drawing
  /// Which of its pages this is.
  let page: Int

  func makeCoordinator() -> Coordinator { Coordinator(drawing, page) }

  func makeUIView(context: Context) -> WKWebView {
    let its = context.coordinator
    let setup = WKWebViewConfiguration()
    setup.websiteDataStore = .nonPersistent()
    setup.setURLSchemeHandler(DrawingAssets(), forURLScheme: DrawingAssets.scheme)
    setup.dataDetectorTypes = []
    setup.preferences.javaScriptCanOpenWindowsAutomatically = false
    setup.userContentController.addUserScript(
      WKUserScript(
        source: Coordinator.port, injectionTime: .atDocumentStart, forMainFrameOnly: true,
        in: Coordinator.world))
    setup.userContentController.add(its, contentWorld: Coordinator.world, name: "drawing")
    let view = WKWebView(frame: .zero, configuration: setup)
    view.navigationDelegate = its
    view.uiDelegate = its
    view.allowsLinkPreview = false
    view.allowsBackForwardNavigationGestures = false
    view.isInspectable = false
    // The page zooms and moves its canvas itself.
    view.scrollView.isScrollEnabled = false
    view.scrollView.contentInsetAdjustmentBehavior = .never
    // Nothing white before the page is there.
    view.isOpaque = false
    view.backgroundColor = .clear
    DrawLog.say("memory free \(DrawLog.free) MB")
    DrawLog.say("made")
    DrawLog.view = view
    its.open(view)
    return view
  }

  func updateUIView(_: WKWebView, context: Context) {}

  static func dismantleUIView(_ view: WKWebView, coordinator its: Coordinator) {
    its.closed = true
    view.stopLoading()
    view.configuration.userContentController.removeAllScriptMessageHandlers()
    view.navigationDelegate = nil
    view.uiDelegate = nil
  }

  final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    static let world = WKContentWorld.world(name: "ensydo")
    /// The page takes the first port it's handed, once its own script runs.
    static let port = """
      addEventListener('load', () => {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = (e) => {
          if (typeof e.data === 'string') webkit.messageHandlers.drawing.postMessage(e.data);
        };
        globalThis.tell = (text) => port1.postMessage(text);
        postMessage('', '/', [port2]);
      }, { once: true });
      """

    private let drawing: Drawing
    private let page: Int
    var closed = false

    init(_ drawing: Drawing, _ page: Int) {
      self.drawing = drawing
      self.page = page
    }

    /// The page, once iOS has the rule that it asks for nothing outside.
    func open(_ view: WKWebView) {
      drawing.connect(page) { [weak view] text in
        DrawLog.say("told \(text.prefix(14))")
        view?.callAsyncJavaScript(
          "tell(text)", arguments: ["text": text], in: nil, in: Self.world, completionHandler: nil)
      }
      Task { [weak view] in
        let rules = try? await WKContentRuleListStore.default().compileContentRuleList(
          forIdentifier: "drawing", encodedContentRuleList: DrawingAssets.rules)
        guard !closed, let view else { return }
        // Without the rule it isn't opened at all.
        guard let rules else { return drawing.fail(page) }
        view.configuration.userContentController.add(rules)
        view.load(URLRequest(url: DrawingAssets.index))
        DrawLog.say("loads")
        DrawLog.watch(view) { [weak self] in self?.closed == false && self?.drawing.stage == .loading }
      }
    }

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) {
      guard !closed, message.frameInfo.isMainFrame, let text = message.body as? String else { return }
      DrawLog.say("heard \(text.prefix(13))")
      if text.contains("\"opened\""), let view = message.webView { DrawLog.frames(view) }
      drawing.heard(text, from: page)
    }

    // Nowhere to go: a link in a drawing doesn't open.
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
      action.navigationType == .other && action.request.url == DrawingAssets.index
        && action.targetFrame?.isMainFrame == true ? .allow : .cancel
    }

    func webView(
      _: WKWebView, createWebViewWith _: WKWebViewConfiguration, for _: WKNavigationAction,
      windowFeatures _: WKWindowFeatures
    ) -> WKWebView? { nil }

    func webView(
      _: WKWebView, decideMediaCapturePermissionsFor _: WKSecurityOrigin,
      initiatedBy _: WKFrameInfo, type _: WKMediaCaptureType
    ) async -> WKPermissionDecision { .deny }

    func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError _: any Error) {
      if !closed { drawing.fail(page) }
    }
    func webView(_: WKWebView, didFail _: WKNavigation!, withError _: any Error) {
      if !closed { drawing.fail(page) }
    }

    // Its process died (memory, a crash): the app goes on, with a new page.
    func webViewWebContentProcessDidTerminate(_: WKWebView) {
      DrawLog.say("its process ended")
      if !closed { drawing.lost(page) }
    }
  }
}

/// The page's own files, on an address that only the app has.
private final class DrawingAssets: NSObject, WKURLSchemeHandler {
  static let scheme = "ensydo-drawing"
  static let index = URL(string: "ensydo-drawing://page/index.html")!
  /// Everything is blocked but the page's files and the pictures in the drawing itself.
  static let rules = """
    [
      { "trigger": { "url-filter": ".*" }, "action": { "type": "block" } },
      { "trigger": { "url-filter": "^ensydo-drawing://page/" }, "action": { "type": "ignore-previous-rules" } },
      { "trigger": { "url-filter": "^data:" }, "action": { "type": "ignore-previous-rules" } },
      { "trigger": { "url-filter": "^blob:" }, "action": { "type": "ignore-previous-rules" } }
    ]
    """
  private static let types = [
    "html": "text/html", "js": "text/javascript", "css": "text/css", "woff2": "font/woff2",
  ]

  func webView(_: WKWebView, start task: any WKURLSchemeTask) {
    let request = task.request
    guard let url = request.url, request.httpMethod == "GET", let (file, type) = Self.file(url),
      let data = try? Data(contentsOf: file, options: .mappedIfSafe)
    else { return answer(task, 404, "text/plain", Data()) }
    answer(task, 200, type, data)
  }

  func webView(_: WKWebView, stop _: any WKURLSchemeTask) {}

  /// No name begins with a dot, so there's no way out of the folder.
  private static func file(_ url: URL) -> (URL, String)? {
    let path = url.path(percentEncoded: true)
    guard url.scheme == scheme, url.host() == "page", url.port == nil, url.user() == nil,
      path.wholeMatch(of: /(?:\/[A-Za-z0-9_@-][A-Za-z0-9._@-]*)+/) != nil,
      let type = types[(path as NSString).pathExtension],
      let folder = Bundle.main.url(forResource: "drawing", withExtension: nil)
    else { return nil }
    return (folder.appending(path: String(path.dropFirst())), type)
  }

  private func answer(_ task: any WKURLSchemeTask, _ status: Int, _ type: String, _ data: Data) {
    guard let url = task.request.url,
      let head = HTTPURLResponse(
        url: url, statusCode: status, httpVersion: "HTTP/1.1",
        headerFields: [
          "content-type": type + "; charset=utf-8", "content-length": "\(data.count)",
          "x-content-type-options": "nosniff", "cache-control": "no-store",
        ])
    else { return task.didFailWithError(URLError(.badURL)) }
    task.didReceive(head)
    task.didReceive(data)
    task.didFinish()
  }
}

/// TRIAL, never to land: what the page says and when, and what it waits for when it doesn't open.
enum DrawLog {
  private static var lines: [String] = []
  static weak var view: WKWebView?
  /// The Mac's, which the simulator's processes share.
  static var free: Int {
    var about = vm_statistics64()
    var size = mach_msg_type_number_t(
      MemoryLayout<vm_statistics64>.stride / MemoryLayout<integer_t>.stride)
    let done = withUnsafeMutablePointer(to: &about) {
      $0.withMemoryRebound(to: integer_t.self, capacity: Int(size)) {
        host_statistics64(mach_host_self(), HOST_VM_INFO64, $0, &size)
      }
    }
    return done == KERN_SUCCESS ? Int(about.free_count + about.inactive_count) * 16384 / 1_048_576 : -1
  }
  /// Whether anything from the web view up is hidden from being read out.
  static func cover(_ up: Bool) {
    var hidden: [String] = []
    var one: UIView? = view
    while let now = one {
      if now.accessibilityElementsHidden { hidden.append(String(describing: Swift.type(of: now)).prefix(30).description) }
      one = now.superview
    }
    say("cover \(up ? "up" : "gone"), hidden by \(hidden)")
  }
  static func say(_ what: String) {
    lines.append(String(format: "%.2f ", CACurrentMediaTime()) + what)
    try? lines.joined(separator: "\n").write(
      toFile: "/tmp/ensydo-drawing.txt", atomically: true, encoding: .utf8)
  }

  /// How long after it said that it's open the page gets a frame, which it waited for until now.
  static func frames(_ view: WKWebView) {
    let from = CACurrentMediaTime()
    view.callAsyncJavaScript(
      "return await new Promise((r) => requestAnimationFrame(() => r('come')))", arguments: [:],
      in: nil, in: .page
    ) { _ in say(String(format: "FRAME after %.2f s", CACurrentMediaTime() - from)) }
  }

  static func watch(_ view: WKWebView, _ loading: @escaping @MainActor () -> Bool) {
    Task { [weak view] in
      try? await Task.sleep(for: .seconds(12))
      var turn = 0
      while loading(), let view, turn < 3 {
        turn += 1
        say("STUCK \(turn): memory free \(free) MB, window \(view.window != nil), active \(UIApplication.shared.applicationState == .active), frame \(view.frame.width)x\(view.frame.height)")
        view.evaluateJavaScript(state) { answer, error in
          say("STUCK state: \(answer ?? "none") \(error == nil ? "" : "error")")
        }
        view.callAsyncJavaScript(frame, arguments: [:], in: nil, in: .page) { answer in
          if case .success(let what) = answer { say("STUCK frames: \(what)") } else { say("STUCK frames: error") }
        }
        try? await Task.sleep(for: .seconds(5))
      }
    }
  }

  private static let state = """
    JSON.stringify({ doc: document.readyState, seen: document.visibilityState, focus: document.hasFocus(),
      api: !!globalThis.drawingApi, loading: globalThis.drawingApi?.getAppState().isLoading,
      fonts: document.fonts.status, canvases: document.querySelectorAll('canvas').length,
      text: document.body.innerText.slice(0, 60) })
    """
  private static let frame = """
    return await Promise.race([new Promise((r) => requestAnimationFrame(() => r('come'))),
      new Promise((r) => setTimeout(() => r('none in 2 s'), 2000))]);
    """
}
