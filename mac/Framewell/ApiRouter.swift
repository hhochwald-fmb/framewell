import Foundation

struct ApiResponse: Sendable {
    var status = 200
    var type = "application/json; charset=utf-8"
    var data = Data("{}".utf8)

    static func json(_ object: Any, status: Int = 200) -> ApiResponse {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return failure("Interner Fehler", status: 500) }
        return ApiResponse(status: status, data: data)
    }

    static func failure(_ message: String, status: Int) -> ApiResponse {
        ApiResponse(status: status, data: (try? JSONEncoder().encode(["error": message])) ?? Data())
    }
}

struct ApiRequest: Sendable {
    let method: String
    let path: String
    let name: String
    let body: Data

    init(method: String, path: String, name: String = "", body: Data = Data()) {
        self.method = method
        self.path = path
        self.name = name
        self.body = body
    }

    init?(_ request: URLRequest) {
        guard let url = request.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        self.init(method: request.httpMethod ?? "GET", path: parts.path.isEmpty ? "/" : parts.path,
                  name: parts.queryItems?.first { $0.name == "name" }?.value ?? "", body: request.httpBody ?? Data())
    }
}

/// Beantwortet die Anfragen der Oberfläche, die in der Web-Version der Server übernimmt.
struct ApiRouter: Sendable {
    let store: ProjectStore
    var resources: URL? = Bundle.main.resourceURL?.appending(path: "public")

    func respond(to request: ApiRequest) -> ApiResponse {
        do {
            let parts = request.path.split(separator: "/").map(String.init)
            switch (request.method, parts.first, parts.count) {
            case ("GET", "assets", 2):
                return ApiResponse(type: Self.mime(parts[1]), data: try store.asset(parts[1]))
            case (_, "api", _):
                return try api(request, Array(parts.dropFirst()))
            case ("GET", _, _):
                return try resource(request.path)
            default:
                throw StoreError.notFound
            }
        } catch StoreError.notFound {
            return .failure("Nicht gefunden", status: 404)
        } catch let error as StoreError {
            return .failure(error.localizedDescription, status: 422)
        } catch {
            return .failure("Speichern oder Lesen fehlgeschlagen: \(error.localizedDescription)", status: 500)
        }
    }

    private func api(_ request: ApiRequest, _ parts: [String]) throws -> ApiResponse {
        switch (request.method, parts.first, parts.count) {
        case ("GET", "state", 1):
            return .json(["version": "mac", "local": true])
        case ("GET", "projects", 1):
            return .json(try store.list())
        case ("PUT", "projects", 2):
            return .json(["updated": try store.save(parts[1], data: request.body)])
        case ("DELETE", "projects", 2):
            try store.delete(parts[1])
            return .json([String: String]())
        case ("POST", "assets", 1):
            return .json(["id": try store.addAsset(request.body, originalName: request.name)], status: 201)
        default:
            throw StoreError.notFound
        }
    }

    private func resource(_ path: String) throws -> ApiResponse {
        guard let base = resources?.standardizedFileURL else { throw StoreError.notFound }
        let file = base.appending(path: path == "/" ? "index.html" : path).standardizedFileURL
        guard file.path.hasPrefix(base.path + "/"), let data = try? Data(contentsOf: file) else { throw StoreError.notFound }
        return ApiResponse(type: Self.mime(file.lastPathComponent), data: data)
    }

    static func mime(_ name: String) -> String {
        let types = [
            "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
            "png": "image/png", "jpg": "image/jpeg", "webp": "image/webp", "svg": "image/svg+xml",
            "ttf": "font/ttf", "otf": "font/otf", "woff": "font/woff", "woff2": "font/woff2"
        ]
        return types[(name as NSString).pathExtension] ?? "application/octet-stream"
    }
}
