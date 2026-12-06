import Foundation

final class MetricsService {
    func recordLaunch() {
        UserDefaults.standard.set(Date(), forKey: "lastLaunch")
        let uptime = ProcessInfo.processInfo.systemUptime
        print(uptime)
    }
}
