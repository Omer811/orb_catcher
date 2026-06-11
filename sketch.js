import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/vision_bundle.mjs";

const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm";

const LEFT_IRIS = [468, 469, 470, 471, 472];
const RIGHT_IRIS = [473, 474, 475, 476, 477];
const LEFT_EYE = { x1: 33, x2: 133, y1: 159, y2: 145 };
const RIGHT_EYE = { x1: 362, x2: 263, y1: 386, y2: 374 };
const HEAD_KEYPOINTS = {
  leftEyeOuter: 33,
  rightEyeOuter: 263,
  noseTip: 1,
  forehead: 10,
  chin: 152,
  mouthLeft: 61,
  mouthRight: 291,
};
const MIRROR_HORIZONTAL = true;

let webcam = null;
let faceLandmarker = null;
let cameraStarted = false;
let trackingReady = false;
let statusText = "Waiting";
let calibrationText = "Idle";
let faceText = "Not detected";
let gazeText = "0.50, 0.50";
let directionText = "0.00, 0.00";
let lastInference = 0;
let latestFrame = null;
let gaze = { x: 0.5, y: 0.5 };
let gazeTarget = { x: 0.5, y: 0.5 };
let rawGaze = { x: 0.5, y: 0.5 };
let faceBox = null;
let eyeData = null;
let headPose = null;
let trail = [];
let backdropShift = 0.5;
let stars = [];
let distantStars = [];
let hudVisible = true;
let sunTrail = [];
let calibration = {
  active: false,
  index: 0,
  samples: [],
  transform: null,
};

const CALIBRATION_POINTS = [
  { label: "Top-left", x: 0.12, y: 0.16 },
  { label: "Top-right", x: 0.88, y: 0.16 },
  { label: "Bottom-right", x: 0.88, y: 0.84 },
  { label: "Bottom-left", x: 0.12, y: 0.84 },
];

const ui = {};

window.setup = function setup() {
  const canvas = createCanvas(windowWidth, windowHeight);
  canvas.parent("canvas-host");
  pixelDensity(1);
  noStroke();
  angleMode(RADIANS);
  stars = createStars(randomInt(16, 22));
  distantStars = createDistantStars(300);

  ui.status = document.getElementById("status-value");
  ui.calibration = document.getElementById("calibration-value");
  ui.face = document.getElementById("face-value");
  ui.gaze = document.getElementById("gaze-value");
  ui.start = document.getElementById("start-button");
  ui.calibrate = document.getElementById("calibrate-button");
  ui.capture = document.getElementById("capture-button");
  ui.reset = document.getElementById("reset-button");
  ui.clearCalibration = document.getElementById("clear-calibration-button");

  ui.start?.addEventListener("click", startSession);
  ui.calibrate?.addEventListener("click", startCalibration);
  ui.capture?.addEventListener("click", captureCalibrationSample);
  ui.reset?.addEventListener("click", resetView);
  ui.clearCalibration?.addEventListener("click", clearCalibration);
  window.addEventListener("keydown", handleKeyDown);

  updateUi();
};

window.draw = function draw() {
  updateStars();
  updateDistantStars();
  updateSunTrail();
  renderBackdrop();
  renderDistantStars();
  renderStars();
  renderSunPlasma();
  renderCalibrationOverlay();
  renderSun();
  renderInset();
  renderLabels();
};

window.windowResized = function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
};

async function startSession() {
  if (cameraStarted) return;
  cameraStarted = true;
  statusText = "Starting camera";
  updateUi();

  webcam = createCapture(
    {
      video: {
        facingMode: "user",
      },
      audio: false,
    },
    () => {
      statusText = "Camera live";
      updateUi();
    }
  );
  webcam.size(1280, 720);
  webcam.hide();
  webcam.elt.setAttribute("playsinline", "");
  webcam.elt.setAttribute("muted", "");

  try {
    const vision = await FilesetResolver.forVisionTasks(WASM_URL);
    faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MODEL_URL,
      },
      runningMode: "VIDEO",
      numFaces: 1,
      minFaceDetectionConfidence: 0.6,
      minFacePresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    });
    trackingReady = true;
    statusText = "Tracking ready";
    updateUi();
    trackLoop();
  } catch (error) {
    console.error(error);
    cameraStarted = false;
    trackingReady = false;
    statusText = "Model load failed";
    updateUi();
  }
}

