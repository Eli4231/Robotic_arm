#include "RobotProtocol.h"

#include <ArduinoJson.h>
#include <string.h>

static const char *const JOINT_NAMES[JOINT_COUNT] = {"base", "shoulder", "elbow", "wristPitch", "wristRoll", "claw"};
static const uint32_t MIN_WAIT_MS = 100;
static const uint32_t MAX_WAIT_MS = 60000;

static bool is(const char *value, const char *expected) { return value && strcmp(value, expected) == 0; }
static bool validId(const char *id) { return id && id[0] != '\0' && strlen(id) < ID_SIZE; }

static bool readTarget(JsonVariantConst value, JointId joint, Action &action) {
  if (!value.is<int>()) return false;
  action.moves[joint] = true;
  action.target[joint] = value.as<int>();
  return true;
}

// The limits themselves are checked by Robot.
static bool readAction(JsonVariantConst json, int clawOpen, Action &action) {
  const char *type = json["type"];
  if (is(type, "move")) {
    for (int i = BASE; i < CLAW; i++) {
      if (!readTarget(json["position"][JOINT_NAMES[i]], static_cast<JointId>(i), action)) return false;
    }
    return true;
  }
  if (is(type, "claw")) {
    const char *op = json["op"];
    if (is(op, "close")) return readTarget(json["width"], CLAW, action);
    action.moves[CLAW] = true;
    action.target[CLAW] = clawOpen;
    return is(op, "open");
  }
  if (is(type, "wait") && json["ms"].is<uint32_t>()) {
    action.waitMs = json["ms"];
    return action.waitMs >= MIN_WAIT_MS && action.waitMs <= MAX_WAIT_MS;
  }
  return false;
}

bool handleServerMessage(Robot &robot, int clawOpen, const char *data, size_t length, uint32_t now) {
  robot.heard(now);
  JsonDocument doc;
  if (deserializeJson(doc, data, length)) return false;
  const char *type = doc["type"];

  if (is(type, "stop")) {
    const char *id = doc["stopId"];
    robot.stop(validId(id) ? id : "");
    return validId(id);
  }
  if (is(type, "execute")) {
    const char *id = doc["actionId"];
    if (!validId(id)) return false;
    Action action;
    if (readAction(doc["action"], clawOpen, action)) robot.execute(id, action, now);
    else robot.reject(id, "illegal action");
    return true;
  }
  if (is(type, "jog")) {
    if (!doc["dir"].is<int>()) return false;
    int dir = doc["dir"];
    if (dir != 1 && dir != -1) return false;
    for (int i = 0; i < JOINT_COUNT; i++) {
      if (!is(doc["joint"], JOINT_NAMES[i])) continue;
      robot.jog(static_cast<JointId>(i), dir, now);
      return true;
    }
    return false;
  }
  if (is(type, "heartbeat")) {
    if (!doc["seq"].is<int32_t>()) return false;
    robot.heartbeat(doc["seq"]);
    return true;
  }
  if (is(type, "jogStop")) {
    robot.jogStop();
    return true;
  }
  if (is(type, "enable")) {
    robot.enable(now);
    return true;
  }
  return false;
}

size_t writeHello(const Robot &robot, const char *key, const char *bootId, char *out, size_t size) {
  JsonDocument doc;
  doc["type"] = "hello";
  doc["key"] = key;
  doc["bootId"] = bootId;
  doc["positionKnown"] = robot.positionKnown();
  return serializeJson(doc, out, size);
}

size_t writeReply(const Reply &reply, char *out, size_t size) {
  static const char *const TYPES[] = {"accepted", "done", "rejected", "stopped", "ready", "pong"};
  JsonDocument doc;
  doc["type"] = TYPES[reply.type];
  switch (reply.type) {
    case Reply::REJECTED:
      doc["actionId"] = reply.id;
      doc["reason"] = reply.reason;
      break;
    case Reply::ACCEPTED:
    case Reply::DONE:
      doc["actionId"] = reply.id;
      break;
    case Reply::STOPPED:
      doc["stopId"] = reply.id;
      break;
    case Reply::PONG:
      doc["seq"] = reply.seq;
      break;
    case Reply::READY:
      break;
  }
  return serializeJson(doc, out, size);
}

size_t writeRobotState(const Robot &robot, char *out, size_t size) {
  JsonDocument doc;
  doc["type"] = "state";
  JsonObject position = doc["position"].to<JsonObject>();
  for (int i = 0; i < JOINT_COUNT; i++) position[JOINT_NAMES[i]] = robot.position(static_cast<JointId>(i));
  doc["actionId"] = robot.currentAction();
  return serializeJson(doc, out, size);
}
