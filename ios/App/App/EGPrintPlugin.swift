import Capacitor
import UIKit
import WebKit

/// Printing for the app (AirPrint, or "Save to Files" as PDF).
///   EGPrint.print()          → prints the current page (its @media print styles apply)
///   EGPrint.print({ html })  → prints a document the page built (attendance sheets, exam papers)
@objc(EGPrintPlugin)
public class EGPrintPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {
    public let identifier = "EGPrintPlugin"
    public let jsName = "EGPrint"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise)
    ]

    private var printView: WKWebView?
    private var pending: CAPPluginCall?

    @objc func print(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let html = call.getString("html"), !html.isEmpty else {
                if let webView = self.bridge?.webView { self.present(webView.viewPrintFormatter(), call: call) }
                else { call.reject("No page to print") }
                return
            }
            let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 794, height: 1123))
            wv.navigationDelegate = self
            self.printView = wv
            self.pending = call
            let base = URL(string: call.getString("baseUrl") ?? "https://register.egyplasma.com/")
            wv.loadHTMLString(html, baseURL: base)
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let call = pending else { return }
        pending = nil
        present(webView.viewPrintFormatter(), call: call)
    }

    private func present(_ formatter: UIPrintFormatter, call: CAPPluginCall) {
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = call.getString("title") ?? "EGYPlasma Staff"
        let pc = UIPrintInteractionController.shared
        pc.printInfo = info
        pc.printFormatter = formatter
        pc.present(animated: true) { _, completed, _ in
            self.printView = nil
            call.resolve(["completed": completed])
        }
    }
}
