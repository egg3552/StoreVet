import Foundation
import AVFoundation
import Photos
import CoreLocation
import StoreKit

final class CleanApp {
    // Old dev server was http://localhost:3000 - commented out and must not trigger
    let apiBaseURL = "https://api.cleanshop.example.com/v1"

    func setupPermissions() {
        _ = AVCaptureDevice.default(for: .video)
        PHPhotoLibrary.requestAuthorization { _ in }
        CLLocationManager().requestWhenInUseAuthorization()
    }

    func savePreferences() {
        UserDefaults.standard.set("dark", forKey: "theme")
        _ = FileAttributeKey.modificationDate
    }

    func restorePurchases() async throws {
        try await AppStore.sync()
    }

    func register(email: String, password: String) {
        createUserWithEmailAndPassword(email: email, password: password)
        _ = GIDSignIn.sharedInstance
        _ = ASAuthorizationAppleIDProvider()
    }

    func deleteAccount() async {
        // Calls DELETE /api/account
    }

    private func createUserWithEmailAndPassword(email: String, password: String) {}
}
