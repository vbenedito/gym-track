// Generates a synthetic Apple Health export.xml as a stream of text chunks.
// Synthetic data only (a fixed-seed PRNG), never real health data.
// Shared by scripts/generate-synthetic-export.mjs and the performance test.

const SOURCE = "Test Watch";
const OFFSET = "-0300";
const FIRST_DAY = Date.UTC(2020, 0, 1);

/** Small deterministic PRNG (mulberry32). */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n) => String(n).padStart(2, "0");

/** Format seconds since local midnight of day `dayIndex` as "YYYY-MM-DD HH:MM:SS -0300". */
function stamp(dayIndex, secondOfDay) {
  const date = new Date(FIRST_DAY + dayIndex * 86_400_000 + secondOfDay * 1000);
  const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  return `${day} ${time} ${OFFSET}`;
}

function record(type, unit, value, start, end) {
  const unitAttr = unit ? ` unit="${unit}"` : "";
  return ` <Record type="${type}" sourceName="${SOURCE}" sourceVersion="11.1"${unitAttr} creationDate="${end}" startDate="${start}" endDate="${end}" value="${value}"/>\n`;
}

const HEADER = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>
<!ATTLIST HealthData locale CDATA #REQUIRED>
<!ELEMENT ExportDate EMPTY>
<!ELEMENT Me EMPTY>
<!ELEMENT Record (MetadataEntry*)>
<!ELEMENT Workout (MetadataEntry|WorkoutEvent|WorkoutStatistics|WorkoutRoute)*>
<!ELEMENT MetadataEntry EMPTY>
<!ELEMENT WorkoutEvent EMPTY>
<!ELEMENT WorkoutStatistics EMPTY>
<!ELEMENT WorkoutRoute (FileReference?)>
<!ELEMENT FileReference EMPTY>
]>
<HealthData locale="en_US">
 <ExportDate value="2026-12-01 08:00:00 ${OFFSET}"/>
 <Me HKCharacteristicTypeIdentifierDateOfBirth="2000-01-01" HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexNotSet"/>
