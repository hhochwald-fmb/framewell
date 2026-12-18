import XCTest
@testable import Framewell

final class ProjectStoreTests: XCTestCase {
    private let id = "11111111-1111-4111-8111-111111111111"
    private var folder = URL.temporaryDirectory

    override func setUpWithError() throws {
        folder = URL.temporaryDirectory.appending(path: "FramewellTests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws { try FileManager.default.removeItem(at: folder) }

    private func project(_ id: String, asset: String = "") -> Data {
        Data(#"{"id":"\#(id)","name":"Test","screens":[{"asset":"\#(asset)"}],"owner":"x"}"#.utf8)
    }

    func testSaveListDelete() throws {
        let store = ProjectStore(root: folder.appending(path: "a"))
        XCTAssertTrue(try store.list().isEmpty)
        XCTAssertGreaterThan(try store.save(id, data: project(id)), 0)
        XCTAssertEqual(try store.list().first?["name"] as? String, "Test")
        XCTAssertThrowsError(try store.save("../../x", data: project("../../x")))
        XCTAssertThrowsError(try store.save(id, data: Data("{}".utf8)))
        try store.delete(id)
        XCTAssertTrue(try store.list().isEmpty)
    }

    func testAssetsAndCleanup() throws {
        let store = ProjectStore(root: folder)
        let used = try store.addAsset(Data("a".utf8), originalName: "Foto.JPEG")
        let unused = try store.addAsset(Data("b".utf8), originalName: "b.png")
        XCTAssertTrue(used.hasSuffix(".jpg"))
        XCTAssertThrowsError(try store.addAsset(Data("x".utf8), originalName: "x.svg"))
        XCTAssertThrowsError(try store.addAsset(Data(), originalName: "leer.png"))
        XCTAssertThrowsError(try store.asset("../projects/x.json"))
        _ = try store.save(id, data: project(id, asset: used))
        let broken = folder.appending(path: "projects/kaputt.json")
        try Data("{".utf8).write(to: broken)
        store.removeUnusedAssets()
        XCTAssertNoThrow(try store.asset(unused), "Bei unlesbaren Projekten wird nichts gelöscht")
        try FileManager.default.removeItem(at: broken)
        store.removeUnusedAssets()
        XCTAssertNoThrow(try store.asset(used))
        XCTAssertThrowsError(try store.asset(unused))
    }

    func testImportKeepsExistingProjects() throws {
        let web = ProjectStore(root: folder.appending(path: "web")), mac = ProjectStore(root: folder.appending(path: "mac"))
        XCTAssertThrowsError(try mac.importLibrary(from: folder))
        let asset = try web.addAsset(Data("bild".utf8), originalName: "a.png")
        _ = try web.save(id, data: project(id, asset: asset))
        XCTAssertEqual(try mac.importLibrary(from: web.root), 1)
        XCTAssertEqual(try mac.asset(asset), Data("bild".utf8))
        XCTAssertNil(try mac.list().first?["owner"])
        XCTAssertEqual(try mac.importLibrary(from: web.root), 0)
    }

    func testRouter() {
        let router = ApiRouter(store: ProjectStore(root: folder))
        XCTAssertEqual(router.respond(to: ApiRequest(method: "GET", path: "/")).type, "text/html; charset=utf-8")
        XCTAssertEqual(router.respond(to: ApiRequest(method: "GET", path: "/../Info.plist")).status, 404)
        XCTAssertEqual(router.respond(to: ApiRequest(method: "GET", path: "/api/admin/users")).status, 404)
        XCTAssertEqual(router.respond(to: ApiRequest(method: "POST", path: "/api/assets", name: "x.svg", body: Data("x".utf8))).status, 422)
    }
}
