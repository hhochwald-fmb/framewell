import Foundation

enum StoreError: LocalizedError {
    case invalid(String), notFound

    var errorDescription: String? {
        switch self {
        case .invalid(let message): message
        case .notFound: "Nicht gefunden"
        }
    }
}

/// Speichert Projekte (JSON) und Bilder als Dateien, im selben Format wie die Web-Version.
struct ProjectStore: Sendable {
    private static let uploads: Set<String> = ["png", "jpg", "webp", "ttf", "otf", "woff", "woff2"]

    let root: URL
    private var projects: URL { root.appending(path: "projects") }
    private var assets: URL { root.appending(path: "assets") }

    static func isProjectID(_ id: String) -> Bool { id.wholeMatch(of: /[0-9a-f-]{36}/) != nil }
    static func isAssetName(_ name: String) -> Bool { name.wholeMatch(of: /[0-9a-f-]{36}\.[a-z0-9]{3,5}/) != nil }

    /// Alle Projekte als JSON-Objekte, zuletzt geänderte zuerst. Unlesbare Dateien bleiben unangetastet liegen.
    func list() throws -> [[String: Any]] {
        try files(in: projects)
            .filter { $0.pathExtension == "json" }
            .compactMap { try? Self.object(Data(contentsOf: $0)) }
            .sorted { ($0["updated"] as? Double ?? 0) > ($1["updated"] as? Double ?? 0) }
    }

    func save(_ id: String, data: Data) throws -> Double {
        guard Self.isProjectID(id), var project = try? Self.object(data), project["id"] as? String == id, project["screens"] is [Any] else {
            throw StoreError.invalid("Ungültiges Projekt")
        }
        let now = (Date.now.timeIntervalSince1970 * 1000).rounded()
        project["updated"] = now
        try write(JSONSerialization.data(withJSONObject: project), to: projects.appending(path: "\(id).json"))
        return now
    }

    func delete(_ id: String) throws {
        guard Self.isProjectID(id) else { throw StoreError.invalid("Ungültige Projekt-ID") }
        let file = projects.appending(path: "\(id).json")
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }

    func addAsset(_ data: Data, originalName: String) throws -> String {
        let ending = (originalName as NSString).pathExtension.lowercased().replacingOccurrences(of: "jpeg", with: "jpg")
        guard Self.uploads.contains(ending) else { throw StoreError.invalid("Nur PNG, JPG, WebP und Schriftdateien") }
        guard !data.isEmpty else { throw StoreError.invalid("Die Datei ist leer.") }
        let name = "\(UUID().uuidString.lowercased()).\(ending)"
        try write(data, to: assets.appending(path: name))
        return name
    }

    func asset(_ name: String) throws -> Data {
        guard Self.isAssetName(name), let data = try? Data(contentsOf: assets.appending(path: name)) else { throw StoreError.notFound }
        return data
    }

    /// Übernimmt Projekte und Bilder aus dem Ordner `data` der Web-Version. Vorhandene Projekte werden nie überschrieben.
    func importLibrary(from folder: URL) throws -> Int {
        let source = ProjectStore(root: folder)
        let found = try source.list().filter { ($0["id"] as? String).map(Self.isProjectID) == true && $0["screens"] is [Any] }
        guard !found.isEmpty else { throw StoreError.invalid("In diesem Ordner sind keine Framewell-Projekte.") }
        for file in try files(in: source.assets) where Self.isAssetName(file.lastPathComponent) {
            let target = assets.appending(path: file.lastPathComponent)
            if !FileManager.default.fileExists(atPath: target.path) { try write(Data(contentsOf: file), to: target) }
        }
        var count = 0
        for var project in found {
            guard let id = project["id"] as? String else { continue }
            let target = projects.appending(path: "\(id).json")
            if FileManager.default.fileExists(atPath: target.path) { continue }
            project["owner"] = nil
            try write(JSONSerialization.data(withJSONObject: project), to: target)
            count += 1
        }
        return count
    }

    /// Entfernt Bilder, die kein Projekt mehr benutzt. Nur beim Start, weil „Rückgängig“ sie sonst noch brauchen kann.
    func removeUnusedAssets() {
        guard let projectFiles = try? files(in: projects), let assetFiles = try? files(in: assets) else { return }
        var used = ""
        for file in projectFiles where file.pathExtension == "json" {
            // Ist ein Projekt nicht lesbar, lieber nichts löschen.
            guard let data = try? Data(contentsOf: file), (try? Self.object(data)) != nil,
                  let text = String(data: data, encoding: .utf8) else { return }
            used += text
        }
        for file in assetFiles where Self.isAssetName(file.lastPathComponent) && !used.contains(file.lastPathComponent) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    private static func object(_ data: Data) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw StoreError.invalid("Ungültiges JSON")
        }
        return object
    }

    private func files(in folder: URL) throws -> [URL] {
        guard FileManager.default.fileExists(atPath: folder.path) else { return [] }
        return try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
    }

    private func write(_ data: Data, to file: URL) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file, options: .atomic)
    }
}
