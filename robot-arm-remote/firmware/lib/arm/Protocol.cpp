#include "Protocol.h"

#include <ArduinoJson.h>
#include <string.h>

static bool is(const char *value, const char *expected) { return value && strcmp(value, expected) == 0; }

static bool jointFromName(const char *name, JointId &joint) {
  if (is(name, "base")) joint = BASE;
  else if (is(name, "shoulder")) joint = SHOULDER;
  else if (is(name, "elbow")) joint = ELBOW;
  else if (is(name, "wristPitch")) joint = WRIST_PITCH;
  else if (is(name, "wristRoll")) joint = WRIST_ROLL;
  else if (is(name, "claw")) joint = CLAW;
  else return false;
  return true;
}

bool handleMessage(ArmController &arm, const char *data, size_t length, uint32_t now) {
  JsonDocument doc;
  if (deserializeJson(doc, data, length)) return false;
  const char *cmd = doc["cmd"];

  if (is(cmd, "jog")) {
    JointId joint;
    if (!jointFromName(doc["joint"], joint) || !doc["dir"].is<int>()) return false;
    int dir = doc["dir"];
    if (dir != 1 && dir != -1) return false;
    arm.jog(joint, dir, now);  // refused during estop, but the message itself is valid
  } else if (is(cmd, "claw")) {
    const char *value = doc["value"];
    if (!is(value, "open") && !is(value, "close")) return false;
    arm.claw(is(value, "open"));
  } else if (is(cmd, "stop")) {
    arm.stop();
  } else if (is(cmd, "estop")) {
    arm.estop();
  } else if (is(cmd, "resume")) {
    arm.resume();
  } else if (!is(cmd, "ping")) {
    return false;
  }
  return true;
}

size_t writeState(const ArmController &arm, char *out, size_t size) {
  JsonDocument doc;
  doc["type"] = "state";
  doc["base"] = arm.position(BASE);
  doc["shoulder"] = arm.position(SHOULDER);
  doc["elbow"] = arm.position(ELBOW);
  doc["wristPitch"] = arm.position(WRIST_PITCH);
  doc["wristRoll"] = arm.position(WRIST_ROLL);
  doc["claw"] = arm.position(CLAW);
  doc["estop"] = arm.estopped();
  return serializeJson(doc, out, size);
}
