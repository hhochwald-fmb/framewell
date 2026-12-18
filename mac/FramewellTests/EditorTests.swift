import WebKit
import XCTest
@testable import Framewell

/// Bedient die echte Oberfläche in der WebView: Projekt anlegen, Screenshots einsetzen, exportieren.
@MainActor
final class EditorTests: XCTestCase {
    private func js(_ editor: Editor, _ function: String) async throws -> Any? {
        let file = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "EditorTests", withExtension: "js"))
        let source = try String(contentsOf: file, encoding: .utf8)
        do {
            return try await editor.webView.callAsyncJavaScript(source + "\nreturn await \(function)()", contentWorld: .page)
        } catch {
            let message = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error
            XCTFail("JavaScript: \(message)")
            throw error
        }
    }

    private func attach(_ editor: Editor, name: String) async throws {
        let image = try await editor.webView.takeSnapshot(configuration: nil)
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func show(_ editor: Editor) async throws -> NSWindow {
        let frame = NSRect(x: 0, y: 0, width: 1400, height: 860)
        let window = NSWindow(contentRect: frame, styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = editor.webView
        window.orderFrontRegardless()
        editor.load()
        while editor.webView.isLoading { try await Task.sleep(for: .milliseconds(20)) }
        return window
    }

    /// Während der Dateidialog offen ist, darf WebKit das Auswahlfeld nicht wegräumen.
    func testEveryChosenFileArrives() async throws {
        let folder = URL.temporaryDirectory.appending(path: "FramewellTests-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let editor = Editor(store: ProjectStore(root: folder))
        let window = try await show(editor)
        defer { window.close() }
        _ = try await js(editor, "createProject")
        let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: 117, pixelsHigh: 253, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
            isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        let file = folder.appending(path: "bild.png")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try XCTUnwrap(bitmap?.representation(using: .png, properties: [:])).write(to: file)
        var opened = 0
        editor.chooseFiles = { [weak self] _ in
            opened += 1
            _ = try? await self?.js(editor, "useMemory")
            return [file]
        }
        for number in 1...5 {
            _ = try await js(editor, "selectNextDevice")
            _ = try await js(editor, "pressChoose")
            let filled = try await js(editor, "filledDevices") as? Int
            XCTAssertEqual(opened, number)
            XCTAssertEqual(filled, number, "Bild \(number) ist nicht angekommen")
        }
    }

    func testCreateImportExport() async throws {
        let folder = URL.temporaryDirectory.appending(path: "FramewellTests-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let target = folder.appending(path: "export")
        var revealed: URL?
        let exporter = Exporter(chooseFolder: { target }, reveal: { revealed = $0 })
        let editor = Editor(store: ProjectStore(root: folder), exporter: exporter)
        let window = try await show(editor)
        defer { window.close() }

        let start = try await js(editor, "createProject") as? String
        XCTAssertFalse(try XCTUnwrap(start).contains("Abmelden"))

        _ = try await js(editor, "insertScreenshots")
        try await attach(editor, name: "Editor")
        let saved = await editor.flush()
        XCTAssertTrue(saved)

        _ = try await js(editor, "exportImages")
        XCTAssertEqual(revealed?.lastPathComponent, "Meine AppTest")
        let first = target.appending(path: "Meine AppTest/de-DE/iphone-medium_1206x2622/01.png")
        let image = try XCTUnwrap(NSBitmapImageRep(data: Data(contentsOf: first)))
        XCTAssertEqual([image.pixelsWide, image.pixelsHigh], [1206, 2622])
        XCTAssertFalse(image.hasAlpha)
        let attachment = XCTAttachment(contentsOfFile: first)
        attachment.name = "Export"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