function resetView() {
  gaze = { x: 0.5, y: 0.5 };
  gazeTarget = { x: 0.5, y: 0.5 };
  rawGaze = { x: 0.5, y: 0.5 };
  trail = [];
  sunTrail = [];
  backdropShift = 0.5;
  stars = createStars(randomInt(16, 22));
  distantStars = createDistantStars(300);
  hudVisible = true;
  setHudVisible(true);
  statusText = cameraStarted ? "Reset" : "Waiting";
  updateUi();
}

function startCalibration() {
  if (!cameraStarted || !trackingReady) {
    statusText = "Start the camera first";
    updateUi();
    return;
  }

  calibration.active = true;
  calibration.index = 0;
  calibration.samples = [];
  calibration.transform = null;
  hudVisible = true;
  setHudVisible(true);
  calibrationText = `Point 1 of ${CALIBRATION_POINTS.length}`;
  statusText = `Look at ${CALIBRATION_POINTS[0].label}`;
  updateUi();
}

function captureCalibrationSample() {
  if (!calibration.active) {
    statusText = "Start calibration first";
    updateUi();
    return;
  }

  if (faceText !== "Detected") {
    statusText = "Hold face in view";
    updateUi();
    return;
  }

  const target = CALIBRATION_POINTS[calibration.index];
  calibration.samples.push({
    rawX: rawGaze.x,
    rawY: rawGaze.y,
    screenX: target.x,
    screenY: target.y,
  });

  calibration.index += 1;

  if (calibration.index < CALIBRATION_POINTS.length) {
    calibrationText = `Point ${calibration.index + 1} of ${CALIBRATION_POINTS.length}`;
    statusText = `Look at ${CALIBRATION_POINTS[calibration.index].label}`;
  } else {
    const transform = solveHomography(calibration.samples);
    if (transform) {
      calibration.transform = transform;
      calibration.active = false;
      calibrationText = "Calibrated";
      statusText = "Calibration complete";
      hudVisible = false;
      setHudVisible(false);
    } else {
      calibration.active = false;
      calibrationText = "Calibration failed";
      statusText = "Calibration solve failed";
    }
  }

  updateUi();
}

function clearCalibration() {
  calibration.active = false;
  calibration.index = 0;
  calibration.samples = [];
  calibration.transform = null;
  calibrationText = "Idle";
  hudVisible = true;
  setHudVisible(true);
  statusText = cameraStarted ? "Calibration cleared" : "Waiting";
  updateUi();
}

function trackLoop() {
  if (trackingReady && faceLandmarker && webcam?.elt?.readyState >= 2) {
    const now = performance.now();
    if (now - lastInference > 35) {
      try {
        const result = faceLandmarker.detectForVideo(webcam.elt, now);
        latestFrame = result;
        handleResult(result);
      } catch (error) {
        console.error(error);
        statusText = "Detection stalled";
        updateUi();
      }
      lastInference = now;
    }
  }

  requestAnimationFrame(trackLoop);
}

function handleResult(result) {
  const landmarks = result?.faceLandmarks?.[0];
  if (!landmarks) {
    faceBox = null;
    eyeData = null;
    headPose = null;
    faceText = "Not detected";
    statusText = cameraStarted ? "Searching face" : "Waiting";
    updateUi();
    return;
  }

  faceText = "Detected";
  statusText = "Tracking face";
  faceBox = boundingBox(landmarks);
  eyeData = extractEyeData(landmarks);
  headPose = estimateHeadPose(landmarks);

  rawGaze.x = MIRROR_HORIZONTAL ? -headPose.yaw : headPose.yaw;
  rawGaze.y = headPose.pitch;

  const mapped = mapRawToScreen(rawGaze.x, rawGaze.y);
  gazeTarget.x = mapped.x * width;
  gazeTarget.y = mapped.y * height;

  gaze.x = lerp(gaze.x, gazeTarget.x, 0.18);
  gaze.y = lerp(gaze.y, gazeTarget.y, 0.18);

  backdropShift = lerp(backdropShift, rawGaze.x, 0.1);
  sunTrail.push({ x: gaze.x, y: gaze.y, age: 0 });
  if (sunTrail.length > 70) sunTrail.shift();

  gazeText = `${mapped.x.toFixed(2)}, ${mapped.y.toFixed(2)}`;
  directionText = `${headPose.yaw.toFixed(2)}, ${headPose.pitch.toFixed(2)}`;
  updateUi();
}

