import Foundation
import UIKit
import SwiftUI
import Capacitor
import FamilyControls
import ManagedSettings

class AppSelectionModel: ObservableObject {
    @Published var selection = FamilyActivitySelection()
}

struct AppActivityPickerView: View {
    @ObservedObject var model: AppSelectionModel
    var onDone: (FamilyActivitySelection) -> Void

    @State private var showConfirmation = false

    private var totalSelected: Int {
        model.selection.applicationTokens.count +
        model.selection.categoryTokens.count +
        model.selection.webDomainTokens.count
    }

    var body: some View {
        NavigationView {
            FamilyActivityPicker(selection: $model.selection)
                .navigationTitle("Select Apps to Block")
                .navigationBarItems(trailing: Button("Next") {
                    if totalSelected > 0 {
                        showConfirmation = true
                    } else {
                        onDone(model.selection)
                    }
                })
        }
        .sheet(isPresented: $showConfirmation) {
            LockConfirmationSheet(
                appCount: model.selection.applicationTokens.count,
                categoryCount: model.selection.categoryTokens.count,
                domainCount: model.selection.webDomainTokens.count,
                onConfirm: {
                    showConfirmation = false
                    onDone(model.selection)
                },
                onCancel: {
                    showConfirmation = false
                }
            )
            .preferredColorScheme(.dark)
        }
    }
}

struct LockConfirmationSheet: View {
    let appCount: Int
    let categoryCount: Int
    let domainCount: Int
    var onConfirm: () -> Void
    var onCancel: () -> Void

    var body: some View {
        ZStack {
            Color(red: 7/255, green: 7/255, blue: 8/255) // #070708
                .ignoresSafeArea()

            VStack(spacing: 24) {
                Spacer()

                Text("LOCK SELECTION?")
                    .font(.system(size: 28, weight: .bold))
                    .foregroundColor(.white)

                VStack(spacing: 8) {
                    Text("You are about to add:")
                        .font(.subheadline)
                        .foregroundColor(.gray)

                    Text(selectionSummary)
                        .font(.headline)
                        .foregroundColor(Color(red: 249/255, green: 115/255, blue: 22/255)) // #F97316
                }

                Text("This is an add-only commitment. Once locked, these apps cannot be removed or unblocked without going through your full unlock friction.")
                    .font(.callout)
                    .foregroundColor(.white.opacity(0.8))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 28)

                Spacer()

                VStack(spacing: 12) {
                    Button(action: onConfirm) {
                        Text("Confirm & Lock")
                            .font(.headline)
                            .foregroundColor(.black)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                            .background(Color(red: 249/255, green: 115/255, blue: 22/255))
                            .cornerRadius(12)
                    }

                    Button(action: onCancel) {
                        Text("Go Back & Edit")
                            .font(.subheadline)
                            .foregroundColor(.gray)
                            .padding(.vertical, 8)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 32)
            }
        }
    }

    private var selectionSummary: String {
        var parts: [String] = []
        if appCount > 0 { parts.append("\(appCount) app\(appCount == 1 ? "" : "s")") }
        if categoryCount > 0 { parts.append("\(categoryCount) categor\(categoryCount == 1 ? "y" : "ies")") }
        if domainCount > 0 { parts.append("\(domainCount) website\(domainCount == 1 ? "" : "s")") }
        return parts.joined(separator: " • ")
    }
}

