// Base servo test: one servo on PCA9685 channel 0, driven from the Serial Monitor.
//   s      go to 1500 us. While OFF the servo JUMPS there; while on it returns slowly
//   a / d  move 10 us down / up
//   any other key (including space) turns the signal off
// Resetting the ESP32 does not power-cycle the PCA9685, so the emergency stop is unplugging the supply.
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>

const uint8_t BASE_CHANNEL = 0;
const int START_US = 1500;
const int MIN_US = 600;  // widened: the base still had room at 1000 and 2000
const int MAX_US = 2400;
const int STEP_US = 10;

Adafruit_PWMServoDriver pwm;  // address 0x40
bool driverFound = false;
bool active = false;
int pulseUs = START_US;

void allOff() {
  for (uint8_t ch = 0; ch < 16; ch++) pwm.setPWM(ch, 0, 4096);  // 4096 = full off
  active = false;
}

void apply() {
  pwm.writeMicroseconds(BASE_CHANNEL, pulseUs);
  Serial.printf("base = %d us\n", pulseUs);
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
  Serial.println("\nPCA9685 found. Servo is OFF. s=start  a/d=move  space=off");
}

void loop() {
  if (!driverFound || !Serial.available()) return;
  int c = Serial.read();
  if (c == '\r' || c == '\n') return;
  if (c == 's') {
    // Any key sent while returning stops the ramp and is then handled normally.
    while (active && pulseUs != START_US && !Serial.available()) {
      pulseUs += constrain(START_US - pulseUs, -STEP_US, STEP_US);
      apply();
      delay(50);
    }
    if (!Serial.available()) {
      pulseUs = START_US;
      active = true;
      apply();
    }
  } else if (active && (c == 'a' || c == 'd')) {
    pulseUs = constrain(pulseUs + (c == 'd' ? STEP_US : -STEP_US), MIN_US, MAX_US);
    apply();
  } else {
    allOff();
    Serial.println("OFF");
  }
}
