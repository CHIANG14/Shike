import Foundation
import Security

/// Keychain-backed dual-slot API credential store mirroring Android's ApiConfigStore.
/// Plain API keys never leave Swift and are excluded from backups (`ThisDeviceOnly`).
final class ApiConfigStore {
    enum ConfigError: LocalizedError {
        case invalid(String)
        var errorDescription: String? {
            switch self { case .invalid(let msg): return msg }
        }
    }

    private let defaults = UserDefaults.standard
    private let service = "com.shike.app.apikeys"
    private let chatKeyAccount = "chat_api_key"
    private let visionKeyAccount = "vision_api_key"

    private let kBaseUrl = "shike_base_url"
    private let kModel = "shike_model"
    private let kVisionModel = "shike_vision_model"
    private let kKeyMask = "shike_key_mask"
    private let kVisionSeparate = "shike_vision_separate"
    private let kVisionBaseUrl = "shike_vision_base_url"
    private let kVisionMask = "shike_vision_mask"

    func metaDict() -> [String: Any] {
        let baseUrl = defaults.string(forKey: kBaseUrl) ?? ""
        let model = defaults.string(forKey: kModel) ?? ""
        let vModelRaw = defaults.string(forKey: kVisionModel) ?? ""
        let visionModel = vModelRaw.isEmpty ? model : vModelRaw
        let hasChatKey = readKeychain(account: chatKeyAccount) != nil
        let configured = hasChatKey && !baseUrl.isEmpty && !model.isEmpty

        let visionSeparate = defaults.bool(forKey: kVisionSeparate)
        let visionBaseUrl = defaults.string(forKey: kVisionBaseUrl) ?? ""
        let hasVisionKey = readKeychain(account: visionKeyAccount) != nil
        let visionConfigured = visionSeparate ? (hasVisionKey && !visionBaseUrl.isEmpty && !visionModel.isEmpty) : configured

        return [
            "configured": configured,
            "masked": defaults.string(forKey: kKeyMask) ?? "",
            "baseUrl": baseUrl,
            "model": model,
            "visionModel": visionModel,
            "visionSeparate": visionSeparate,
            "visionBaseUrl": visionBaseUrl,
            "visionMasked": defaults.string(forKey: kVisionMask) ?? "",
            "visionConfigured": visionConfigured
        ]
    }

