// Motion test: the phone app works as before, but the servos follow the commanded position
// with an acceleration ramp, updated every 20 ms (one 50 Hz servo frame), and a bit faster.
// Serial Monitor (works without the app):
//   1..6   select a joint (does not move anything)
//   t      sweep the selected joint a little both ways and back
//   space  stop the sweep
//   x      release every servo (emergency); press EN/RST to start again
#include <Arduino.h>
#include <Adafruit_PWMServoDriver.h>
#include <WebSocketsServer.h>
#include <WiFi.h>
#include <Wire.h>
#include <math.h>

#include "ArmController.h"
#include "Protocol.h"
#include "arm_limits.h"
#include "secrets.h"

// ---- Tuning -------------------------------------------------------------------------------
const int STEP_US = 6;  // every STEP_MS: 300 us/s (the real firmware: 10 us every 50 ms = 200 us/s)
const int STEP_MS = 20;
const int JOG_TIMEOUT_MS = 450;     // real firmware: 300. Rides over short Wi-Fi gaps without stopping
const float MAX_SPEED = 400;        // us/s the servo output may reach while catching up
const float START_SPEED = 150;      // us/s while moving to the home pose after a reset
const float ACCEL = 1200;           // us/s^2. Lower = softer, but travels further after release
// -------------------------------------------------------------------------------------------

const int SDA_PIN = 21;
const int SCL_PIN = 22;
const uint8_t PCA_ADDRESS = 0x40;
const float OSCILLATOR_HZ = 27000000;  // the measured limits depend on this value
const int SERVO_START_MS = 400;
const int STATE_MS = 200;
const int NO_OWNER = -1;

ArmConfig testConfig() {
  ArmConfig config = ARM_CONFIG;
  config.stepUs = STEP_US;
  config.stepMs = STEP_MS;
  config.jogTimeoutMs = JOG_TIMEOUT_MS;
  return config;
}

ArmController arm(testConfig());
WebSocketsServer webSocket(81);
Adafruit_PWMServoDriver pwm;
bool driverFound = false;
bool released = false;
bool homing = true;
int owner = NO_OWNER;

float pos[JOINT_COUNT];  // where the servo is told to be now
float vel[JOINT_COUNT];  // us/s
int written[JOINT_COUNT];

int selected = 0;
int sweepPhase = -1;  // -1: no sweep
unsigned long sweepStart = 0;

// Moves pos[i] toward the controller's position: accelerates, then brakes so it arrives at rest.
void follow(int i) {
  const float dt = STEP_MS / 1000.0f;
  float distance = arm.position(static_cast<JointId>(i)) - pos[i];
  float limit = homing ? START_SPEED : MAX_SPEED;
  float half = ACCEL * dt / 2;  // makes the braking curve fit 20 ms steps, so there is no jolt on arrival
  float wanted = copysignf(fminf(limit, sqrtf(half * half + 2 * ACCEL * fabsf(distance)) - half), distance);
  vel[i] += constrain(wanted - vel[i], -ACCEL * dt, ACCEL * dt);
  float move = vel[i] * dt;
  // Snap only when nearly at rest. A reversing target can pass pos while it is still moving fast,
  // and zeroing the speed there would jolt the joint.
  if (move * distance >= 0 && fabsf(move) >= fabsf(distance) && fabsf(vel[i]) <= 2 * ACCEL * dt) {
    pos[i] += distance;
    vel[i] = 0;
  } else {
    pos[i] += move;
  }
  pos[i] = constrain(pos[i], (float)ARM_LIMITS[i].min, (float)ARM_LIMITS[i].max);
}

void updateServos() {
  static unsigned long last = 0;
  if (millis() - last < (unsigned long)STEP_MS) return;
  last = millis();
  if (arm.estopped()) {  // freeze where the servos are right now
    for (float &v : vel) v = 0;
    return;
  }
  bool moving = false;
  for (int i = 0; i < JOINT_COUNT; i++) {
    follow(i);
    if (vel[i] != 0) moving = true;
    int us = lroundf(pos[i]);
    if (us != written[i]) {
      pwm.writeMicroseconds(i, us);
      written[i] = us;
    }
  }
  if (!moving) homing = false;
}

