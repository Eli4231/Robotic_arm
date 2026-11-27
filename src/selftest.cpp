#include <Arduino.h>
#include <ESP32Servo.h>
#include <esp_system.h>

// Automated self-test (built only by the "selftest" environment; the normal firmware is main.cpp).
// Waits for "go" on Serial, then moves every joint ONLY inside the ranges already measured by hand,
// because the test can't see the arm and can't tell when a joint hits a mechanical stop.
// Output lines meant for the report:  RESULT <test> <PASS|FAIL|SKIP> <details>
// Press x at any time to release every servo and stop the test.

struct Joint {
  const char *name;
  int pin;
  int minAngle;
  int maxAngle;
  int start;
  Servo servo;
  int angle;
};

Joint joints[] = {
    {"base", 16, 25, 105, 90},
    {"shoulder", 17, 90, 97, 90},
    {"elbow", 18, 78, 86, 86},
    {"claw", 5, 62, 87, 62},
};
const int COUNT = sizeof(joints) / sizeof(joints[0]);
Joint &base = joints[0];
Joint &shoulder = joints[1];
Joint &elbow = joints[2];
Joint &claw = joints[3];

const int JOY_X_PIN = 34;
const int JOY_Y_PIN = 35;
const int JOY_SW_PIN = 32;
const int MS_PER_DEGREE = 30;

bool aborted = false;

const char *resetReasonName(esp_reset_reason_t r) {
  switch (r) {
    case ESP_RST_POWERON: return "power-on / EN button";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "crash (panic)";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "BROWNOUT (supply voltage dropped)";
    default: return "other";
  }
}

void releaseAll() {
  for (int i = 0; i < COUNT; i++) joints[i].servo.detach();
}

// Returns true if x was pressed: everything is released and the test stops.
bool checkAbort() {
  while (Serial.available()) {
    int c = Serial.read();
    if (c == 'x' || c == 'X' || c > 126) {
      releaseAll();
      aborted = true;
      Serial.println("ABORTED by x - all servos released");
    }
  }
  return aborted;
}

void attachJoint(Joint &j) {
  j.angle = constrain(j.start, j.minAngle, j.maxAngle);
  j.servo.setPeriodHertz(50);
  j.servo.attach(j.pin, 500, 2400);
  j.servo.write(j.angle);
}

// Moves several joints at once, one degree per step each, never outside their measured range.
bool moveTogether(Joint *list[], const int targets[], int n) {
  int goal[4];
  for (int k = 0; k < n; k++) goal[k] = constrain(targets[k], list[k]->minAngle, list[k]->maxAngle);
  while (true) {
    bool done = true;
    for (int k = 0; k < n; k++) {
      Joint &j = *list[k];
      if (j.angle == goal[k]) continue;
      done = false;
      j.angle += (goal[k] > j.angle) ? 1 : -1;
      j.servo.write(j.angle);
    }
    if (done) return true;
    delay(MS_PER_DEGREE);
    if (checkAbort()) return false;
  }
}

bool moveTo(Joint &j, int target) {
  Joint *list[] = {&j};
  int from = j.angle;
  unsigned long t0 = millis();
  if (!moveTogether(list, &target, 1)) return false;
  Serial.printf("MOVE %s %d -> %d (%lu ms)\n", j.name, from, j.angle, millis() - t0);
  return true;
}

void testJoystickAtRest() {
  long sumX = 0, sumY = 0;
  int minX = 4095, maxX = 0, minY = 4095, maxY = 0;
  const int N = 200;
  for (int i = 0; i < N; i++) {
    int x = analogRead(JOY_X_PIN);
    int y = analogRead(JOY_Y_PIN);
    sumX += x;
    sumY += y;
    minX = min(minX, x);
    maxX = max(maxX, x);
    minY = min(minY, y);
    maxY = max(maxY, y);
    delay(5);
  }
  int avgX = sumX / N, avgY = sumY / N;
  // Center on 3.3V is about 1850; noise was about +-20 when first measured.
  bool okX = avgX > 1300 && avgX < 2400 && maxX - minX < 150;
  bool okY = avgY > 1300 && avgY < 2400 && maxY - minY < 150;
  Serial.printf("RESULT joystick_x_rest %s avg=%d min=%d max=%d\n", okX ? "PASS" : "FAIL", avgX, minX, maxX);
  Serial.printf("RESULT joystick_y_rest %s avg=%d min=%d max=%d\n", okY ? "PASS" : "FAIL", avgY, minY, maxY);
  bool pressed = digitalRead(JOY_SW_PIN) == LOW;
  Serial.printf("RESULT button_rest %s %s\n", pressed ? "FAIL" : "PASS",
                pressed ? "reads pressed while untouched" : "reads released while untouched");
}