function mapRawToScreen(rawX, rawY) {
  if (calibration.transform) {
    const mapped = applyHomography(calibration.transform, rawX, rawY);
    return {
      x: constrain(mapped.x, 0, 1),
      y: constrain(mapped.y, 0, 1),
    };
  }

  return {
    x: constrain(map(rawX, -0.8, 0.8, 0.0, 1.0), 0.0, 1.0),
    y: constrain(map(rawY, -0.8, 0.8, 0.0, 1.0), 0.0, 1.0),
  };
}

function extractEyeData(landmarks) {
  const leftBounds = eyeBounds(landmarks, LEFT_EYE);
  const rightBounds = eyeBounds(landmarks, RIGHT_EYE);
  return {
    left: {
      iris: averageLandmarks(landmarks, LEFT_IRIS),
      bounds: leftBounds,
    },
    right: {
      iris: averageLandmarks(landmarks, RIGHT_IRIS),
      bounds: rightBounds,
    },
  };
}

function eyeBounds(landmarks, eye) {
  const xs = [landmarks[eye.x1].x, landmarks[eye.x2].x, landmarks[eye.y1].x, landmarks[eye.y2].x];
  const ys = [landmarks[eye.x1].y, landmarks[eye.x2].y, landmarks[eye.y1].y, landmarks[eye.y2].y];
  const padX = 0.008;
  const padY = 0.01;
  return {
    minX: Math.max(0, Math.min(...xs) - padX),
    maxX: Math.min(1, Math.max(...xs) + padX),
    minY: Math.max(0, Math.min(...ys) - padY),
    maxY: Math.min(1, Math.max(...ys) + padY),
  };
}

function normalizeInEye(point, bounds) {
  const w = Math.max(bounds.maxX - bounds.minX, 0.0001);
  const h = Math.max(bounds.maxY - bounds.minY, 0.0001);
  return {
    x: constrain((point.x - bounds.minX) / w, 0, 1),
    y: constrain((point.y - bounds.minY) / h, 0, 1),
  };
}

function averageLandmarks(landmarks, indices) {
  const total = indices.reduce(
    (acc, index) => {
      const p = landmarks[index];
      acc.x += p.x;
      acc.y += p.y;
      acc.z += p.z ?? 0;
      return acc;
    },
    { x: 0, y: 0, z: 0 }
  );

  const count = indices.length || 1;
  return {
    x: total.x / count,
    y: total.y / count,
    z: total.z / count,
  };
}

function boundingBox(landmarks) {
  const xs = landmarks.map((p) => p.x);
  const ys = landmarks.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY };
}

function renderBackdrop() {
  background(2, 5, 12);

  const horizonGlow = color(8, 17, 34);
  const deepSpace = color(2, 5, 12);
  drawSoftGradient(0, 0, width, height, deepSpace, horizonGlow, 0.8);
}

function renderDistantStars() {
  for (const star of distantStars) {
    const twinkle = 0.5 + 0.5 * sin(frameCount * star.twinkleSpeed + star.phase);
    const alpha = 20 + 160 * star.baseAlpha * star.flickerValue * (0.35 + 0.65 * twinkle);
    fill(star.r, star.g, star.b, alpha);
    ellipse(star.x, star.y, star.size * (0.8 + twinkle * 0.9), star.size * (0.55 + twinkle * 1.15));
  }
}

