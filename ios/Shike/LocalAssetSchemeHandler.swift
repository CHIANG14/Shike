import Foundation
import WebKit

/// Serves bundled offline assets from `www/` over the custom `shike://app/` origin.
/// Sets CORS + UTF-8 JS MIME headers so native ES Modules (`<script type="module">`) load cleanly.
final class LocalAssetSchemeHandler: NSObject, WKURLSchemeHandler {
    private let wwwRoot: URL?

    override init() {
        self.wwwRoot = Bundle.main.url(forResource: "www", withExtension: nil)
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let root = wwwRoot else {
            respond(urlSchemeTask, status: 404, mime: "text/plain", data: Data("Not found".utf8), url: urlSchemeTask.request.url)
            return
        }
        var relPath = url.path
        if relPath.isEmpty || relPath == "/" { relPath = "/index.html" }
        while relPath.hasPrefix("/") { relPath.removeFirst() }
        if relPath.contains("..") || relPath.contains("\\") {
            respond(urlSchemeTask, status: 400, mime: "text/plain", data: Data("Bad request".utf8), url: url)
            return
        }
        let fileURL = root.appendingPathComponent(relPath).standardizedFileURL
        guard fileURL.path.hasPrefix(root.standardizedFileURL.path),
              let data = try? Data(contentsOf: fileURL) else {
            respond(urlSchemeTask, status: 404, mime: "text/plain", data: Data("Not found".utf8), url: url)
            return
        }
        respond(urlSchemeTask, status: 200, mime: Self.mimeType(for: relPath), data: data, url: url)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

    private func respond(_ task: WKURLSchemeTask, status: Int, mime: String, data: Data, url: URL?) {
        let targetURL = url ?? URL(string: "shike://app/index.html")!
        let headers: [String: String] = [
            "Content-Type": mime,
            "Content-Length": "\(data.count)",
            "Cache-Control": "no-cache",
            "Access-Control-Allow-Origin": "*",
            "X-Content-Type-Options": "nosniff"
        ]
        if let response = HTTPURLResponse(url: targetURL, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) {
            task.didReceive(response)
            task.didReceive(data)
            task.didFinish()
        }
    }

    private static func mimeType(for path: String) -> String {
        let lo = path.lowercased()
        if lo.hasSuffix(".html") || lo.hasSuffix(".htm") { return "text/html; charset=utf-8" }
        if lo.hasSuffix(".css") { return "text/css; charset=utf-8" }
        if lo.hasSuffix(".js") || lo.hasSuffix(".mjs") { return "application/javascript; charset=utf-8" }
        if lo.hasSuffix(".json") || lo.hasSuffix(".webmanifest") { return "application/json; charset=utf-8" }
        if lo.hasSuffix(".svg") { return "image/svg+xml; charset=utf-8" }
        if lo.hasSuffix(".webp") { return "image/webp" }
        if lo.hasSuffix(".png") { return "image/png" }
        if lo.hasSuffix(".jpg") || lo.hasSuffix(".jpeg") { return "image/jpeg" }
        return "application/octet-stream"
    }
}
