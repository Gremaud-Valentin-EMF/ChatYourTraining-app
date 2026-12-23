/**
 * Normalisation des flux d'activité (NP, NHR, NGP).
 * Formules calibrées sur TrainingPeaks : ne pas modifier sans recalibrer.
 */

/**
 * Calculate Normalized Heart Rate (NHR) from HR stream data
 * Similar to Normalized Power calculation (Coggan's algorithm):
 * 1. Calculate 30-second rolling average (using timeStream for accuracy)
 * 2. Raise each 30s average to the 4th power
 * 3. Take the mean of all values
 * 4. Take the 4th root
 *
 * This accounts for the physiological lag and gives more weight to high-intensity efforts
 */
export function calculateNormalizedHeartRate(hrData: number[], timeStream?: number[]): number {
  if (!hrData || hrData.length < 2) {
    // Not enough data
    if (hrData && hrData.length > 0) {
      return Math.round(hrData.reduce((a, b) => a + b, 0) / hrData.length);
    }
    return 0;
  }

  // Use time-based 30-second window if available, otherwise use 30-point window
  const rollingAverages: number[] = [];

  if (timeStream && timeStream.length === hrData.length) {
    // Time-based rolling average (more accurate for non-1Hz data)
    for (let i = 0; i < hrData.length; i++) {
      const targetStart = timeStream[i] - 30;
      let startIdx = i;
      while (startIdx > 0 && timeStream[startIdx - 1] >= targetStart) {
        startIdx--;
      }

      let sum = 0;
      let count = 0;
      for (let j = startIdx; j <= i; j++) {
        sum += hrData[j];
        count++;
      }
      if (count > 0) {
        rollingAverages.push(sum / count);
      }
    }
  } else {
    // Point-based rolling average (30 points)
    for (let i = 29; i < hrData.length; i++) {
      let sum = 0;
      for (let j = i - 29; j <= i; j++) {
        sum += hrData[j];
      }
      rollingAverages.push(sum / 30);
    }
  }

  if (rollingAverages.length === 0) {
    return Math.round(hrData.reduce((a, b) => a + b, 0) / hrData.length);
  }

  // Raise each to the 4th power and take mean
  const fourthPowers = rollingAverages.map((hr) => Math.pow(hr, 4));
  const meanFourthPower =
    fourthPowers.reduce((a, b) => a + b, 0) / fourthPowers.length;

  // Take 4th root to get Normalized Heart Rate
  const nhr = Math.pow(meanFourthPower, 0.25);

  return Math.round(nhr);
}

/**
 * Calculate Normalized Power (NP) from power stream data
 * Same algorithm as NHR but for power
 */
export function calculateNormalizedPower(powerData: number[], timeStream?: number[]): number {
  if (!powerData || powerData.length < 2) {
    if (powerData && powerData.length > 0) {
      return Math.round(
        powerData.reduce((a, b) => a + b, 0) / powerData.length
      );
    }
    return 0;
  }

  // Use time-based 30-second window if available, otherwise use 30-point window
  const rollingAverages: number[] = [];

  if (timeStream && timeStream.length === powerData.length) {
    // Time-based rolling average (more accurate for non-1Hz data)
    for (let i = 0; i < powerData.length; i++) {
      const targetStart = timeStream[i] - 30;
      let startIdx = i;
      while (startIdx > 0 && timeStream[startIdx - 1] >= targetStart) {
        startIdx--;
      }

      let sum = 0;
      let count = 0;
      for (let j = startIdx; j <= i; j++) {
        sum += powerData[j];
        count++;
      }
      if (count > 0) {
        rollingAverages.push(sum / count);
      }
    }
  } else {
    // Point-based rolling average (30 points)
    for (let i = 29; i < powerData.length; i++) {
      let sum = 0;
      for (let j = i - 29; j <= i; j++) {
        sum += powerData[j];
      }
      rollingAverages.push(sum / 30);
    }
  }

  if (rollingAverages.length === 0) {
    return Math.round(powerData.reduce((a, b) => a + b, 0) / powerData.length);
  }

  // Raise each to the 4th power and take mean
  const fourthPowers = rollingAverages.map((p) => Math.pow(p, 4));
  const meanFourthPower =
    fourthPowers.reduce((a, b) => a + b, 0) / fourthPowers.length;

  // Take 4th root to get Normalized Power
  return Math.round(Math.pow(meanFourthPower, 0.25));
}

const MINETTI_COEFFICIENTS = {
  a: 155.4,
  b: -30.4,
  c: -43.3,
  d: 46.3,
  e: 19.5,
  f: 3.6,
};

function calculateEnergyCost(grade: number): number {
  const g = Math.max(-0.3, Math.min(0.3, grade));
  const { a, b, c, d, e, f } = MINETTI_COEFFICIENTS;
  return (
    a * Math.pow(g, 5) +
    b * Math.pow(g, 4) +
    c * Math.pow(g, 3) +
    d * Math.pow(g, 2) +
    e * g +
    f
  );
}