    func metaJson() -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: metaDict()),
              let str = String(data: data, encoding: .utf8) else { return "{}" }
        return str
    }

    func saveConfig(from dict: [String: Any]) throws -> [String: Any] {
        let baseUrl = try Self.normalizeBaseUrl(dict["baseUrl"] as? String ?? "")
        let model = Self.clean(dict["model"] as? String ?? "", max: 160)
        if model.isEmpty { throw ConfigError.invalid("请填写对话模型名称。") }
        let visionRaw = Self.clean(dict["visionModel"] as? String ?? "", max: 160)
        let visionModel = visionRaw.isEmpty ? model : visionRaw
        let apiKey = (dict["apiKey"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if apiKey.count > 500 { throw ConfigError.invalid("API Key 过长。") }

        let visionSeparate = (dict["visionSeparate"] as? Bool) ?? false
        var visionBaseUrl = ""
        let visionApiKey = (dict["visionApiKey"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if visionSeparate {
            visionBaseUrl = try Self.normalizeBaseUrl(dict["visionBaseUrl"] as? String ?? "")
            if visionRaw.isEmpty { throw ConfigError.invalid("独立识图模式请填写识图模型名称。") }
        }

        if !apiKey.isEmpty {
            try saveKeychain(account: chatKeyAccount, value: apiKey)
            defaults.set(Self.maskKey(apiKey), forKey: kKeyMask)
        } else if readKeychain(account: chatKeyAccount) == nil {
            throw ConfigError.invalid("请填写对话 API Key。")
        }

        if visionSeparate {
            if !visionApiKey.isEmpty {
                try saveKeychain(account: visionKeyAccount, value: visionApiKey)
                defaults.set(Self.maskKey(visionApiKey), forKey: kVisionMask)
            } else if readKeychain(account: visionKeyAccount) == nil {
                throw ConfigError.invalid("独立识图模式请填写识图 API Key。")
            }
        }

        defaults.set(baseUrl, forKey: kBaseUrl)
        defaults.set(model, forKey: kModel)
        defaults.set(visionModel, forKey: kVisionModel)
        defaults.set(visionSeparate, forKey: kVisionSeparate)
        defaults.set(visionBaseUrl, forKey: kVisionBaseUrl)
        return metaDict()
    }

    func clearKeySlot(_ slot: String) -> [String: Any] {
        if slot == "vision" {
            deleteKeychain(account: visionKeyAccount)
            defaults.removeObject(forKey: kVisionMask)
        } else if slot == "all" {
            deleteKeychain(account: chatKeyAccount)
            deleteKeychain(account: visionKeyAccount)
            defaults.removeObject(forKey: kKeyMask)
            defaults.removeObject(forKey: kVisionMask)
        } else {
            deleteKeychain(account: chatKeyAccount)
            defaults.removeObject(forKey: kKeyMask)
        }
        return metaDict()
    }

    func endpoint(for kind: String) -> (baseUrl: String, apiKey: String)? {
        if kind == "vision", defaults.bool(forKey: kVisionSeparate) {
            guard let key = readKeychain(account: visionKeyAccount),
                  let url = defaults.string(forKey: kVisionBaseUrl), !url.isEmpty else { return nil }
            return (url, key)
        }
        guard let key = readKeychain(account: chatKeyAccount),
              let url = defaults.string(forKey: kBaseUrl), !url.isEmpty else { return nil }
        return (url, key)
    }

    func storedKey(forSlot slot: String) -> String? {
        return readKeychain(account: slot == "vision" ? visionKeyAccount : chatKeyAccount)
    }

    static func normalizeBaseUrl(_ raw: String) throws -> String {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { throw ConfigError.invalid("请填写 API 地址，例如 https://api.openai.com/v1") }
        while s.hasSuffix("/") { s.removeLast() }
        if s.lowercased().hasSuffix("/chat/completions") {
            s = String(s.dropLast("/chat/completions".count))
            while s.hasSuffix("/") { s.removeLast() }
        }
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), let host = u.host, !host.isEmpty else {
            throw ConfigError.invalid("API 地址格式不正确，请填写完整的 https:// 地址。")
        }
        if u.user != nil || u.password != nil { throw ConfigError.invalid("API 地址中不要包含用户名或密码。") }
        if u.query != nil || u.fragment != nil { throw ConfigError.invalid("API 地址中不要包含查询参数或 # 片段。") }
        let isLocal = ["localhost", "127.0.0.1"].contains(host.lowercased())
        if scheme != "https" && !(isLocal && scheme == "http") {
            throw ConfigError.invalid("API 地址需使用 HTTPS（本机调试允许 localhost HTTP）。")
        }
        return s
    }

    static func clean(_ raw: String, max: Int) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return String(trimmed.prefix(max))
    }

    private static func maskKey(_ key: String) -> String {
        let suffix = key.count > 4 ? String(key.suffix(4)) : key
        return "••••••••" + suffix
    }

    private func saveKeychain(account: String, value: String) throws {
        guard let data = value.data(using: .utf8) else { throw ConfigError.invalid("无法编码密钥。") }
        deleteKeychain(account: account)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data
        ]
        let status = SecItemAdd(query as CFDictionary, nil)
        if status != errSecSuccess {
            throw ConfigError.invalid("无法安全保存到钥匙串（错误码 \(status)）。")
        }
    }

    private func readKeychain(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func deleteKeychain(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(query as CFDictionary)
    }
}
