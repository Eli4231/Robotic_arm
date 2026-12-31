#include <Adafruit_PWMServoDriver.h>
#include <Arduino.h>
#include <ESPmDNS.h>
#include <WebSocketsClient.h>
#include <WiFi.h>
#include <WiFiMulti.h>
#include <Wire.h>

#include "Robot.h"
#include "RobotProtocol.h"
#include "arm_limits.h"
#include "root_certificates.h"
#include "secrets.h"

// The arm works for the task server (server/): it connects to it, performs one action at a time and reports.
// All rules are in lib/robot. This file only connects them to the servos and to the network:
//   moveTask   ticks the rules and writes the servos. Never waits for the network, so a dead connection
//              cannot keep the arm moving
//   loop       Wi-Fi, WebSocket and Serial. The WebSocket library may block here for seconds
// Nothing moves at startup. Servos that are off stay off until an operator confirms in the app.
// Pressing x in the Serial Monitor releases every servo (the arm may fall). The PCA9685 keeps its outputs when only
// the ESP32 resets, so the hardware emergency stop is unplugging the servo supply.

#if !defined(SERVER_HOST) || !defined(SERVER_PORT) || !defined(SERVER_TLS) || !defined(CONTROLLER_KEY)
#error "include/secrets.h has no task server settings. Copy the missing lines from include/secrets.example.h."
#endif

const int SDA_PIN = 21;
const int SCL_PIN = 22;
const uint8_t PCA_ADDRESS = 0x40;
const float OSCILLATOR_HZ = 27000000;  // the measured limits depend on this value
const uint16_t FULL_OFF = 4096;
const int TICK_MS = 5;
const int STATE_MS = 200;
const int RECONNECT_MS = 2000;
const int WRITE_ATTEMPTS = 3;
const size_t MESSAGE_SIZE = 512;
const int RESOLVE_RETRY_MS = 5000;

SemaphoreHandle_t robotLock;  // guards robot; held only for short work, never while using the network or I2C
Robot robot(RobotConfig(ARM_LIMITS, ARM_HOME));

Adafruit_PWMServoDriver pwm(PCA_ADDRESS);
float usPerTick;
int written[JOINT_COUNT];  // 0: off. After setup() used by moveTask only

WebSocketsClient webSocket;
char bootId[17];

SET_LOOP_TASK_STACK_SIZE(12 * 1024);  // the TLS handshake runs in loop

struct Lock {
  Lock() { xSemaphoreTake(robotLock, portMAX_DELAY); }
  ~Lock() { xSemaphoreGive(robotLock); }
};

// ---- Servos ----

// Same rounding as Adafruit's writeMicroseconds, which the limits were measured with, but it reports failures.
bool writeServo(int channel, int us) {
  uint16_t ticks = us == 0 ? FULL_OFF : static_cast<uint16_t>(us / usPerTick);
  for (int i = 0; i < WRITE_ATTEMPTS; i++) {
    if (pwm.setPWM(channel, 0, ticks) == 0) return true;
  }
  return false;
}

// Reads what the servos are being told right now, so that a restart of the ESP32 alone moves nothing.
bool startServos() {
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.beginTransmission(PCA_ADDRESS);
  if (Wire.endTransmission() != 0) return false;
  // Same initialisation as calibration/: the measured pulse widths depend on it.
  pwm.begin();
  pwm.setOscillatorFrequency(OSCILLATOR_HZ);
  pwm.setPWMFreq(50);
  usPerTick = 1000000.0f * (pwm.readPrescale() + 1) / OSCILLATOR_HZ;

  int readBack[JOINT_COUNT];
  for (int i = 0; i < JOINT_COUNT; i++) {
    uint16_t ticks = pwm.getPWM(i, true);
    readBack[i] = ticks > 0 && ticks < FULL_OFF ? static_cast<int>((ticks + 0.5f) * usPerTick) : 0;
  }
  robot.start(readBack);
  for (int i = 0; i < JOINT_COUNT; i++) {
    written[i] = robot.output(static_cast<JointId>(i));
    if (!writeServo(i, written[i])) return false;
    Serial.printf("Servo %d: %s %d us\n", i, written[i] ? "holding" : "off, was", readBack[i]);
  }
  return true;
}

void moveTask(void *) {
  TickType_t wake = xTaskGetTickCount();
  bool failed = false;
  for (;;) {
    int output[JOINT_COUNT];
    {
      Lock lock;
      robot.tick(millis());
      for (int i = 0; i < JOINT_COUNT; i++) output[i] = robot.output(static_cast<JointId>(i));
    }
    for (int i = 0; i < JOINT_COUNT && !failed; i++) {
      if (output[i] == written[i]) continue;
      if (writeServo(i, output[i])) {
        Serial.printf("Servo %d: %d us\n", i, output[i]);
        written[i] = output[i];
        continue;
      }
      failed = true;
      Serial.println("PCA9685 stopped answering: the arm is stopped. Check the wiring and press EN.");
      Lock lock;
      robot.driverFailed();
    }
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(TICK_MS));
  }
}

// ---- Network ----

