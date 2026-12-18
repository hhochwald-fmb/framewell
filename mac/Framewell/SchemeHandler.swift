import WebKit

/// Liefert die Oberfläche und die Daten über `framewell://app/…` an die WebView aus. Es läuft kein Webserver.
@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "framewell"
    private static let policy = "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'"

    private let router: ApiRouter
    private let exporter: Exporter
    private var active: Set<ObjectIdentifier> = []

    init(router: ApiRouter, exporter: Exporter) {
        self.router = router
        self.exporter = exporter
    }

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        guard let request = ApiRequest(task.request) else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let key = ObjectIdentifier(task)
        active.insert(key)
        Task {
            let response: ApiResponse
            if request.method == "POST", request.path.hasPrefix("/api/export/") {
                response = exporter.respond(to: request)
            } else {
                let router = self.router
                response = await Task.detached(priority: .userInitiated) { router.respond(to: request) }.value
            }
            finish(task, key: key, with: response)
        }
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        active.remove(ObjectIdentifier(task))
    }

    /// Nach einem Abbruch darf WebKit keine Antwort mehr bekommen.
    private func finish(_ task: any WKURLSchemeTask, key: ObjectIdentifier, with response: ApiResponse) {
        guard active.remove(key) != nil, let url = task.request.url else { return }
        let headers = [
            "Content-Type": response.type, "Content-Length": String(response.data.count),
            "Cache-Control": "no-store", "Content-Security-Policy": Self.policy
        ]
        guard let http = HTTPURLResponse(url: url, statusCode: response.status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            task.didFailWithError(URLError(.badServerResponse))
            return
        }
        task.didReceive(http)
        task.didReceive(response.data)
        task.didFinish()
    }
}
