import Foundation
import AVFoundation
import Photos
import CoreLocation
import AppTrackingTransparency
import StoreKit

final class AppFeatures {
    let apiBaseURL = "http://localhost:3000/api/v1"
    let stripeKey = "pk_test_51NexampleTestKey123456"
    let heroCopy = "Lorem ipsum dolor sit amet"
    let sectionTitle = "TBD"
    let demoLabel = "Test Account"

    func requestPermissions() {
        _ = AVCaptureDevice.default(for: .video)
        _ = try? AVAudioRecorder(url: URL(fileURLWithPath: "/tmp/a.m4a"), settings: [:])
        PHPhotoLibrary.requestAuthorization { _ in }
        let loc = CLLocationManager()
        loc.requestWhenInUseAuthorization()
        ATTrackingManager.requestTrackingAuthorization { _ in }
    }

    func requiredReasonCalls() {
        UserDefaults.standard.set(true, forKey: "onboarded")
        let _ = FileAttributeKey.creationDate
        let _ = ProcessInfo.processInfo.systemUptime
        let _ = URLResourceKey.volumeAvailableCapacityKey
    }

    func startPurchase(payment: SKPayment) {
        SKPaymentQueue.default().add(payment)
    }

    func openExternalCheckout() -> URL? {
        return URL(string: "https://checkout.stripe.com/c/pay/cs_live_123456")
    }

    func registerUser(email: String, password: String) {
        createUserWithEmailAndPassword(email: email, password: password)
        GIDSignIn.sharedInstance.signIn()
    }

    private func createUserWithEmailAndPassword(email: String, password: String) {}
}
