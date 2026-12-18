import AppKit

/// Schreibt exportierte Bilder in einen Ordner, den die Person auswählt.
@MainActor
final class Exporter {
    private let chooseFolder: () -> URL?
    private let reveal: (URL) -> Void
    private var target: URL?

    init(chooseFolder: @escaping () -> URL? = Exporter.askForFolder, reveal: @escaping (URL) -> Void = Exporter.showInFinder) {
        self.chooseFolder = chooseFolder
        self.reveal = reveal
    }

    func respond(to request: ApiRequest) -> ApiResponse {
        do {
            switch request.path {
            case "/api/export/begin":
                return .json(["ok": try begin(request.body)])
            case "/api/export/file":
                try write(request.body, name: request.name)
            case "/api/export/end":
                if let target { reveal(target) }
                target = nil
            default:
                throw StoreError.notFound
            }
            return .json(["ok": true])
        } catch {
            return .failure(error.localizedDescription, status: 500)
        }
    }

    /// Legt immer einen neuen Unterordner an, damit nichts überschrieben wird.
    private func begin(_ body: Data) throws -> Bool {
        target = nil
        guard let folder = chooseFolder() else { return false }
        let wanted = (try? JSONDecoder().decode([String: String].self, from: body))?["name"] ?? ""
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " _-"))
        let cleaned = String(String.UnicodeScalarView(wanted.unicodeScalars.filter(allowed.contains))).trimmingCharacters(in: .whitespaces)
        let name = cleaned.isEmpty ? "Screenshots" : String(cleaned.prefix(80))
        var candidate = folder.appending(path: name)
        var number = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = folder.appending(path: "\(name) \(number)")
            number += 1
        }
        try FileManager.default.createDirectory(at: candidate, withIntermediateDirectories: true)
        target = candidate
        return true
    }

    private func write(_ data: Data, name: String) throws {
        guard let target, name.wholeMatch(of: /[A-Za-z-]+\/[A-Za-z0-9_-]+\/[0-9]{2}\.png/) != nil else {
            throw StoreError.invalid("Ungültiger Dateiname")
        }
        let file = target.appending(path: name)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file, options: .atomic)
    }

    nonisolated private static func askForFolder() -> URL? {
        MainActor.assumeIsolated {
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.canCreateDirectories = true
            panel.message = "Wo sollen die Screenshots gesichert werden?"
            panel.prompt = "Hier sichern"
            return panel.runModal() == .OK ? panel.url : nil
        }
    }

    nonisolated private static func showInFinder(_ folder: URL) {
        MainActor.assumeIsolated { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
    }
}
