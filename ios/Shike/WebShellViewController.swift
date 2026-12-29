import UIKit
import WebKit
import UserNotifications

/// Native iOS WKWebView shell with full parity to Android MainActivity:
/// - Injects synchronous-compatible `window.NutriNative` shim at documentStart
/// - Dual-slot Keychain API credentials
/// - Native URLSession HTTP + SSE streaming with abort
/// - Multi-format export via UIDocumentPickerViewController
/// - HealthKit sync & UNUserNotificationCenter gentle reminders
final class WebShellViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, UIDocumentPickerDelegate {
    private var webView: WKWebView!
    private let configStore = ApiConfigStore()
    private let healthKit = HealthKitHelper()
    private var activeStreams: [String: StreamSession] = [:]
    private let streamLock = NSLock()

    private var pendingExportCallbackId: String?
    private var pendingExportTempURL: URL?
    private var pendingSharedImageDataUrl: String?
    private var pendingSharedAction: String?

    override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.965, green: 0.945, blue: 0.906, alpha: 1)

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(LocalAssetSchemeHandler(), forURLScheme: "shike")
        config.allowsInlineMediaPlayback = true
        config.websiteDataStore = .default()

        let ucc = WKUserContentController()
        ucc.add(self, name: "nutriNative")
        ucc.addUserScript(WKUserScript(source: buildBootstrapShim(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = ucc

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.backgroundColor = view.backgroundColor
        webView.scrollView.bounces = false
        webView.customUserAgent = (webView.value(forKey: "userAgent") as? String ?? "") + " ShikeIOS/2.0"
        webView.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        if let startURL = URL(string: "shike://app/index.html") {
            webView.load(URLRequest(url: startURL))
        }
    }

    func enqueueSharedImageFile(_ fileURL: URL) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let data = try? Data(contentsOf: fileURL),
                  let image = UIImage(data: data),
                  let jpeg = image.jpegData(compressionQuality: 0.8) else { return }
            let dataUrl = "data:image/jpeg;base64," + jpeg.base64EncodedString()
            DispatchQueue.main.async {
                self?.pendingSharedImageDataUrl = dataUrl
                self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('shike-shared-incoming'));")
            }
        }
    }

    func enqueueQuickAction(_ action: String) {
        pendingSharedAction = action
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('shike-shared-incoming'));")
    }

    private func buildBootstrapShim() -> String {
        let meta = configStore.metaJson()
        let escapedMeta = (try? JSONSerialization.data(withJSONObject: [meta]).dropFirst().dropLast())
            .flatMap { String(data: Data($0), encoding: .utf8) } ?? "\"{}\""
        return """
        (function () {
          var _metaJson = \(escapedMeta);
          var post = function (method, args) {
            window.webkit.messageHandlers.nutriNative.postMessage({ method: method, args: args });
          };
          window.__shikeSetCachedMeta = function (m) { _metaJson = m; };
          window.NutriNative = {
            getPlatform: function () { return 'ios'; },
            getApiMeta: function () { return _metaJson; },
            saveApiConfig: function (id, cfg) { post('saveApiConfig', [id, cfg]); },
            clearApiKey: function (id) { post('clearApiKeySlot', [id, 'chat']); },
            clearApiKeySlot: function (id, slot) { post('clearApiKeySlot', [id, slot]); },
            testConnection: function (id, cfg) { post('testConnection', [id, cfg]); },
            aiRequest: function (id, kind, body) { post('aiRequest', [id, kind, body]); },
            aiRequestStream: function (streamId, kind, body) { post('aiRequestStream', [streamId, kind, body]); },
            abortStream: function (streamId) { post('abortStream', [streamId]); },
            saveBackup: function (id, json) { post('saveExportFile', [id, json, 'application/json', 'shike-backup.json']); },
            saveExportFile: function (id, content, mime, name) { post('saveExportFile', [id, content, mime, name]); },
            syncHealthData: function (id, days) { post('syncHealthData', [id, days]); },
            updateWidgetData: function (json) { post('updateWidgetData', [json]); },
            setReminders: function (id, cfg) { post('setReminders', [id, cfg]); },
            consumeSharedPayload: function (id) { post('consumeSharedPayload', [id]); },
            openExternal: function (id, url) { post('openExternal', [id, url]); }
          };
        })();
        """
    }

    // MARK: - WKNavigationDelegate
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if url.scheme == "shike" { decisionHandler(.allow); return }
        decisionHandler(.cancel)
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let method = body["method"] as? String,
              let args = body["args"] as? [Any] else { return }

        switch method {
        case "saveApiConfig":
            guard args.count >= 2, let cbId = args[0] as? String, let jsonStr = args[1] as? String else { return }
            handleSaveConfig(cbId: cbId, jsonStr: jsonStr)
        case "clearApiKeySlot":
            guard args.count >= 2, let cbId = args[0] as? String, let slot = args[1] as? String else { return }
            let meta = configStore.clearKeySlot(slot)
            syncCachedMeta()
            deliver(cbId, ["ok": true, "meta": meta])
        case "testConnection":
            guard args.count >= 2, let cbId = args[0] as? String, let jsonStr = args[1] as? String else { return }
            handleTestConnection(cbId: cbId, jsonStr: jsonStr)
        case "aiRequest":
            guard args.count >= 3, let cbId = args[0] as? String, let kind = args[1] as? String, let bodyJson = args[2] as? String else { return }
            handleAiRequest(cbId: cbId, kind: kind, bodyJson: bodyJson)
        case "aiRequestStream":
            guard args.count >= 3, let sid = args[0] as? String, let kind = args[1] as? String, let bodyJson = args[2] as? String else { return }
            handleAiStream(streamId: sid, kind: kind, bodyJson: bodyJson)
        case "abortStream":
            if let sid = args.first as? String { abortStream(sid) }
        case "saveExportFile":
            guard args.count >= 4, let cbId = args[0] as? String, let content = args[1] as? String, let name = args[3] as? String else { return }
            handleExportFile(cbId: cbId, content: content, fileName: name)
        case "syncHealthData":
            guard args.count >= 2, let cbId = args[0] as? String else { return }
            let days = Int(args[1] as? String ?? "7") ?? 7
            healthKit.readRecent(days: days) { [weak self] res in self?.deliver(cbId, res) }
        case "setReminders":
            guard args.count >= 2, let cbId = args[0] as? String, let cfgJson = args[1] as? String else { return }
            handleSetReminders(cbId: cbId, cfgJson: cfgJson)
        case "consumeSharedPayload":
            guard let cbId = args.first as? String else { return }
            var out: [String: Any] = ["ok": true, "hasPayload": false]
            if let img = pendingSharedImageDataUrl {
                pendingSharedImageDataUrl = nil
                out = ["ok": true, "hasPayload": true, "imageDataUrl": img]
            } else if let act = pendingSharedAction {
                pendingSharedAction = nil
                out = ["ok": true, "hasPayload": true, "action": act]
            }
            deliver(cbId, out)
        case "openExternal":
            guard args.count >= 2, let cbId = args[0] as? String, let urlStr = args[1] as? String,
                  let url = URL(string: urlStr), url.scheme?.lowercased() == "https" else { return }
            UIApplication.shared.open(url)
            deliver(cbId, ["ok": true])
        case "updateWidgetData":
            if let json = args.first as? String {
                UserDefaults.standard.set(json, forKey: "shike_widget_snapshot")
            }
        default:
            break
        }
    }

    private func handleSaveConfig(cbId: String, jsonStr: String) {
        guard let data = jsonStr.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            deliver(cbId, ["ok": false, "error": "设置数据格式错误。"])
            return
        }
        do {
            let meta = try configStore.saveConfig(from: dict)
            syncCachedMeta()
            deliver(cbId, ["ok": true, "meta": meta])
        } catch {
            deliver(cbId, ["ok": false, "error": error.localizedDescription])
        }
    }

    private func handleTestConnection(cbId: String, jsonStr: String) {
        guard let data = jsonStr.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            deliver(cbId, ["ok": false, "error": "设置数据格式错误。"])
            return
        }
        let slot = (dict["slot"] as? String) ?? "chat"
        do {
            let baseUrl = try ApiConfigStore.normalizeBaseUrl(dict["baseUrl"] as? String ?? "")
            let supplied = (dict["apiKey"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let key = supplied.isEmpty ? (configStore.storedKey(forSlot: slot) ?? "") : supplied
            if key.isEmpty { deliver(cbId, ["ok": false, "error": "请先填写 API Key。"]); return }
            guard let url = URL(string: baseUrl + "/models") else { deliver(cbId, ["ok": false, "error": "URL 无效"]); return }
            var req = URLRequest(url: url, timeoutInterval: 20)
            req.httpMethod = "GET"
            req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            NoRedirectSession.shared.dataTask(with: req) { [weak self] data, resp, err in
                if let err = err {
                    self?.deliver(cbId, ["ok": false, "status": 0, "code": "NETWORK", "error": err.localizedDescription])
                    return
                }
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                let ok = (200..<300).contains(code)
                var out: [String: Any] = ["ok": ok, "status": code]
                if ok, let d = data,
                   let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                   let arr = obj["data"] as? [Any] {
                    out["modelCount"] = arr.count
                } else if !ok {
                    out["error"] = "服务返回 HTTP \(code)"
                    out["body"] = String(body.prefix(3000))
                }
                self?.deliver(cbId, out)
            }.resume()
        } catch {
            deliver(cbId, ["ok": false, "error": error.localizedDescription])
        }
    }

    private func handleAiRequest(cbId: String, kind: String, bodyJson: String) {
        guard let ep = configStore.endpoint(for: kind) else {
            deliver(cbId, ["ok": false, "status": 0, "code": "NOT_CONFIGURED", "error": "还没有配置 AI 服务，请先填写 API Key。"])
            return
        }
        guard let url = URL(string: ep.baseUrl + "/chat/completions") else {
            deliver(cbId, ["ok": false, "status": 0, "error": "API 地址无效"]); return
        }
        var req = URLRequest(url: url, timeoutInterval: kind == "vision" ? 110 : 80)
        req.httpMethod = "POST"
        req.setValue("Bearer \(ep.apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.httpBody = bodyJson.data(using: .utf8)
        NoRedirectSession.shared.dataTask(with: req) { [weak self] data, resp, err in
            if let err = err {
                let code = (err as NSError).code == NSURLErrorTimedOut ? "TIMEOUT" : "NETWORK"
                self?.deliver(cbId, ["ok": false, "status": 0, "code": code, "error": err.localizedDescription])
                return
            }
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            if (200..<300).contains(status) {
                self?.deliver(cbId, ["ok": true, "status": status, "body": body])
            } else {
                self?.deliver(cbId, ["ok": false, "status": status, "error": "服务返回 HTTP \(status)", "body": String(body.prefix(4000))])
            }
        }.resume()
    }

    private func handleAiStream(streamId: String, kind: String, bodyJson: String) {
        guard let ep = configStore.endpoint(for: kind),
              let url = URL(string: ep.baseUrl + "/chat/completions") else {
            deliverStream(streamId, ["type": "error", "status": 0, "code": "NOT_CONFIGURED", "error": "还没有配置 AI 服务"])
            return
        }
        var req = URLRequest(url: url, timeoutInterval: 100)
        req.httpMethod = "POST"
        req.setValue("Bearer \(ep.apiKey)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream, application/json", forHTTPHeaderField: "Accept")
        req.httpBody = bodyJson.data(using: .utf8)

        let ss = StreamSession(streamId: streamId, onEvent: { [weak self] evt in
            self?.deliverStream(streamId, evt)
        }, onFinish: { [weak self] in
            self?.streamLock.lock()
            self?.activeStreams.removeValue(forKey: streamId)
            self?.streamLock.unlock()
        })
        streamLock.lock()
        activeStreams[streamId] = ss
        streamLock.unlock()
        ss.start(request: req)
    }

    private func abortStream(_ streamId: String) {
        streamLock.lock()
        let ss = activeStreams.removeValue(forKey: streamId)
        streamLock.unlock()
        ss?.abort()
    }

    private func handleExportFile(cbId: String, content: String, fileName: String) {
        let safeName = fileName.replacingOccurrences(of: "/", with: "_")
        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
        do {
            try content.write(to: tempURL, atomically: true, encoding: .utf8)
            pendingExportCallbackId = cbId
            pendingExportTempURL = tempURL
            let picker = UIDocumentPickerViewController(forExporting: [tempURL], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        } catch {
            deliver(cbId, ["ok": false, "error": "生成导出文件失败：\(error.localizedDescription)"])
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let cb = pendingExportCallbackId {
            pendingExportCallbackId = nil
            deliver(cb, ["ok": true, "path": "已保存到「文件」"])
        }
        if let tmp = pendingExportTempURL { try? FileManager.default.removeItem(at: tmp); pendingExportTempURL = nil }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if let cb = pendingExportCallbackId {
            pendingExportCallbackId = nil
            deliver(cb, ["ok": false, "cancelled": true])
        }
        if let tmp = pendingExportTempURL { try? FileManager.default.removeItem(at: tmp); pendingExportTempURL = nil }
    }

    private func handleSetReminders(cbId: String, cfgJson: String) {
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        guard let data = cfgJson.data(using: .utf8),
              let cfg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (cfg["enabled"] as? Bool) == true else {
            deliver(cbId, ["ok": true])
            return
        }
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] granted, _ in
            guard granted else {
                self?.deliver(cbId, ["ok": false, "error": "请在 iOS 设置中允许「食刻」发送通知。"])
                return
            }
            func addDaily(id: String, hhmm: String, title: String, body: String) {
                let parts = hhmm.split(separator: ":").compactMap { Int($0) }
                var dc = DateComponents()
                dc.hour = parts.first ?? 12
                dc.minute = parts.count > 1 ? parts[1] : 0
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body
                content.sound = .default
                let trig = UNCalendarNotificationTrigger(dateMatching: dc, repeats: true)
                center.add(UNNotificationRequest(identifier: id, content: content, trigger: trig))
            }
            addDaily(id: "shike_bf", hhmm: cfg["breakfast"] as? String ?? "08:30", title: "早餐时间到", body: "拍张照片或点常吃模板，1 秒记下早餐。")
            addDaily(id: "shike_ln", hhmm: cfg["lunch"] as? String ?? "12:30", title: "午餐时间到", body: "好好吃饭，顺手记下这一餐吧。")
            addDaily(id: "shike_dn", hhmm: cfg["dinner"] as? String ?? "19:00", title: "晚餐轻记一下", body: "记录今天最后一餐，看看能量和蛋白进度。")
            if (cfg["water"] as? Bool) != false {
                addDaily(id: "shike_wt", hhmm: "15:00", title: "记得喝口水", body: "下午补水时间，点进食刻记录一杯水。")
            }
            self?.deliver(cbId, ["ok": true])
        }
    }

    private func syncCachedMeta() {
        let json = configStore.metaJson()
        guard let wrapped = try? JSONSerialization.data(withJSONObject: [json]),
              let jsArg = String(data: wrapped.dropFirst().dropLast(), encoding: .utf8) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__shikeSetCachedMeta && window.__shikeSetCachedMeta(\(jsArg));")
        }
    }

    private func deliver(_ cbId: String, _ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8),
              let idArg = quoteJs(cbId), let payArg = quoteJs(json) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__nativeResolve && window.__nativeResolve(\(idArg),\(payArg));")
        }
    }

    private func deliverStream(_ streamId: String, _ evt: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: evt),
              let json = String(data: data, encoding: .utf8),
              let idArg = quoteJs(streamId), let payArg = quoteJs(json) else { return }
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript("window.__nativeStreamEvent && window.__nativeStreamEvent(\(idArg),\(payArg));")
        }
    }

    private func quoteJs(_ s: String) -> String? {
        guard let d = try? JSONSerialization.data(withJSONObject: [s]) else { return nil }
        return String(data: d.dropFirst().dropLast(), encoding: .utf8)
    }
}

