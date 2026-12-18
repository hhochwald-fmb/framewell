import SwiftUI

@main
struct FramewellApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        Window("Framewell", id: "main") {
            EditorView(webView: delegate.editor.webView)
                .frame(minWidth: 1000, minHeight: 640)
                .ignoresSafeArea(edges: .bottom)
        }
        .defaultSize(width: 1440, height: 900)
        .commands { EditorCommands(editor: delegate.editor) }
    }
}

struct EditorCommands: Commands {
    let editor: Editor

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Neues Projekt …") { editor.run("new") }.keyboardShortcut("n")
            Divider()
            Button("Screenshots einsetzen …") { editor.run("import") }.keyboardShortcut("i")
            Button("Exportieren …") { editor.run("export") }.keyboardShortcut("e")
            Divider()
            Button("Aus der Web-Version importieren …") { editor.importLibrary() }
        }
        CommandGroup(replacing: .undoRedo) {
            Button("Rückgängig") { editor.run("undo") }.keyboardShortcut("z")
            Button("Wiederholen") { editor.run("redo") }.keyboardShortcut("z", modifiers: [.command, .shift])
        }
        CommandGroup(replacing: .help) {}
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let editor = Editor(store: ProjectStore(root: AppDelegate.libraryURL))

    /// Tests dürfen nie die echte Projektablage anfassen.
    private static var libraryURL: URL {
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil {
            return FileManager.default.temporaryDirectory.appending(path: "FramewellTestHost-\(UUID().uuidString)")
        }
        return URL.applicationSupportDirectory.appending(path: "Framewell")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        editor.load()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    /// Offene Änderungen sichern, bevor die App beendet wird.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        Task {
            let saved = await editor.flush()
            sender.reply(toApplicationShouldTerminate: saved || Self.confirmQuit())
        }
        return .terminateLater
    }

    private static func confirmQuit() -> Bool {
        let alert = NSAlert()
        alert.messageText = "Die letzten Änderungen konnten nicht gesichert werden."
        alert.addButton(withTitle: "Abbrechen")
        alert.addButton(withTitle: "Trotzdem beenden")
        return alert.runModal() == .alertSecondButtonReturn
    }
}
