import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var shellVC: WebShellViewController?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let ws = scene as? UIWindowScene else { return }
        let win = UIWindow(windowScene: ws)
        let vc = WebShellViewController()
        shellVC = vc
        win.rootViewController = vc
        win.backgroundColor = UIColor(red: 0.965, green: 0.945, blue: 0.906, alpha: 1)
        win.makeKeyAndVisible()
        window = win

        if let urlCtx = connectionOptions.urlContexts.first {
            handleIncomingURL(urlCtx.url)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        if let urlCtx = URLContexts.first {
            handleIncomingURL(urlCtx.url)
        }
    }

    private func handleIncomingURL(_ url: URL) {
        if url.isFileURL {
            shellVC?.enqueueSharedImageFile(url)
        } else if url.host == "scan" {
            shellVC?.enqueueQuickAction("quick-scan")
        }
    }
}