// The PCA9685 keeps its outputs when only the ESP32 resets, so the current pose can be read back
// and the arm eases from there instead of jumping.
void startServos() {
  float usPerTick = 1000000.0f * (pwm.readPrescale() + 1) / OSCILLATOR_HZ;
  for (int i = 0; i < JOINT_COUNT; i++) {
    uint16_t ticks = pwm.getPWM(i, true);
    float us = (ticks + 0.5f) * usPerTick;
    bool known = ticks > 0 && ticks < 4096 && us > ARM_LIMITS[i].min - 10 && us < ARM_LIMITS[i].max + 10;
    pos[i] = known ? constrain(us, (float)ARM_LIMITS[i].min, (float)ARM_LIMITS[i].max)
                   : arm.position(static_cast<JointId>(i));
    vel[i] = 0;
    written[i] = lroundf(pos[i]);
    pwm.writeMicroseconds(i, written[i]);
    Serial.printf("joint %d: %d us (%s)\n", i + 1, written[i], known ? "read back" : "home");
    if (!known) delay(SERVO_START_MS);  // one at a time, so the supply isn't hit by all six
  }
}

void runSweep() {
  // Half a swing up, a full swing down, half a swing back up.
  static const int DIRS[] = {1, -1, 1};
  static const unsigned long MS[] = {700, 1400, 700};
  static unsigned long lastJog = 0;
  if (sweepPhase < 0) return;
  if (millis() - sweepStart >= MS[sweepPhase]) {
    sweepStart = millis();
    lastJog = 0;
    if (++sweepPhase == 3) {
      sweepPhase = -1;
      arm.stop();
      Serial.println("Sweep done.");
      return;
    }
  }
  if (millis() - lastJog >= 100) {
    lastJog = millis();
    arm.jog(static_cast<JointId>(selected), DIRS[sweepPhase], millis());
  }
}

void releaseAll() {
  if (driverFound) {
    for (uint8_t ch = 0; ch < 16; ch++) pwm.setPWM(ch, 0, 4096);  // 4096 = full off
  }
  released = true;
  Serial.println("All servos released. Press EN/RST to start again.");
}

void readSerial() {
  if (!Serial.available()) return;
  int c = Serial.read();
  if (c == '\r' || c == '\n') return;
  if (c == 'x' || c == 'X' || c > 126) {  // > 126: same key typed with a Hebrew keyboard
    releaseAll();
  } else if (c >= '1' && c < '1' + JOINT_COUNT) {
    selected = c - '1';
    Serial.printf("Joint %d selected.\n", selected + 1);
  } else if (c == 't' && owner == NO_OWNER && driverFound && !released) {
    sweepPhase = 0;
    sweepStart = millis();
    Serial.printf("Sweeping joint %d.\n", selected + 1);
  } else if (c == ' ') {
    sweepPhase = -1;
    arm.stop();
    Serial.println("Stopped.");
  }
}

// Halts the arm first: talking to a dead connection can block for seconds.
void dropOwner() {
  if (owner == NO_OWNER) return;
  int client = owner;
  owner = NO_OWNER;
  arm.disconnect();
  Serial.println("App disconnected, arm stopped.");
  webSocket.disconnect(client);
}

void onWebSocketEvent(uint8_t client, WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) {
    if (arm.connect(millis())) {
      owner = client;
      sweepPhase = -1;
      Serial.println("App connected.");
    } else {
      webSocket.sendTXT(client, "{\"type\":\"busy\"}");
      webSocket.disconnect(client);
    }
  } else if (client != owner) {
    return;
  } else if (type == WStype_DISCONNECTED) {
    owner = NO_OWNER;
    arm.disconnect();
    Serial.println("App disconnected, arm stopped.");
  } else if (type == WStype_TEXT) {
    arm.touch(millis());
    handleMessage(arm, reinterpret_cast<const char *>(payload), length, millis());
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
  delay(500);
  Serial.println("\n=== smooth-test firmware ===");

  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.beginTransmission(PCA_ADDRESS);
  driverFound = Wire.endTransmission() == 0;
  if (driverFound) {
    pwm.begin();
    pwm.setOscillatorFrequency(OSCILLATOR_HZ);
    pwm.setPWMFreq(50);
    startServos();
  } else {
    Serial.println("PCA9685 NOT found at 0x40: no servo will move. Check wiring and press EN.");
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  webSocket.begin();
  webSocket.onEvent(onWebSocketEvent);
  Serial.println("1-6=joint  t=sweep  space=stop  x=release all servos");
}

void loop() {
  readSerial();
  reportWiFi();
  webSocket.loop();
  if (arm.clientTimedOut(millis())) dropOwner();
  if (!released) {
    runSweep();
    arm.tick(millis());
    if (driverFound) updateServos();
  }
  sendState();
}
