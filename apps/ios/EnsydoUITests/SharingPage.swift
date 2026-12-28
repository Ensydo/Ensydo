import Network
import UIKit
import XCTest

/// A web page with a picture, served to Safari from the test itself.
nonisolated final class SharingPage: Sendable {
  private let listener: NWListener
  private let queue = DispatchQueue(label: "sharing-page")

  /// Its button shares the picture, as pages with pictures do: in the simulator Safari has no menu
  /// for a held one. Its heading then says "Sent", or why not.
  init(title: String, picture: Data) throws {
    let page = Data(
      """
      <!doctype html><html lang="en"><head><meta charset="utf-8"><title>\(title)</title>
      <meta name="viewport" content="width=device-width"></head>
      <body style="font: 20px system-ui; margin: 24px"><h1>\(title)</h1>
      <img src="/leak.png" alt="The leak" style="width: 100%">
      <button id="share" disabled style="font: inherit; margin-top: 24px">Send the picture</button>
      <script type="module">
        const picture = await (await fetch("/leak.png")).blob();
        const file = new File([picture], "leak.png", { type: "image/png" });
        const say = (text) => { document.querySelector("h1").textContent = text; };
        share.onclick = () => navigator.share({ files: [file] }).then(() => say("Sent"), say);
        share.disabled = false;
      </script></body></html>
      """.utf8)
    let here = NWParameters.tcp
    here.requiredInterfaceType = .loopback
    listener = try NWListener(using: here)
    let queue = queue
    listener.newConnectionHandler = { connection in
      connection.start(queue: queue)
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
        let asked = String(decoding: data ?? Data(), as: UTF8.self)
        let isPicture = asked.hasPrefix("GET /leak.png")
        let found = isPicture || asked.hasPrefix("GET / ")
        let body = isPicture ? picture : found ? page : Data()
        let head =
          "HTTP/1.1 \(found ? "200 OK" : "404 Not Found")\r\n"
          + "Content-Type: \(isPicture ? "image/png" : "text/html; charset=utf-8")\r\n"
          + "Content-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        connection.send(
          content: Data(head.utf8) + body, isComplete: true,
          completion: .contentProcessed { _ in connection.cancel() })
      }
    }
  }

  /// Its address, once it's there.
  @MainActor func start() throws -> URL {
    listener.start(queue: queue)
    for _ in 0..<100 where (listener.port?.rawValue ?? 0) == 0 { Thread.sleep(forTimeInterval: 0.1) }
    let port = try XCTUnwrap(listener.port?.rawValue)
    return try XCTUnwrap(URL(string: "http://localhost:\(port)/"))
  }

  func stop() { listener.cancel() }

  /// Something to look at: a tap that drips.
  @MainActor static func leak() -> Data {
    let size = CGSize(width: 600, height: 400)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).pngData { cx in
      UIColor(red: 0.86, green: 0.91, blue: 0.93, alpha: 1).setFill()
      cx.fill(CGRect(origin: .zero, size: size))
      UIColor(red: 0.45, green: 0.52, blue: 0.56, alpha: 1).setFill()
      UIBezierPath(roundedRect: CGRect(x: 120, y: 110, width: 300, height: 50), cornerRadius: 25).fill()
      UIBezierPath(roundedRect: CGRect(x: 370, y: 110, width: 50, height: 110), cornerRadius: 20).fill()
      UIColor(red: 0.2, green: 0.5, blue: 0.75, alpha: 1).setFill()
      UIBezierPath(ovalIn: CGRect(x: 380, y: 250, width: 30, height: 42)).fill()
      UIBezierPath(ovalIn: CGRect(x: 384, y: 325, width: 22, height: 32)).fill()
    }
  }
}
