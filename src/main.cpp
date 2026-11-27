#include <Arduino.h>
#include <ESP32Servo.h>

// Joystick control limited to the ranges measured during calibration.
//   X axis          turns the base
//   Y axis          moves the shoulder or the elbow (whichever is active)
//   short press     opens / closes the claw
//   long press      switches Y between shoulder and elbow
// Pressing x in the Serial Monitor releases every servo (emergency); press EN/RST to start again.

struct Joint {
  const char *name;
  int pin;
  int minAngle;  // measured stop + a small margin, so the servo never holds against the stop
  int maxAngle;
  Servo servo;
  int angle;
};

Joint base = {"base", 16, 25, 105};          // measured 20-110
// Shoulder and elbow: limits opened up on purpose to re-measure them (earlier 89-98 / 77-87 seemed too
// small). 10-170 rather than 0-180 keeps away from the servo's own internal end stops.
// Narrow these again once the real stops are known.
Joint shoulder = {"shoulder", 17, 10, 170};
Joint elbow = {"elbow", 18, 10, 170};
Joint claw = {"claw", 5, 62, 87};            // measured: 60 open, jaws touch at 90

const int CLAW_OPEN = 62;
const int CLAW_CLOSED = 87;  // just before the jaws touch, so the servo doesn't squeeze itself

const int JOY_X_PIN = 34;   // VRx, ADC1 input only
const int JOY_Y_PIN = 35;   // VRy, ADC1 input only
const int JOY_SW_PIN = 32;  // button, LOW when pressed
const int DEADZONE = 100;   // measured noise is about +-20
const int MS_PER_DEGREE = 50;    // 20 deg/sec while the stick is pushed; the ranges are small
const int LONG_PRESS_MS = 600;

Joint *yJoint = &shoulder;
int clawTarget = CLAW_OPEN;
int centerX;
int centerY;
bool xOk;
bool yOk;
bool released = false;

// On 3.3V the resting center is about 1850. Around 3100 means VCC is on 5V; near 0 means a loose wire.
bool centerLooksRight(int center) {
  return center > 1300 && center < 2400;
}

void startJoint(Joint &j, int startAngle) {
  j.angle = constrain(startAngle, j.minAngle, j.maxAngle);
  j.servo.setPeriodHertz(50);
  j.servo.attach(j.pin, 500, 2400);
  j.servo.write(j.angle);
}

void moveJoint(Joint &j, int step) {
  int next = constrain(j.angle + step, j.minAngle, j.maxAngle);
  if (next != j.angle) {
    j.angle = next;
    j.servo.write(next);
  }
}

int stepFromStick(int raw, int center) {
  int offset = raw - center;
  if (abs(offset) < DEADZONE) return 0;
  return offset > 0 ? 1 : -1;
}

void releaseAll() {
  base.servo.detach();
  shoulder.servo.detach();
  elbow.servo.detach();
  claw.servo.detach();
  released = true;
  Serial.println("All servos released. Press EN/RST to start again.");
}

// Short press toggles the claw; holding the button switches which joint Y drives.
void handleButton() {
  static bool wasPressed = false;
  static unsigned long pressStart = 0;
  static bool longHandled = false;
  bool pressed = digitalRead(JOY_SW_PIN) == LOW;

  if (pressed && !wasPressed) {
    pressStart = millis();
    longHandled = false;
  }
  if (pressed && !longHandled && millis() - pressStart >= LONG_PRESS_MS) {
    longHandled = true;
    yJoint = (yJoint == &shoulder) ? &elbow : &shoulder;
    Serial.printf("Y now moves the %s\n", yJoint->name);
  }
  if (!pressed && wasPressed && !longHandled) {
    clawTarget = (clawTarget == CLAW_OPEN) ? CLAW_CLOSED : CLAW_OPEN;
    Serial.println(clawTarget == CLAW_OPEN ? "Claw opening" : "Claw closing");
  }
  wasPressed = pressed;
}

void setup() {
  Serial.begin(115200);
  pinMode(JOY_SW_PIN, INPUT_PULLUP);
  delay(500);

  // The stick must be untouched at startup so its resting position is read as center.
  centerX = analogRead(JOY_X_PIN);
  centerY = analogRead(JOY_Y_PIN);
  xOk = centerLooksRight(centerX);
  yOk = centerLooksRight(centerY);
  Serial.printf("\nJoystick center: X=%d (%s)  Y=%d (%s)\n", centerX, xOk ? "OK" : "BAD - base disabled",
                centerY, yOk ? "OK" : "BAD - shoulder/elbow disabled");

  // A joint whose axis isn't working stays without signal instead of reacting to a floating input.
  if (xOk) startJoint(base, 90);
  if (yOk) {
    startJoint(shoulder, 90);
    startJoint(elbow, 90);
  }
  startJoint(claw, 90);  // assembled at 90 (closed); clamped to 87 and then opens slowly below
  Serial.println("X=base, Y=shoulder (hold button to switch to elbow), click=claw. Press x here to release all.");
}

void loop() {
  if (Serial.available()) {
    int c = Serial.read();
    if (c == 'x' || c == 'X' || c > 126) releaseAll();  // > 126: same key typed with a Hebrew keyboard
  }
  if (released) return;

  static unsigned long lastStep = 0;
  if (millis() - lastStep < MS_PER_DEGREE) return;
  lastStep = millis();  // the 50ms tick also debounces the button

  int rawX = analogRead(JOY_X_PIN);
  int rawY = analogRead(JOY_Y_PIN);
  if (xOk) moveJoint(base, stepFromStick(rawX, centerX));
  if (yOk) moveJoint(*yJoint, stepFromStick(rawY, centerY));

  handleButton();
  if (claw.angle != clawTarget) moveJoint(claw, clawTarget > claw.angle ? 1 : -1);

  static unsigned long lastPrint = 0;
  if (millis() - lastPrint >= 300) {
    lastPrint = millis();
    Serial.printf("joy X=%4d Y=%4d  ->  base=%3d shoulder=%3d elbow=%3d claw=%3d  (Y: %s)\n", rawX, rawY,
                  base.angle, shoulder.angle, elbow.angle, claw.angle, yJoint->name);
  }
}
