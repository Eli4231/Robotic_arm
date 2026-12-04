#include <Arduino.h>
#include <Adafruit_PWMServoDriver.h>
#include <WebSocketsServer.h>
#include <WiFi.h>
#include <Wire.h>

#include "ArmController.h"
#include "Protocol.h"
#include "arm_limits.h"
#include "secrets.h"

// The arm is controlled by the app over WebSocket (port 81). While no app is connected
// the joystick works, if JOYSTICK_ENABLED (it reaches base, shoulder/elbow and claw, not the wrist):
//   X axis          turns the base
//   Y axis          moves the shoulder or the elbow (whichever is active)
//   short press     opens / closes the claw
//   long press      switches Y between shoulder and elbow
// Pressing x in the Serial Monitor releases every servo (emergency); press EN/RST to start again.
// The six servos are on PCA9685 channels 0-5. The PCA9685 keeps its outputs when only the ESP32 resets,
// so the hardware emergency stop is unplugging the servo supply.

// Off: no joystick is wired to this arm, and floating inputs could move it. Set true after wiring one.
const bool JOYSTICK_ENABLED = false;
const int SDA_PIN = 21;
const int SCL_PIN = 22;
const uint8_t PCA_ADDRESS = 0x40;
const int SERVO_START_MS = 400;  // joints start one at a time, so the supply isn't hit by all six
const int JOY_X_PIN = 34;                             // VRx, ADC1 input only (works with WiFi on)
const int JOY_Y_PIN = 35;                             // VRy, ADC1 input only
const int JOY_SW_PIN = 32;                            // button, LOW when pressed
const int DEADZONE = 100;
const int JOY_SAMPLE_MS = 50;  // also debounces the button
const int LONG_PRESS_MS = 600;
const int STATE_MS = 200;
const int NO_OWNER = -1;

ArmController arm(ARM_CONFIG);
WebSocketsServer webSocket(81);
Adafruit_PWMServoDriver pwm;
bool driverFound = false;
int written[JOINT_COUNT];
int owner = NO_OWNER;  // client number of the app in control
int centerX;
int centerY;
bool xOk;
bool yOk;
bool released = false;

// On 3.3V the resting center is about 1850. Around 3100 means VCC is on 5V; near 0 means a loose wire.
bool centerLooksRight(int center) { return center > 1300 && center < 2400; }

int stepFromStick(int raw, int center) {
  int offset = raw - center;
  if (abs(offset) < DEADZONE) return 0;
  return offset > 0 ? 1 : -1;
}

// Halts the arm first: talking to a dead connection can block for seconds.
void dropOwner() {
  if (owner == NO_OWNER) return;
  int client = owner;
  owner = NO_OWNER;
  arm.disconnect();
  Serial.println("App disconnected, joystick control.");
  webSocket.disconnect(client);
}

void onWebSocketEvent(uint8_t client, WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) {
    if (arm.connect(millis())) {
      owner = client;
      Serial.println("App connected.");
    } else {
      webSocket.sendTXT(client, "{\"type\":\"busy\"}");
      webSocket.disconnect(client);
    }
  } else if (client != owner) {
    return;  // a rejected client must not affect the one in control
  } else if (type == WStype_DISCONNECTED) {
    owner = NO_OWNER;
    arm.disconnect();
    Serial.println("App disconnected, joystick control.");
  } else if (type == WStype_TEXT) {
    arm.touch(millis());
    handleMessage(arm, reinterpret_cast<const char *>(payload), length, millis());
  }
}

void releaseAll() {
  if (driverFound) {
    for (uint8_t ch = 0; ch < 16; ch++) pwm.setPWM(ch, 0, 4096);  // 4096 = full off
  }
  released = true;
  Serial.println("All servos released. Press EN/RST to start again.");
}

void readJoystick() {
  static unsigned long lastSample = 0;
  static bool wasPressed = false;
  static unsigned long pressStart = 0;
  static bool longHandled = false;
  if (millis() - lastSample < JOY_SAMPLE_MS) return;
  lastSample = millis();

  // An axis that isn't working stays still instead of reacting to a floating input.
  arm.setJoystick(xOk ? stepFromStick(analogRead(JOY_X_PIN), centerX) : 0,
                  yOk ? stepFromStick(analogRead(JOY_Y_PIN), centerY) : 0);

  bool pressed = digitalRead(JOY_SW_PIN) == LOW;
  if (pressed && !wasPressed) {
    pressStart = millis();
    longHandled = false;
  }
  if (pressed && !longHandled && millis() - pressStart >= LONG_PRESS_MS) {
    longHandled = true;
    arm.joystickLongPress();
  }
  if (!pressed && wasPressed && !longHandled) arm.joystickShortPress();
  wasPressed = pressed;
}

void writeServos() {
  for (int i = 0; i < JOINT_COUNT; i++) {
    int position = arm.position(static_cast<JointId>(i));
    if (position != written[i]) {
      pwm.writeMicroseconds(i, position);
      written[i] = position;
    }
  }
}

void reportWiFi() {
  static bool wasConnected = false;
  bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wasConnected) {
    Serial.printf("WiFi connected. Enter this address in the app: %s\n", WiFi.localIP().toString().c_str());
  } else if (!connected && wasConnected) {
    Serial.println("WiFi lost, reconnecting...");
  }
  wasConnected = connected;
  if (!connected) dropOwner();
}

void sendState() {
  static unsigned long lastState = 0;
  if (owner == NO_OWNER || millis() - lastState < STATE_MS) return;
  lastState = millis();
  char message[256];
  size_t length = writeState(arm, message, sizeof(message));
  webSocket.sendTXT(owner, message, length);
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
  Serial.printf("\nJoystick center: X=%d (%s)  Y=%d (%s)\n", centerX, xOk ? "OK" : "BAD - disabled", centerY,
                yOk ? "OK" : "BAD - disabled");

  // Same initialisation as calibration/: the measured pulse widths depend on it.
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.beginTransmission(PCA_ADDRESS);
  driverFound = Wire.endTransmission() == 0;
  if (driverFound) {
    pwm.begin();
    pwm.setOscillatorFrequency(27000000);
    pwm.setPWMFreq(50);
    for (int i = 0; i < JOINT_COUNT; i++) {
      written[i] = arm.position(static_cast<JointId>(i));
      pwm.writeMicroseconds(i, written[i]);
      delay(SERVO_START_MS);
    }
  } else {
    Serial.println("PCA9685 NOT found at 0x40: no servo will move. Check wiring and press EN.");
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);  // lower command latency
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);  // not waited for: the joystick works meanwhile
  webSocket.begin();
  webSocket.onEvent(onWebSocketEvent);
  Serial.println("Press x here to release all servos.");
}

void loop() {
  if (Serial.available()) {
    int c = Serial.read();
    if (c == 'x' || c == 'X' || c > 126) releaseAll();  // > 126: same key typed with a Hebrew keyboard
  }
  reportWiFi();
  webSocket.loop();
  if (arm.clientTimedOut(millis())) dropOwner();
  if (!released) {
    if (JOYSTICK_ENABLED) readJoystick();
    arm.tick(millis());
    if (driverFound) writeServos();
  }
  sendState();
}