function renderSunPlasma() {
  if (sunTrail.length < 2) return;

  noStroke();
  for (let i = 1; i < sunTrail.length; i++) {
    const p = sunTrail[i];
    const alpha = map(i, 1, sunTrail.length - 1, 0, 140);
    const size = map(i, 1, sunTrail.length - 1, 12, 0.5);
    fill(255, 184, 76, alpha * 0.4);
    softOrb(p.x, p.y, size * 1.05, 0.14, 0.52, 255, 184, 76, alpha * 0.12);
    fill(255, 145, 51, alpha * 0.28);
    softOrb(p.x, p.y, size * 0.68, 0.16, 0.6, 255, 145, 51, alpha * 0.08);
  }
}

function renderSun() {
  push();
  translate(gaze.x, gaze.y);
  fill(255, 198, 92, 18);
  softOrb(0, 0, 300, 0.34, 0.72, 255, 198, 92, 18);
  fill(255, 156, 56, 16);
  softOrb(0, 0, 230, 0.3, 0.68, 255, 156, 56, 14);
  fill(255, 233, 166, 220);
  softOrb(0, 0, 92, 0.22, 0.62, 255, 233, 166, 0);
  fill(255, 180, 88, 120);
  softOrb(0, 0, 44, 0.18, 0.5, 255, 180, 88, 0);

  if (headPose) {
    stroke(255, 255, 255, 140);
    strokeWeight(2);
    const dx = headPose.yaw * 90;
    const dy = headPose.pitch * 90;
    line(0, 0, dx, dy);
    fill(255, 202, 122, 230);
    circle(dx, dy, 8);
  }
  pop();
  noStroke();
}

function renderStars() {
  for (const star of stars) {
    const px = star.x;
    const py = star.y;
    const glow = 0.7 + star.brightness * 0.7;
    const size = star.size * glow;

    push();
    translate(px, py);
    rotate(star.spin);

    fill(star.r, star.g, star.b, 20 + star.brightness * 34);
    softOrb(0, 0, size * 5.4, 0.6, 0.92, star.r, star.g, star.b, 0);
    fill(star.r, star.g, star.b, 92 + star.brightness * 55);
    softOrb(0, 0, size * 2.6, 0.44, 0.78, star.r, star.g, star.b, 0);
    pop();
  }
}

function renderCalibrationOverlay() {
  if (!calibration.active) return;

  const target = CALIBRATION_POINTS[calibration.index];
  const tx = target.x * width;
  const ty = target.y * height;
  const pulse = 34 + 10 * sin(frameCount * 0.2);

  noStroke();
  fill(4, 10, 18, 120);
  rect(0, 0, width, height);

  stroke(124, 232, 255, 255);
  strokeWeight(2);
  noFill();
  circle(tx, ty, pulse * 2.2);
  circle(tx, ty, pulse * 1.2);
  fill(242, 140, 255, 240);
  circle(tx, ty, 10);

  fill(255, 255, 255, 230);
  textAlign(CENTER, CENTER);
  textSize(18);
  text(`Look at ${target.label}`, width * 0.5, height * 0.1);
  textSize(12);
  fill(236, 244, 255, 160);
  text("When the target is steady, press Capture Point.", width * 0.5, height * 0.14);

  const progress = calibration.index / CALIBRATION_POINTS.length;
  noStroke();
  fill(255, 255, 255, 26);
  rect(width * 0.35, height * 0.18, width * 0.3, 8, 999);
  fill(124, 232, 255, 220);
  rect(width * 0.35, height * 0.18, width * 0.3 * progress, 8, 999);
  textAlign(LEFT, TOP);
}