void onWebSocketEvent(WStype_t type, uint8_t *payload, size_t length) {
  if (type == WStype_CONNECTED) {
    char message[MESSAGE_SIZE];
    size_t size;
    {
      Lock lock;
      robot.connected(millis());
      size = writeHello(robot, CONTROLLER_KEY, bootId, message, sizeof(message));
    }
    webSocket.sendTXT(message, size);
    Serial.println("Connected to the server.");
  } else if (type == WStype_DISCONNECTED) {
    Lock lock;
    robot.disconnected();
    Serial.println("Not connected to the server; the arm holds its position.");
  } else if (type == WStype_TEXT) {
    if (length > 0 && payload[0] == '{' && strstr(reinterpret_cast<const char *>(payload), "\"state\"") == nullptr) {
      Serial.printf("From server: %.*s\n", static_cast<int>(length < 100 ? length : 100), reinterpret_cast<const char *>(payload));
    }
    bool valid;
    {
      Lock lock;
      valid = handleServerMessage(robot, ARM_CONFIG.clawOpen, reinterpret_cast<const char *>(payload), length, millis());
    }
    if (!valid) Serial.println("Ignored a message from the server.");
  }
}

void sendReplies() {
  char message[MESSAGE_SIZE];
  Reply reply;
  for (;;) {
    {
      Lock lock;
      if (!robot.nextReply(reply)) return;
    }
    webSocket.sendTXT(message, writeReply(reply, message, sizeof(message)));
  }
}

void sendState() {
  static uint32_t lastState = 0;
  if (millis() - lastState < STATE_MS) return;
  lastState = millis();
  char message[MESSAGE_SIZE];
  size_t size;
  {
    Lock lock;
    size = writeRobotState(robot, message, sizeof(message));
  }
  webSocket.sendTXT(message, size);
}

// Known networks, tried in the order of the strongest signal. The arm can move between them without a new upload.
WiFiMulti wifiMulti;

void addNetworks() {
  wifiMulti.addAP(WIFI_SSID, WIFI_PASSWORD);
#ifdef WIFI_SSID_2
  wifiMulti.addAP(WIFI_SSID_2, WIFI_PASSWORD_2);
#endif
#ifdef WIFI_SSID_3
  wifiMulti.addAP(WIFI_SSID_3, WIFI_PASSWORD_3);
#endif
}

// A server name ending in .local (the computer's name) is looked up on the network each time, because the
// computer's address changes from network to network. Anything else is used as it is.
String serverHost = SERVER_HOST;

void startServerConnection(const String &host) {
  webSocket.disconnect();
  if (SERVER_TLS) {
    webSocket.beginSslWithCA(host.c_str(), SERVER_PORT, "/controller", ROOT_CERTIFICATES);
  } else {
    webSocket.begin(host.c_str(), SERVER_PORT, "/controller");
  }
}

bool hasLocalName() {
  String name = SERVER_HOST;
  return name.endsWith(".local");
}

// Looks the server up while there is no connection to it. Returns quickly when there is nothing to do.
void findServer() {
  static uint32_t lastTry = 0;
  if (!hasLocalName() || WiFi.status() != WL_CONNECTED || webSocket.isConnected()) return;
  if (lastTry != 0 && millis() - lastTry < RESOLVE_RETRY_MS) return;
  lastTry = millis();
  String name = SERVER_HOST;
  name.remove(name.length() - 6);  // MDNS.queryHost wants the name without ".local"
  IPAddress ip = MDNS.queryHost(name.c_str(), 2000);
  if (ip == IPAddress(0, 0, 0, 0)) {
    Serial.printf("Cannot find %s on this network. Is the server computer on it?\n", SERVER_HOST);
    return;
  }
  String found = ip.toString();
  if (found == serverHost) return;
  serverHost = found;
  Serial.printf("Server %s is at %s\n", SERVER_HOST, found.c_str());
  startServerConnection(serverHost);
}

void reportWiFi() {
  static bool wasConnected = false;
  bool connected = WiFi.status() == WL_CONNECTED;
  if (connected != wasConnected) {
    if (connected) {
      Serial.printf("Wi-Fi connected to %s. This board: %s\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
    } else {
      Serial.println("Wi-Fi lost, reconnecting...");
    }
  }
  wasConnected = connected;
  if (!connected) wifiMulti.run();  // picks a known network that is in range; may take a few seconds
}

void readSerial() {
  if (!Serial.available()) return;
  int c = Serial.read();
  if (c != 'x' && c != 'X' && c <= 126) return;  // > 126: same key typed with a Hebrew keyboard
  Lock lock;
  robot.release();
  Serial.println("All servos released. They stay off until an operator confirms again.");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\nPress x here to release all servos.");
  robotLock = xSemaphoreCreateMutex();
  snprintf(bootId, sizeof(bootId), "%08x%08x", static_cast<unsigned>(esp_random()), static_cast<unsigned>(esp_random()));

  if (startServos()) {
    // Above loop() and on the same core; Wi-Fi itself runs on the other one.
    xTaskCreatePinnedToCore(moveTask, "move", 4096, nullptr, 5, nullptr, 1);
  } else {
    robot.driverFailed();
    Serial.println("PCA9685 NOT found at 0x40: no servo will move. Check wiring and press EN.");
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);  // lower command latency
  addNetworks();
  webSocket.onEvent(onWebSocketEvent);
  webSocket.setReconnectInterval(RECONNECT_MS);
  if (hasLocalName()) {
    MDNS.begin("recyclebot-arm");  // needed to ask other computers for their addresses
  } else {
    startServerConnection(serverHost);
  }
}

void loop() {
  readSerial();
  reportWiFi();
  findServer();
  bool drop;
  {
    Lock lock;
    drop = robot.takeDisconnect();
  }
  if (drop) webSocket.disconnect();
  if (WiFi.status() == WL_CONNECTED) webSocket.loop();
  if (webSocket.isConnected()) {
    sendReplies();
    sendState();
  }
  delay(1);
}