/**
 * Calculate Normalized Graded Pace (NGP) from running stream data
 * Uses 30-SECOND TIME-BASED rolling window (not 30 points) to match TrainingPeaks
 *
 * Strava streams are non-uniform (~1.85s/point), so using 30 points would mean
 * ~55 seconds of smoothing instead of 30s, leading to ~10% rTSS underestimation
 */
export function calculateNormalizedGradedPace(
  timeStream: number[],
  distanceStream: number[],
  altitudeStream?: number[]
): number {
  if (!timeStream.length || !distanceStream.length) return 0;
  const length = Math.min(timeStream.length, distanceStream.length);
  const hasAltitude =
    altitudeStream && altitudeStream.length >= length;

  // Smooth altitude data to reduce GPS noise before grade calculation
  // GPS altitude has ±5-10m noise; on short ~7m segments this creates
  // extreme grades that inflate NGP via Minetti cost amplification
  // Use distance-based smoothing: ±50m window for consistent smoothing
  let smoothedAltitude: number[] | undefined;
  if (hasAltitude) {
    const SMOOTH_DISTANCE = 50; // meters - smooth altitude over ±50m
    smoothedAltitude = new Array(length);
    for (let i = 0; i < length; i++) {
      const centerDist = distanceStream[i];
      let sum = altitudeStream![i];
      let count = 1;
      // Look back within ±SMOOTH_DISTANCE
      for (let j = i - 1; j >= 0 && centerDist - distanceStream[j] <= SMOOTH_DISTANCE; j--) {
        sum += altitudeStream![j];
        count++;
      }
      for (let j = i + 1; j < length && distanceStream[j] - centerDist <= SMOOTH_DISTANCE; j++) {
        sum += altitudeStream![j];
        count++;
      }
      smoothedAltitude[i] = sum / count;
    }
  }

  // Build time-indexed array of grade-adjusted speeds
  const gapSpeeds: { time: number; speed: number }[] = [];
  const MIN_GRADE_DISTANCE = 20; // meters - minimum distance for grade calculation

  for (let i = 1; i < length; i++) {
    const dt = timeStream[i] - timeStream[i - 1];
    const dd = distanceStream[i] - distanceStream[i - 1];
    if (dt <= 0 || dd <= 0) continue;
    const speed = dd / dt; // m/s
    // Filter out GPS noise: ignore very slow (stopped) or very fast (spike) speeds
    if (speed < 0.5 || speed > 8.0) continue;
    let grade = 0;
    if (smoothedAltitude) {
      // Calculate grade over minimum distance to reduce noise
      let lookback = i;
      while (lookback > 0 && distanceStream[i] - distanceStream[lookback] < MIN_GRADE_DISTANCE) {
        lookback--;
      }
      const gradeDist = distanceStream[i] - distanceStream[lookback];
      if (gradeDist >= MIN_GRADE_DISTANCE) {
        grade = (smoothedAltitude[i] - smoothedAltitude[lookback]) / gradeDist;
      }
    }
    const cost = calculateEnergyCost(grade);
    // Dampen grade adjustment: GPS altitude noise + Minetti polynomial creates
    // excessive speed inflation. TP uses smoother barometric altitude.
    // Calibrated against 18 TP activities: damping=0.50 optimal.
    const rawFactor = cost / 3.6;
    const GRADE_DAMPING = 0.50;
    const dampenedFactor = 1 + (rawFactor - 1) * GRADE_DAMPING;
    const equivalentSpeed = speed * dampenedFactor;
    if (Number.isFinite(equivalentSpeed) && equivalentSpeed > 0) {
      gapSpeeds.push({ time: timeStream[i], speed: equivalentSpeed });
    }
  }

  if (gapSpeeds.length === 0) return 0;

  // Time-weighted average of grade-adjusted speeds
  // Calibrated against 18 TP running activities: time-weighted avg gives
  // 4.3% average difference vs TP (better than Coggan ^4 at 12.2%)
  let normalizedSpeed: number;
  let totalSpeed = 0;
  let totalTime = 0;
  for (let i = 1; i < gapSpeeds.length; i++) {
    const dt = gapSpeeds[i].time - gapSpeeds[i - 1].time;
    if (dt > 0 && dt < 30) { // ignore large gaps (pauses)
      totalSpeed += gapSpeeds[i].speed * dt;
      totalTime += dt;
    }
  }
  if (totalTime > 0) {
    normalizedSpeed = totalSpeed / totalTime;
  } else {
    normalizedSpeed = gapSpeeds.reduce((sum, gs) => sum + gs.speed, 0) / gapSpeeds.length;
  }

  if (!Number.isFinite(normalizedSpeed) || normalizedSpeed <= 0) return 0;

  const ngp = Math.round((1000 / normalizedSpeed) * 10) / 10;

  return ngp;
}
