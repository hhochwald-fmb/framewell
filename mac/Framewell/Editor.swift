import SwiftUI
import WebKit

struct EditorView: NSViewRepresentable {
    let webView: WKWebView

    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}

/// Verbindet die gemeinsame Oberfläche aus `public/` mit Menüs, Dateidialogen und der lokalen Ablage.
@MainActor
final class Editor: NSObject {
    static let startURL = URL(string: "\(SchemeHandler.scheme)://app/")

    let webView: WKWebView
    private let store: ProjectStore
    private let handler: SchemeHandler
    /// Dateiauswahl, in Tests ersetzbar
    var chooseFiles: (_ multiple: Bool) async -> [URL]? = Editor.askForFiles

    init(store: ProjectStore, exporter: Exporter? = nil) {
        self.store = store
        handler = SchemeHandler(router: ApiRouter(store: store), exporter: exporter ?? Exporter())
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(handler, forURLScheme: SchemeHandler.scheme)
        configuration.websiteDataStore = .nonPersistent()
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        webView.isInspectable = true
        #endif
    }

    func load() {
        store.removeUnusedAssets()
        if let url = Self.startURL { webView.load(URLRequest(url: url)) }
    }

    func run(_ command: String) {
        Task {
            _ = try? await webView.callAsyncJavaScript(
                "window.framewell?.run(name)", arguments: ["name": command], contentWorld: .page)
        }
    }

    /// Sichert offene Änderungen. Ist die Seite nicht geladen, gibt es nichts zu sichern.
    func flush() async -> Bool {
        let script = "return window.framewell ? await window.framewell.flush() : true"
        return (try? await webView.callAsyncJavaScript(script, contentWorld: .page)) as? Bool ?? false
    }

    func importLibrary() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.message = "Wähle den Ordner „data“ der Web-Version."
        panel.prompt = "Importieren"
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        let alert = NSAlert()
        do {
            let count = try store.importLibrary(from: folder)
            alert.messageText = count == 1 ? "1 Projekt importiert." : "\(count) Projekte importiert."
            Task { _ = try? await webView.callAsyncJavaScript("await window.framewell?.reload()", contentWorld: .page) }
        } catch {
            alert.messageText = "Der Import hat nicht geklappt."
            alert.informativeText = error.localizedDescription
        }
        alert.runModal()
    }
}

extension Editor: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.request.url?.scheme == SchemeHandler.scheme ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        load()
    }

    func webView(
        _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo
    ) async -> [URL]? {
        await chooseFiles(parameters.allowsMultipleSelection)
    }

    private static func askForFiles(multiple: Bool) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = multiple
        panel.canChooseDirectories = false
        return panel.runModal() == .OK ? panel.urls : nil
    }
}
