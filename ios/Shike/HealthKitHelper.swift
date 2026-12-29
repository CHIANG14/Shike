import Foundation
import HealthKit

/// Reads recent daily steps & active energy burned from Apple HealthKit.
final class HealthKitHelper {
    private let store = HKHealthStore()

    func readRecent(days: Int, completion: @escaping ([String: Any]) -> Void) {
        guard HKHealthStore.isHealthDataAvailable() else {
            completion(["ok": false, "error": "当前设备不支持 Apple 健康（HealthKit）。"])
            return
        }
        guard let stepType = HKQuantityType.quantityType(forIdentifier: .stepCount),
              let energyType = HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned) else {
            completion(["ok": false, "error": "无法初始化 HealthKit 数据类型。"])
            return
        }
        let readTypes: Set<HKObjectType> = [stepType, energyType]
        store.requestAuthorization(toShare: nil, read: readTypes) { [weak self] success, err in
            guard let self = self, success else {
                completion(["ok": false, "error": err?.localizedDescription ?? "未获得 Apple 健康读取授权。"])
                return
            }
            self.aggregate(days: max(1, min(days, 14)), stepType: stepType, energyType: energyType, completion: completion)
        }
    }

    private func aggregate(
        days: Int,
        stepType: HKQuantityType,
        energyType: HKQuantityType,
        completion: @escaping ([String: Any]) -> Void
    ) {
        let cal = Calendar.current
        let now = Date()
        let start = cal.startOfDay(for: cal.date(byAdding: .day, value: -(days - 1), to: now) ?? now)
        let df = DateFormatter()
        df.locale = Locale(identifier: "en_US_POSIX")
        df.dateFormat = "yyyy-MM-dd"

        var stepsByDate: [String: Int] = [:]
        var kcalByDate: [String: Int] = [:]
        let group = DispatchGroup()

        func queryDaily(type: HKQuantityType, unit: HKUnit, sink: @escaping (String, Double) -> Void) {
            group.enter()
            let predicate = HKQuery.predicateForSamples(withStart: start, end: now, options: .strictStartDate)
            let interval = DateComponents(day: 1)
            let q = HKStatisticsCollectionQuery(
                quantityType: type,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum,
                anchorDate: start,
                intervalComponents: interval
            )
            q.initialResultsHandler = { _, results, _ in
                results?.enumerateStatistics(from: start, to: now) { stat, _ in
                    if let sum = stat.sumQuantity() {
                        sink(df.string(from: stat.startDate), sum.doubleValue(for: unit))
                    }
                }
                group.leave()
            }
            store.execute(q)
        }

        queryDaily(type: stepType, unit: .count()) { d, v in stepsByDate[d] = Int(round(v)) }
        queryDaily(type: energyType, unit: .kilocalorie()) { d, v in kcalByDate[d] = Int(round(v)) }

        group.notify(queue: .main) {
            let allDates = Set(stepsByDate.keys).union(kcalByDate.keys).sorted()
            let todayKey = df.string(from: now)
            var records: [[String: Any]] = []
            for d in allDates {
                let st = stepsByDate[d] ?? 0
                let kc = kcalByDate[d] ?? 0
                if st <= 0 && kc <= 0 { continue }
                records.append([
                    "id": "hk_\(d)",
                    "kind": "healthkit",
                    "type": "walk",
                    "date": d,
                    "time": "20:00",
                    "steps": st,
                    "minutes": max(10, Int(round(Double(st) / 100.0))),
                    "calories": kc
                ])
            }
            completion([
                "ok": true,
                "provider": "Apple 健康",
                "todaySteps": stepsByDate[todayKey] ?? 0,
                "records": records
            ])
        }
    }
}