function renderInset() {
  const cardW = min(320, width * 0.28);
  const cardH = cardW * 0.75;
  const x = width - cardW - 22;
  const y = 22;
  const radius = 22;

  push();
  fill(4, 10, 18, 210);
  rect(x, y, cardW, cardH, radius);
  fill(255, 255, 255, 8);
  rect(x, y, cardW, cardH, radius);

  if (webcam?.elt?.readyState >= 2) {
    push();
    translate(x + cardW, y);
    scale(-1, 1);
    image(webcam, 0, 0, cardW, cardH);
    pop();
  } else {
    fill(255, 255, 255, 20);
    rect(x + 12, y + 12, cardW - 24, cardH - 24, 18);
  }

  if (faceBox) {
    const fx = x + faceBox.minX * cardW;
    const fy = y + faceBox.minY * cardH;
    const fw = (faceBox.maxX - faceBox.minX) * cardW;
    const fh = (faceBox.maxY - faceBox.minY) * cardH;
    noFill();
    stroke(124, 232, 255, 220);
    strokeWeight(2);
    rect(fx, fy, fw, fh, 16);

    if (eyeData) {
      drawEyeMarker(x, y, cardW, cardH, eyeData.left, true);
      drawEyeMarker(x, y, cardW, cardH, eyeData.right, false);
    }
  }

  noStroke();
  fill(255, 255, 255, 225);
  textSize(12);
  textAlign(LEFT, TOP);
  text("Camera preview", x + 14, y + 12);
  fill(236, 244, 255, 150);
  text("Landmarks overlay", x + 14, y + cardH - 24);
  pop();
}

function drawEyeMarker(cardX, cardY, cardW, cardH, eye, isLeft) {
  const irisX = cardX + eye.iris.x * cardW;
  const irisY = cardY + eye.iris.y * cardH;
  const bounds = eye.bounds;
  const bx = cardX + bounds.minX * cardW;
  const by = cardY + bounds.minY * cardH;
  const bw = (bounds.maxX - bounds.minX) * cardW;
  const bh = (bounds.maxY - bounds.minY) * cardH;

  noFill();
  stroke(242, 140, 255, 180);
  strokeWeight(1.5);
  rect(bx, by, bw, bh, 999);

  fill(124, 232, 255, 220);
  circle(irisX, irisY, isLeft ? 10 : 10);
  fill(255, 255, 255, 180);
  circle(irisX, irisY, 4);
}

function renderLabels() {
  fill(255, 255, 255, 230);
  textAlign(LEFT, BOTTOM);
  textSize(16);
  text("Gaze-powered star field", 22, height - 48);

  fill(236, 244, 255, 140);
  textSize(12);
  text("The sun follows your gaze. Nudge stars to send them drifting through space.", 22, height - 26);
}

function updateUi() {
  if (ui.status) ui.status.textContent = statusText;
  if (ui.calibration) ui.calibration.textContent = calibrationText;
  if (ui.face) ui.face.textContent = faceText;
  if (ui.gaze) ui.gaze.textContent = `${gazeText} | ${directionText}`;
  if (ui.calibrate) ui.calibrate.disabled = calibration.active;
  if (ui.capture) ui.capture.disabled = !calibration.active;
  if (ui.start) ui.start.disabled = cameraStarted;
  setHudVisible(hudVisible);
}

