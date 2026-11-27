#include <Arduino.h>
#include <ESP32Servo.h>

// Claw setup (built only by the "clawsetup" environment). Only the claw servo gets a signal.
// 1. On power-up the claw servo goes to MID and holds it: re-attach the claw horn there with the jaws
//    half open, so the servo has room to both open and close.
// 2. Then the joystick Y axis moves the claw slowly to find where it is open and where the jaws
//    almost touch. The angle is printed; press x in the Serial Monitor to release the servo.

const int CLAW_PIN = 5;
const int MID = 75;
const int MIN_ANGLE = 40;   // wide on purpose to re-measure; stop yourself before anything presses
const int MAX_ANGLE = 110;
const int JOY_Y_PIN = 35;
const int DEADZONE = 100;
const int MS_PER_DEGREE = 60;  // slow: about 16 deg/sec

Servo claw;
int angle = MID;
int centerY;
bool released = false;

void setup() {
  Serial.begin(115200);
  delay(500);
  centerY = analogRead(JOY_Y_PIN);  // stick must be untouched at startup
  claw.setPeriodHertz(50);
  claw.attach(CLAW_PIN, 500, 2400);
  claw.write(angle);
  Serial.printf("\nCLAW SETUP: holding %d. Joystick Y center=%d. Press x to release.\n", angle, centerY);
}

void loop() {
  if (Serial.available()) {
    int c = Serial.read();
    if (c == 'x' || c == 'X' || c > 126) {
      claw.detach();
      released = true;
      Serial.println("Claw released. Press EN/RST to start again.");
    }
  }
  if (released) return;

  static unsigned long lastStep = 0;
  if (millis() - lastStep < MS_PER_DEGREE) return;
  lastStep = millis();

  int offset = analogRead(JOY_Y_PIN) - centerY;
  if (abs(offset) >= DEADZONE) {
    int next = constrain(angle + (offset > 0 ? 1 : -1), MIN_ANGLE, MAX_ANGLE);
    if (next != angle) {
      angle = next;
      claw.write(angle);
      Serial.printf("claw=%d\n", angle);
    }
  }
}