private final class NoRedirectSession: NSObject, URLSessionTaskDelegate {
    static let shared: URLSession = {
        let delegate = NoRedirectSession()
        return URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
    }()
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class StreamSession: NSObject, URLSessionDataDelegate {
    let streamId: String
    let onEvent: ([String: Any]) -> Void
    let onFinish: () -> Void
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var statusCode = 0
    private var buffer = ""
    private var fullText = ""
    private var fullReasoning = ""
    private var finishReason = ""
    private var aborted = false
    private var errorData = Data()

    init(streamId: String, onEvent: @escaping ([String: Any]) -> Void, onFinish: @escaping () -> Void) {
        self.streamId = streamId
        self.onEvent = onEvent
        self.onFinish = onFinish
    }

    func start(request: URLRequest) {
        let s = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)
        session = s
        let t = s.dataTask(with: request)
        task = t
        t.resume()
    }

    func abort() {
        aborted = true
        task?.cancel()
        session?.invalidateAndCancel()
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        if !(200..<300).contains(statusCode) {
            errorData.append(data)
            return
        }
        guard let chunk = String(data: data, encoding: .utf8) else { return }
        buffer += chunk
        let parts = buffer.components(separatedBy: "\n")
        buffer = parts.last ?? ""
        for line in parts.dropLast() {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard trimmed.hasPrefix("data:") else { continue }
            let payload = String(trimmed.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
            if payload.isEmpty || payload == "[DONE]" { continue }
            guard let d = payload.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                  let choices = obj["choices"] as? [[String: Any]],
                  let c0 = choices.first else { continue }
            if let fr = c0["finish_reason"] as? String, !fr.isEmpty { finishReason = fr }
            let delta = (c0["delta"] as? [String: Any]) ?? (c0["message"] as? [String: Any]) ?? [:]
            let dt = delta["content"] as? String ?? ""
            let dr = delta["reasoning_content"] as? String ?? ""
            if !dt.isEmpty || !dr.isEmpty {
                fullText += dt
                fullReasoning += dr
                onEvent(["type": "delta", "text": dt, "reasoning": dr])
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        defer {
            session.finishTasksAndInvalidate()
            onFinish()
        }
        if aborted {
            onEvent(["type": "done", "status": 200, "text": fullText, "reasoning": fullReasoning, "finishReason": "stop", "aborted": true])
            return
        }
        if let err = error {
            let code = (err as NSError).code == NSURLErrorTimedOut ? "TIMEOUT" : "NETWORK"
            onEvent(["type": "error", "status": statusCode, "code": code, "error": err.localizedDescription])
            return
        }
        if !(200..<300).contains(statusCode) {
            let body = String(data: errorData, encoding: .utf8) ?? ""
            onEvent(["type": "error", "status": statusCode, "error": "服务返回 HTTP \(statusCode)", "body": String(body.prefix(3000))])
            return
        }
        onEvent(["type": "done", "status": statusCode, "text": fullText, "reasoning": fullReasoning, "finishReason": finishReason, "aborted": false])
    }
}
