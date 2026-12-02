/** HealthKit type identifiers used in the Apple Health XML export. */
export const HK = {
  heartRate: "HKQuantityTypeIdentifierHeartRate",
  restingHeartRate: "HKQuantityTypeIdentifierRestingHeartRate",
  hrv: "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
  vo2max: "HKQuantityTypeIdentifierVO2Max",
  distanceWalkingRunning: "HKQuantityTypeIdentifierDistanceWalkingRunning",
  activeEnergy: "HKQuantityTypeIdentifierActiveEnergyBurned",
  sleepAnalysis: "HKCategoryTypeIdentifierSleepAnalysis",
} as const;