`;

/**
 * Describe what a synthetic export of `days` days contains. This is fixed by the layout:
 * a run every 2nd day (day 0, 2, 4, ...), a strength workout every 3rd day (day 1, 4, 7, ...),
 * and sleep, HRV, resting HR on every day.
 */
export function expectedContents(days) {
  return {
    runs: Math.ceil(days / 2),
    strengthWorkouts: Math.floor((days + 1) / 3),
    dailyMetrics: days,
  };
}

/**
 * Stream a synthetic export of `days` days as text chunks (about 64 KB each).
 * Every day has sleep, HRV, resting HR, steps and sparse heart rate.
 * Runs have a heart rate sample every 5 s and a distance sample every 15 s.
 */
export async function* syntheticExportChunks({ days, seed = 1 }) {
  const random = createRandom(seed);
  let buffer = HEADER;

  for (let day = 0; day < days; day++) {
    const parts = [];
    const at = (second) => stamp(day, second);

    // Sleep: two sources that overlap, plus an "in bed" record that must be ignored.
    const sleepStart = -3600 + Math.floor(random() * 3600); // around 23:00 the evening before
    const sleepEnd = 6 * 3600 + Math.floor(random() * 3600);
    const asleep = (value, source, from, to) =>
      parts.push(
        ` <Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="${source}" creationDate="${at(to)}" startDate="${at(from)}" endDate="${at(to)}" value="HKCategoryValueSleepAnalysis${value}"/>\n`,
      );
    asleep("InBed", "Test Phone", sleepStart - 600, sleepEnd + 600);
    asleep("AsleepCore", SOURCE, sleepStart, sleepStart + 14400);
    asleep("AsleepDeep", SOURCE, sleepStart + 14400, sleepStart + 19800);
    asleep("AsleepREM", SOURCE, sleepStart + 19800, sleepEnd);
    asleep("Asleep", "Test Phone", sleepStart, sleepEnd);

    parts.push(record("HKQuantityTypeIdentifierHeartRateVariabilitySDNN", "ms", (30 + random() * 40).toFixed(1), at(4 * 3600), at(4 * 3600)));
    parts.push(record("HKQuantityTypeIdentifierRestingHeartRate", "count/min", 48 + Math.floor(random() * 10), at(9 * 3600), at(9 * 3600)));
    if (day % 7 === 0) parts.push(record("HKQuantityTypeIdentifierVO2Max", "mL/min·kg", (42 + random() * 8).toFixed(1), at(8 * 3600), at(8 * 3600)));

    // Steps and sparse heart rate all day.
    for (let i = 0; i < 24; i++) {
      const from = 8 * 3600 + i * 1800;
      parts.push(record("HKQuantityTypeIdentifierStepCount", "count", Math.floor(random() * 900), at(from), at(from + 600)));
      parts.push(record("HKQuantityTypeIdentifierHeartRate", "count/min", 60 + Math.floor(random() * 30), at(from + 900), at(from + 900)));
    }

    if (day % 2 === 0) parts.push(...runLines(day, random, at));
    if (day % 3 === 1) parts.push(strengthLines(at));

    buffer += parts.join("");
    while (buffer.length >= 65_536) {
      yield buffer.slice(0, 65_536);
      buffer = buffer.slice(65_536);
    }
  }

  buffer += "</HealthData>\n";
  if (buffer) yield buffer;
}

/** A run at 07:00 of 30 to 60 minutes: HR every 5 s, distance every 15 s, and the <Workout>. */
function runLines(day, random, at) {
  const start = 7 * 3600;
  const duration = (30 + Math.floor(random() * 30)) * 60;
  const lines = [];
  let hr = 120;
  for (let t = 5; t < duration; t += 5) {
    hr = Math.max(100, Math.min(190, hr + (random() - 0.45) * 4));
    lines.push(record("HKQuantityTypeIdentifierHeartRate", "count/min", Math.round(hr), at(start + t), at(start + t)));
  }
  const secondsPerKm = 300 + Math.floor(random() * 60);
  const meters = ((15 / secondsPerKm) * 1000).toFixed(2);
  for (let t = 0; t + 15 <= duration; t += 15) {
    lines.push(record("HKQuantityTypeIdentifierDistanceWalkingRunning", "m", meters, at(start + t), at(start + t + 15)));
  }
  const totalKm = ((duration / secondsPerKm)).toFixed(2);
  const [from, to] = [at(start), at(start + duration)];
  lines.push(` <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="${(duration / 60).toFixed(2)}" durationUnit="min" sourceName="${SOURCE}" sourceVersion="11.1" creationDate="${to}" startDate="${from}" endDate="${to}">
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="${from}" endDate="${to}" average="${Math.round(hr)}" minimum="100" maximum="${Math.round(hr) + 15}" unit="count/min"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" startDate="${from}" endDate="${to}" sum="${totalKm}" unit="km"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="${from}" endDate="${to}" sum="${Math.round(duration / 60 * 11)}" unit="kcal"/>
  <WorkoutRoute sourceName="${SOURCE}" startDate="${from}" endDate="${to}"><FileReference path="/workout-routes/route_${day}.gpx"/></WorkoutRoute>
 </Workout>\n`);
  return lines;
}

function strengthLines(at) {
  const from = at(18 * 3600);
  const to = at(18 * 3600 + 3000);
  return ` <Workout workoutActivityType="HKWorkoutActivityTypeTraditionalStrengthTraining" duration="50" durationUnit="min" sourceName="${SOURCE}" sourceVersion="11.1" creationDate="${to}" startDate="${from}" endDate="${to}">
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="${from}" endDate="${to}" average="110" minimum="80" maximum="150" unit="count/min"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="${from}" endDate="${to}" sum="250" unit="kcal"/>
 </Workout>\n`;
}