@objc(WebBlockerPlugin)
public class WebBlockerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WebBlockerPlugin"
    public let jsName = "WebBlockerPlugin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestAuthorization", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkAuthorization", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "block", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activateShield", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deactivateShield", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "showAppPicker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activateAppShield", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deactivateAppShield", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkAppSelection", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isShieldActive", returnType: CAPPluginReturnPromise)
    ]

    private let store = ManagedSettingsStore()
    private static let appSelectionKeyPrefix = "webblocker_app_selection_"
    private static let fallbackKey = "webblocker_app_selection_guest"

    private static func selectionKey(for userId: String?) -> String {
        guard let userId = userId, !userId.isEmpty else { return fallbackKey }
        return appSelectionKeyPrefix + userId
    }

    @objc func requestAuthorization(_ call: CAPPluginCall) {
        if #available(iOS 16.0, *) {
            Task {
                do {
                    try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
                    call.resolve(["status": "authorized"])
                } catch {
                    call.resolve([
                        "status": "denied",
                        "error": error.localizedDescription
                    ])
                }
            }
        } else {
            call.resolve(["status": "unsupported"])
        }
    }

    @objc func checkAuthorization(_ call: CAPPluginCall) {
        if #available(iOS 16.0, *) {
            let status: String
            switch AuthorizationCenter.shared.authorizationStatus {
            case .approved:
                status = "authorized"
            case .denied:
                status = "denied"
            case .notDetermined:
                status = "notDetermined"
            @unknown default:
                status = "notDetermined"
            }
            call.resolve([
                "status": status,
                "familyControls": status == "authorized"
            ])
        } else {
            call.resolve(["status": "unsupported", "familyControls": false])
        }
    }

    private func applyShield(enabled: Bool, call: CAPPluginCall) {
        if #available(iOS 16.0, *) {
            if enabled {
                store.webContent.blockedByFilter = .auto([], except: [])
                call.resolve(["active": true, "status": "blocked"])
            } else {
                store.webContent.blockedByFilter = nil
                call.resolve(["active": false, "status": "unblocked"])
            }
        } else {
            call.reject("Screen Time APIs require iOS 16.0 or later")
        }
    }

    @objc func block(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        applyShield(enabled: enabled, call: call)
    }

    @objc func activateShield(_ call: CAPPluginCall) {
        applyShield(enabled: true, call: call)
    }

    @objc func deactivateShield(_ call: CAPPluginCall) {
        applyShield(enabled: false, call: call)
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url, options: [:]) { success in
                    call.resolve(["opened": success])
                }
            } else {
                call.reject("Unable to open device settings application")
            }
        }
    }

    // MARK: - App Blocking

    @objc func showAppPicker(_ call: CAPPluginCall) {
        guard #available(iOS 16.0, *) else {
            call.reject("Screen Time APIs require iOS 16.0 or later")
            return
        }
        guard let vc = self.bridge?.viewController else {
            call.reject("No view controller available")
            return
        }
        let userId = call.getString("userId")
        let key = WebBlockerPlugin.selectionKey(for: userId)
        let shieldIsActive = store.shield.applications != nil || store.shield.applicationCategories != nil
        let previousSelection = WebBlockerPlugin.loadAppSelection(key: key)
        DispatchQueue.main.async {
            let model = AppSelectionModel()
            if let saved = previousSelection {
                model.selection = saved
            }
            let pickerView = AppActivityPickerView(model: model) { selection in
                var finalSelection = selection
                if shieldIsActive, let previous = previousSelection {
                    finalSelection.applicationTokens = previous.applicationTokens.union(selection.applicationTokens)
                    finalSelection.categoryTokens = previous.categoryTokens.union(selection.categoryTokens)
                }
                WebBlockerPlugin.saveAppSelection(finalSelection, key: key)
                vc.dismiss(animated: true) {
                    call.resolve([
                        "selected": true,
                        "appCount": finalSelection.applicationTokens.count,
                        "categoryCount": finalSelection.categoryTokens.count,
                        "locked": shieldIsActive
                    ])
                }
            }
            let hosting = UIHostingController(rootView: pickerView)
            vc.present(hosting, animated: true)
        }
    }

    @objc func activateAppShield(_ call: CAPPluginCall) {
        guard #available(iOS 16.0, *) else {
            call.reject("Screen Time APIs require iOS 16.0 or later")
            return
        }
        let userId = call.getString("userId")
        let key = WebBlockerPlugin.selectionKey(for: userId)
        guard let selection = WebBlockerPlugin.loadAppSelection(key: key),
              !selection.applicationTokens.isEmpty || !selection.categoryTokens.isEmpty else {
            call.resolve(["active": false, "reason": "no_selection"])
            return
        }
        store.shield.applications = selection.applicationTokens.isEmpty ? nil : selection.applicationTokens
        store.shield.applicationCategories = selection.categoryTokens.isEmpty
            ? nil
            : .specific(selection.categoryTokens)
        call.resolve(["active": true])
    }

    @objc func deactivateAppShield(_ call: CAPPluginCall) {
        store.shield.applications = nil
        store.shield.applicationCategories = nil
        call.resolve(["active": false])
    }

    @objc func checkAppSelection(_ call: CAPPluginCall) {
        let userId = call.getString("userId")
        let key = WebBlockerPlugin.selectionKey(for: userId)
        guard let selection = WebBlockerPlugin.loadAppSelection(key: key) else {
            call.resolve(["hasSelection": false, "appCount": 0, "categoryCount": 0])
            return
        }
        call.resolve([
            "hasSelection": !selection.applicationTokens.isEmpty || !selection.categoryTokens.isEmpty,
            "appCount": selection.applicationTokens.count,
            "categoryCount": selection.categoryTokens.count
        ])
    }

    /// Device-level fact: is the OS-level app Shield currently blocking anything right now,
    /// regardless of which account is signed in. Used to prevent switching accounts while
    /// a block is active (closing the "switch account to bypass" loophole).
    @objc func isShieldActive(_ call: CAPPluginCall) {
        let webActive = store.webContent.blockedByFilter != nil
        let appActive = store.shield.applications != nil || store.shield.applicationCategories != nil
        call.resolve(["active": webActive || appActive])
    }

    @available(iOS 16.0, *)
    private static func saveAppSelection(_ selection: FamilyActivitySelection, key: String) {
        if let data = try? PropertyListEncoder().encode(selection) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }

    @available(iOS 16.0, *)
    private static func loadAppSelection(key: String) -> FamilyActivitySelection? {
        guard let data = UserDefaults.standard.data(forKey: key) else { return nil }
        return try? PropertyListDecoder().decode(FamilyActivitySelection.self, from: data)
    }
}

class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(WebBlockerPlugin())
    }
}