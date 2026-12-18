import UIKit
import Capacitor

/// Registers the app's own plugins (printing) with the Capacitor bridge.
class EGBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(EGPrintPlugin())
    }
}
