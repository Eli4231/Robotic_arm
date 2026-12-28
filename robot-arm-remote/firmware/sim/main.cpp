// The arm logic as a program for this computer: the same Robot and JSON code as the ESP32, without a board.
// server/mock/firmware.ts connects it to the task server.
//   robot-sim <key> <stepUs> <positionKnown 0|1>
// Input lines:   C connected, D disconnected, M <json> message from the server, B restart of the ESP32
// Output lines:  S <json> message to the server, P <six numbers> new position, E <id> action started, X drop the connection
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include "RobotProtocol.h"
#include "arm_limits.h"

static const uint32_t STATE_MS = 200;
static std::mutex lock;  // like on the board: one thread moves, the other talks
static std::unique_ptr<Robot> robot;
static std::string key;
static int stepUs;
static std::string bootId;
static bool online = false;
static uint32_t lastState = 0;

static uint32_t millis() {
  static const auto start = std::chrono::steady_clock::now();
  return static_cast<uint32_t>(
      std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - start).count());
}

static void print(char kind, const std::string &text = "") {
  std::printf("%c %s\n", kind, text.c_str());
  std::fflush(stdout);
}

static void boot(const int (&outputs)[JOINT_COUNT]) {
  RobotConfig config(ARM_LIMITS, ARM_HOME);
  config.stepUs = stepUs;
  robot.reset(new Robot(config));
  robot->start(outputs);
  bootId = std::to_string(std::chrono::system_clock::now().time_since_epoch().count());  // the board uses a random number
}

static void talk() {
  char out[512];
  Reply reply;
  while (robot->nextReply(reply)) {
    writeReply(reply, out, sizeof(out));
    if (online) print('S', out);
  }
  if (online && millis() - lastState >= STATE_MS) {
    lastState = millis();
    writeRobotState(*robot, out, sizeof(out));
    print('S', out);
  }
}

static void handle(const std::string &line) {
  char out[512];
  switch (line[0]) {
    case 'C':
      online = true;
      robot->connected(millis());
      writeHello(*robot, key.c_str(), bootId.c_str(), out, sizeof(out));
      print('S', out);
      break;
    case 'D':
      online = false;
      robot->disconnected();
      break;
    case 'M': {
      const std::string before = robot->currentAction() ? robot->currentAction() : "";
      handleServerMessage(*robot, ARM_CONFIG.clawOpen, line.c_str() + 2, line.size() - 2, millis());
      const char *after = robot->currentAction();
      if (after && before != after) print('E', after);
      break;
    }
    case 'B': {
      int outputs[JOINT_COUNT];  // the PCA9685 keeps them
      for (int i = 0; i < JOINT_COUNT; i++) outputs[i] = robot->output(static_cast<JointId>(i));
      online = false;
      boot(outputs);
      break;
    }
  }
}

int main(int argc, char **argv) {
  if (argc != 4) return 1;
  key = argv[1];
  stepUs = std::atoi(argv[2]);
  int outputs[JOINT_COUNT] = {};
  for (int i = 0; i < JOINT_COUNT; i++) outputs[i] = argv[3][0] == '1' ? ARM_HOME[i] : 0;
  boot(outputs);

  std::thread([] {
    std::string shown;
    for (;;) {
      {
        std::lock_guard<std::mutex> guard(lock);
        robot->tick(millis());
        std::string position;
        for (int i = 0; i < JOINT_COUNT; i++) position += std::to_string(robot->position(static_cast<JointId>(i))) + " ";
        if (position != shown) print('P', shown = position);  // before the replies, which may say "done"
        talk();
        if (robot->takeDisconnect()) print('X');
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
  }).detach();

  for (std::string line; std::getline(std::cin, line);) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.empty()) continue;
    std::lock_guard<std::mutex> guard(lock);
    handle(line);
    talk();
  }
  std::_Exit(0);  // the moving thread never ends by itself
}