function solveHomography(samples) {
  if (samples.length !== 4) return null;

  const A = [];
  const b = [];

  for (const sample of samples) {
    const x = sample.rawX;
    const y = sample.rawY;
    const X = sample.screenX;
    const Y = sample.screenY;

    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    b.push(Y);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;

  return {
    h11: h[0],
    h12: h[1],
    h13: h[2],
    h21: h[3],
    h22: h[4],
    h23: h[5],
    h31: h[6],
    h32: h[7],
  };
}

function applyHomography(transform, x, y) {
  const denom = transform.h31 * x + transform.h32 * y + 1;
  if (Math.abs(denom) < 1e-6) {
    return { x: 0.5, y: 0.5 };
  }

  return {
    x: (transform.h11 * x + transform.h12 * y + transform.h13) / denom,
    y: (transform.h21 * x + transform.h22 * y + transform.h23) / denom,
  };
}

function handleKeyDown(event) {
  if (!calibration.active) return;
  if (event.code === "Space") {
    event.preventDefault();
    captureCalibrationSample();
  }
}

function setHudVisible(visible) {
  const app = document.getElementById("app");
  if (!app) return;
  app.classList.toggle("hud-visible", visible);
}

function updateSunTrail() {
  for (const point of sunTrail) {
    point.age += 1;
  }
  while (sunTrail.length > 0 && sunTrail[0].age > 70) {
    sunTrail.shift();
  }
  if (sunTrail.length > 0) {
    trail = sunTrail.map((p) => ({ x: p.x, y: p.y }));
  } else {
    trail = [];
  }
}

function softOrb(x, y, size, irregularity, softness, r, g, b, alphaOverride) {
  const layers = 16;
  push();
  translate(x, y);
  noStroke();
  if (alphaOverride > 0) {
    fill(r, g, b, alphaOverride);
  }
  for (let i = layers; i >= 1; i--) {
    const t = i / layers;
    const wobble = 1 + (noise(i * 0.31, frameCount * 0.01) - 0.5) * irregularity;
    const angle = frameCount * 0.005 + i;
    const dx = (noise(i * 0.17, frameCount * 0.02) - 0.5) * size * irregularity * 0.18;
    const dy = (noise(i * 0.29, frameCount * 0.018) - 0.5) * size * irregularity * 0.18;
    const rx = size * t * (0.92 + wobble * 0.18);
    const ry = size * t * (0.84 + wobble * 0.22);
    const alpha = alphaOverride > 0 ? alphaOverride * (1 - t) : 255 * softness * (1 - t) * 0.8;
    fill(r, g, b, alpha);
    push();
    translate(dx, dy);
    rotate(angle * 0.08);
    ellipse(0, 0, rx, ry);
    pop();
  }
  pop();
}

function solveLinearSystem(matrix, values) {
  const n = values.length;
  const augmented = matrix.map((row, i) => [...row, values[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotValue = Math.abs(augmented[col][col]);

    for (let row = col + 1; row < n; row++) {
      const candidate = Math.abs(augmented[row][col]);
      if (candidate > pivotValue) {
        pivotValue = candidate;
        pivotRow = row;
      }
    }

    if (pivotValue < 1e-9) return null;

    if (pivotRow !== col) {
      const temp = augmented[col];
      augmented[col] = augmented[pivotRow];
      augmented[pivotRow] = temp;
    }

    const pivot = augmented[col][col];
    for (let c = col; c <= n; c++) {
      augmented[col][c] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = augmented[row][col];
      for (let c = col; c <= n; c++) {
        augmented[row][c] -= factor * augmented[col][c];
      }
    }
  }

  return augmented.map((row) => row[n]);
}

function createStars(count) {
  const result = [];
  for (let i = 0; i < count; i++) {
    const x = random(width * 0.18, width * 0.82);
    const y = random(height * 0.18, height * 0.78);
    const palette = pickStarPalette();
    result.push({
      x,
      y,
      vx: random(-0.08, 0.08),
      vy: random(-0.08, 0.08),
      size: random(10, 18),
      spin: random(TWO_PI),
      spinV: random(-0.015, 0.015),
      seed: random(1000),
      brightness: random(0.6, 1),
      mass: random(0.9, 1.7),
      r: palette.r,
      g: palette.g,
      b: palette.b,
      hueShift: random(1),
    });
  }
  return result;
}

function createDistantStars(count) {
  const result = [];
  for (let i = 0; i < count; i++) {
    const palette = random(1) < 0.86 ? { r: 208, g: 226, b: 255 } : pickStarPalette();
    result.push({
      x: random(width),
      y: random(height),
      size: random(0.8, 2.9),
      phase: random(TWO_PI),
      twinkleSpeed: random(0.03, 0.18),
      baseAlpha: random(0.2, 0.8),
      r: palette.r,
      g: palette.g,
      b: palette.b,
      vx: random(-0.02, 0.02),
      vy: random(-0.015, 0.015),
      driftPhase: random(TWO_PI),
      driftSpeed: random(0.00008, 0.0004),
      flickerSeed: random(1000),
      flickerRate: random(0.002, 0.02),
      flickerTarget: random(0.15, 1),
      flickerValue: random(0.15, 1),
    });
  }
  return result;
}

function updateDistantStars() {
  for (const star of distantStars) {
    if (frameCount % max(90, floor(random(240, 900))) === 0) {
      star.flickerTarget = random(0.1, 1);
    }
    star.flickerValue = lerp(star.flickerValue, star.flickerTarget, 0.0018);
    star.flickerValue += (noise(star.flickerSeed, frameCount * star.flickerRate) - 0.5) * 0.008;
    star.flickerValue = constrain(star.flickerValue, 0.08, 1);

    const driftX = sin(frameCount * star.driftSpeed + star.driftPhase) * 0.004;
    const driftY = cos(frameCount * star.driftSpeed * 0.87 + star.driftPhase * 1.37) * 0.0035;
    star.x += star.vx + driftX;
    star.y += star.vy + driftY;
    star.vx += (noise(star.driftPhase, frameCount * 0.001) - 0.5) * 0.00035;
    star.vy += (noise(star.driftPhase + 9.1, frameCount * 0.001) - 0.5) * 0.00035;
    star.vx *= 0.998;
    star.vy *= 0.998;

    if (star.x < -20) star.x = width + 20;
    if (star.x > width + 20) star.x = -20;
    if (star.y < -20) star.y = height + 20;
    if (star.y > height + 20) star.y = -20;
  }
}

function updateStars() {
  const dt = 1;
  for (const star of stars) {
    const dx = star.x - gaze.x;
    const dy = star.y - gaze.y;
    const distanceToSun = Math.max(Math.hypot(dx, dy), 1);
    const influenceRadius = 260;
    const force = Math.max(0, (influenceRadius - distanceToSun) / influenceRadius);

    if (force > 0) {
      const push = force * force * 1.08;
      star.vx += (dx / distanceToSun) * push * 0.5 * dt;
      star.vy += (dy / distanceToSun) * push * 0.5 * dt;
      star.spinV += push * 0.01;
      star.brightness = Math.min(1, star.brightness + push * 0.04);
    }

    const wander = 0.012;
    star.vx += (noise(star.seed, frameCount * 0.008) - 0.5) * wander;
    star.vy += (noise(star.seed + 20, frameCount * 0.008) - 0.5) * wander;

    star.vx += (width * 0.5 - star.x) * 0.0000012;
    star.vy += (height * 0.5 - star.y) * 0.0000012;

    star.x += star.vx * dt;
    star.y += star.vy * dt;
    star.spin += star.spinV;

    star.vx *= 0.989;
    star.vy *= 0.989;
    star.spinV *= 0.996;
    star.brightness *= 0.995;
  }

  resolveStarCollisions();
  respawnStars();
}

function resolveStarCollisions() {
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const a = stars[i];
      const b = stars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.max(Math.hypot(dx, dy), 0.001);
      const minDist = (a.size + b.size) * 0.55;

      if (dist >= minDist) continue;

      const overlap = minDist - dist;
      const nx = dx / dist;
      const ny = dy / dist;
      const push = overlap * 0.018;

      a.vx -= nx * push;
      a.vy -= ny * push;
      b.vx += nx * push;
      b.vy += ny * push;

      const tangentX = -ny;
      const tangentY = nx;
      const aTangent = a.vx * tangentX + a.vy * tangentY;
      const bTangent = b.vx * tangentX + b.vy * tangentY;
      const exchange = (bTangent - aTangent) * 0.03;

      a.vx += tangentX * exchange;
      a.vy += tangentY * exchange;
      b.vx -= tangentX * exchange;
      b.vy -= tangentY * exchange;

      a.spinV += random(-0.004, 0.004);
      b.spinV += random(-0.004, 0.004);
    }
  }
}

function respawnStars() {
  const minCount = 16;
  const maxCount = 22;
  let removedCount = 0;

  for (let i = stars.length - 1; i >= 0; i--) {
    const star = stars[i];
    const outOfBounds =
      star.x < -120 ||
      star.x > width + 120 ||
      star.y < -120 ||
      star.y > height + 120;

    if (outOfBounds && stars.length > minCount) {
      stars.splice(i, 1);
      removedCount += 1;
    }
  }

  while (removedCount > 0) {
    stars.push(spawnStarFromEdge());
    removedCount -= 1;
  }

  while (stars.length < minCount) {
    stars.push(spawnStarFromEdge());
  }

  while (stars.length < randomInt(minCount, maxCount)) {
    stars.push(spawnStarFromEdge());
  }

  while (stars.length > maxCount) {
    stars.splice(floor(random(stars.length)), 1);
  }
}

function spawnStarFromEdge() {
  const palette = pickStarPalette();
  const side = floor(random(4));
  let x;
  let y;
  let targetX = width * 0.5;
  let targetY = height * 0.5;

  if (side === 0) {
    x = -random(30, 120);
    y = random(height);
    targetY = random(height * 0.28, height * 0.72);
  } else if (side === 1) {
    x = width + random(30, 120);
    y = random(height);
    targetY = random(height * 0.28, height * 0.72);
  } else if (side === 2) {
    x = random(width);
    y = -random(30, 120);
    targetX = random(width * 0.28, width * 0.72);
  } else {
    x = random(width);
    y = height + random(30, 120);
    targetX = random(width * 0.28, width * 0.72);
  }

  const dx = targetX - x;
  const dy = targetY - y;
  const dist = Math.max(Math.hypot(dx, dy), 0.001);
  const speed = random(0.03, 0.085);

  return {
    x,
    y,
    vx: (dx / dist) * speed,
    vy: (dy / dist) * speed,
    size: random(10, 18),
    spin: random(TWO_PI),
    spinV: random(-0.01, 0.01),
    seed: random(1000),
    brightness: random(0.6, 0.95),
    mass: random(0.9, 1.7),
    r: palette.r,
    g: palette.g,
    b: palette.b,
    hueShift: random(1),
  };
}

function pickStarPalette() {
  const palettes = [
    { r: 255, g: 190, b: 112 },
    { r: 255, g: 150, b: 120 },
    { r: 175, g: 210, b: 255 },
    { r: 222, g: 190, b: 255 },
    { r: 255, g: 235, b: 160 },
    { r: 150, g: 235, b: 220 },
  ];
  return palettes[floor(random(palettes.length))];
}

function randomInt(min, max) {
  return floor(random(min, max + 1));
}

function drawSoftGradient(x, y, w, h, innerColor, outerColor, intensity) {
  const steps = 20;
  for (let i = 0; i < steps; i++) {
    const t = i / max(steps - 1, 1);
    const c = lerpColor(innerColor, outerColor, t);
    fill(red(c), green(c), blue(c), 255 * intensity * (1 - t * 0.72));
    noStroke();
    const margin = lerp(0, w * 0.12, t);
    rect(x + margin, y + margin, w - margin * 2, h - margin * 2, w * 0.5);
  }
}

function estimateHeadPose(landmarks) {
  const leftEye = landmarks[HEAD_KEYPOINTS.leftEyeOuter];
  const rightEye = landmarks[HEAD_KEYPOINTS.rightEyeOuter];
  const nose = landmarks[HEAD_KEYPOINTS.noseTip];
  const forehead = landmarks[HEAD_KEYPOINTS.forehead];
  const chin = landmarks[HEAD_KEYPOINTS.chin];
  const mouthLeft = landmarks[HEAD_KEYPOINTS.mouthLeft];
  const mouthRight = landmarks[HEAD_KEYPOINTS.mouthRight];

  const eyeCenter = midpoint(leftEye, rightEye);
  const mouthCenter = midpoint(mouthLeft, mouthRight);
  const faceCenter = midpoint(eyeCenter, mouthCenter);
  const faceWidth = Math.max(distance(leftEye, rightEye), 0.0001);
  const faceHeight = Math.max(distance(forehead, chin), 0.0001);

  const yaw = constrain((nose.x - faceCenter.x) / (faceWidth * 0.55), -1, 1);
  const pitch = constrain((nose.y - eyeCenter.y) / (faceHeight * 0.42), -1, 1);
  const roll = constrain((rightEye.y - leftEye.y) / (faceWidth * 0.35), -1, 1);

  return {
    yaw,
    pitch: constrain(pitch - roll * 0.15, -1, 1),
    roll,
    center: faceCenter,
  };
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5,
    z: ((a.z ?? 0) + (b.z ?? 0)) * 0.5,
  };
}

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
