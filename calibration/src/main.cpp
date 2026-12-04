// Joint calibration: six servos on PCA9685 channels 0-5, driven from the Serial Monitor.
//   1..6   select a joint (does not move anything)
//   s      start the selected joint at 1500 us. While OFF it JUMPS there; while on it returns slowly
//   a / d  move the selected joint 10 us down / up
//   any other key (including space) turns ALL signals off, so the arm may drop
// Joints that were already started keep holding while you work on another one.
// Resetting the ESP32 does not power-cycle the PCA9685, so the emergency stop is unplugging the supply.
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

const char *const NAMES[] = {"base", "shoulder", "elbow", "wrist pitch", "wrist roll", "claw"};
const int JOINTS = 6;  // joint i is on channel i
const int START_US = 1500;
const int MIN_US[] = {600, 600, 600, 500, 600, 600};  // wrist pitch had room below 600
const int MAX_US = 2500;
const int STEP_US = 10;

Adafruit_PWMServoDriver pwm;  // address 0x40
bool driverFound = false;
int selected = 0;
bool active[JOINTS] = {};
int pulseUs[JOINTS] = {};

void allOff() {
  for (uint8_t ch = 0; ch < 16; ch++) pwm.setPWM(ch, 0, 4096);  // 4096 = full off
  for (bool &a : active) a = false;
}

void printSelected() {
  if (active[selected]) {
    Serial.printf("%d %s = %d us\n", selected + 1, NAMES[selected], pulseUs[selected]);
  } else {
    Serial.printf("%d %s is OFF (s starts it)\n", selected + 1, NAMES[selected]);
  }
}

void writeSelected(int us) {
  pulseUs[selected] = constrain(us, MIN_US[selected], MAX_US);
  active[selected] = true;
  pwm.writeMicroseconds(selected, pulseUs[selected]);
  printSelected();
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(21, 22);  // SDA, SCL
  Wire.beginTransmission(0x40);
  driverFound = Wire.endTransmission() == 0;
  if (!driverFound) {
    Serial.println("\nPCA9685 NOT found at 0x40. Check VCC, GND, SDA=21, SCL=22, then press EN.");
    return;
  }
  pwm.begin();
  pwm.setOscillatorFrequency(27000000);  // measured limits depend on this value: keep it everywhere
  pwm.setPWMFreq(50);
  allOff();
  Serial.println("\nPCA9685 found. All OFF. 1-6=joint  s=start  a/d=move  space=all off");
  printSelected();
}

void loop() {
  if (!driverFound || !Serial.available()) return;
  int c = Serial.read();
  if (c == '\r' || c == '\n') return;
  if (c >= '1' && c < '1' + JOINTS) {
    selected = c - '1';
    printSelected();
  } else if (c == 's') {
    // Any key sent while returning stops the ramp and is then handled normally.
    while (active[selected] && pulseUs[selected] != START_US && !Serial.available()) {
      writeSelected(pulseUs[selected] + constrain(START_US - pulseUs[selected], -STEP_US, STEP_US));
      delay(50);
    }
    if (!Serial.available()) writeSelected(START_US);
  } else if (c == 'a' || c == 'd') {
    if (active[selected]) {
      writeSelected(pulseUs[selected] + (c == 'd' ? STEP_US : -STEP_US));
    } else {
      printSelected();
    }
  } else {
    allOff();
    Serial.println("ALL OFF");
  }
}