bool testJoint(Joint &j, int a, int b) {
  attachJoint(j);
  Serial.printf("INFO %s attached at %d, range %d-%d\n", j.name, j.angle, j.minAngle, j.maxAngle);
  delay(300);
  unsigned long t0 = millis();
  bool ok = moveTo(j, a) && moveTo(j, b) && moveTo(j, j.start);
  if (!ok) return false;
  Serial.printf("RESULT move_%s PASS %d->%d->%d->%d in %lu ms\n", j.name, j.start, a, b, j.start, millis() - t0);
  return true;
}

// Several servos starting at once draw the most current; a weak supply shows up as a brownout reset.
bool testPowerUnderLoad() {
  Joint *list[] = {&base, &shoulder, &claw};
  const int out[] = {60, 97, 87};
  const int back[] = {90, 90, 62};
  unsigned long t0 = millis();
  for (int rep = 0; rep < 2; rep++) {
    if (!moveTogether(list, out, 3) || !moveTogether(list, back, 3)) return false;
  }
  Serial.printf("RESULT power_three_servos PASS no reset while base+shoulder+claw moved together (%lu ms)\n",
                millis() - t0);
  return true;
}

void testJoystickInteractive() {
  Serial.println("INFO interactive window: move the stick to all sides and click the button (10 s)");
  int minX = 4095, maxX = 0, minY = 4095, maxY = 0, presses = 0;
  bool wasPressed = false;
  unsigned long t0 = millis();
  while (millis() - t0 < 10000) {
    if (checkAbort()) return;
    int x = analogRead(JOY_X_PIN);
    int y = analogRead(JOY_Y_PIN);
    minX = min(minX, x);
    maxX = max(maxX, x);
    minY = min(minY, y);
    maxY = max(maxY, y);
    bool pressed = digitalRead(JOY_SW_PIN) == LOW;
    if (pressed && !wasPressed) presses++;
    wasPressed = pressed;
    delay(20);
  }
  auto axisResult = [](const char *name, int lo, int hi) {
    if (hi - lo < 300) {
      Serial.printf("RESULT %s SKIP stick not moved (min=%d max=%d)\n", name, lo, hi);
    } else {
      bool full = lo < 300 && hi > 3800;
      Serial.printf("RESULT %s %s min=%d max=%d\n", name, full ? "PASS" : "FAIL", lo, hi);
    }
  };
  axisResult("joystick_x_travel", minX, maxX);
  axisResult("joystick_y_travel", minY, maxY);
  if (presses == 0) {
    Serial.println("RESULT button_press SKIP not pressed during the window");
  } else {
    Serial.printf("RESULT button_press PASS %d presses detected\n", presses);
  }
}

void runTests() {
  aborted = false;
  Serial.println("TEST START");
  testJoystickAtRest();
  if (!testJoint(base, 25, 105)) return;
  if (!testJoint(claw, 87, 62)) return;
  if (!testJoint(shoulder, 97, 90)) return;
  if (!testJoint(elbow, 78, 86)) return;
  if (!testPowerUnderLoad()) return;
  testJoystickInteractive();
  releaseAll();
  Serial.println("TEST DONE - all servos released");
}

void setup() {
  Serial.begin(115200);
  pinMode(JOY_SW_PIN, INPUT_PULLUP);
  delay(500);
  esp_reset_reason_t r = esp_reset_reason();
  Serial.printf("\nSELFTEST READY reset_reason=%s\n", resetReasonName(r));
  Serial.printf("RESULT last_reset %s %s\n", r == ESP_RST_BROWNOUT ? "FAIL" : "PASS", resetReasonName(r));
}

void loop() {
  static String line;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      line.trim();
      if (line == "go") runTests();
      else if (line == "?") Serial.println("SELFTEST READY");
      line = "";
    } else {
      line += c;
    }
  }
}
