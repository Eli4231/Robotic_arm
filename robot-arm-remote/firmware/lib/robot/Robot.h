#pragma once
#include <stddef.h>
#include <stdint.h>

#include "Joints.h"

// Movement and safety rules of the arm when it works for the task server. No hardware, network or JSON here,
// so the same code runs on the ESP32 and on a computer (sim/). Not thread safe: the caller holds a lock.
// Positions are servo pulse widths in microseconds. Times are millis() values; differences are unsigned,
// so wraparound is harmless.

struct RobotConfig {
  Limits limits[JOINT_COUNT];
  int home[JOINT_COUNT];
  int stepUs = 4;  // every stepMs: 200 us/s. The server computes its timeouts from this speed
  uint32_t stepMs = 20;
  uint32_t jogTimeoutMs = 450;
  uint32_t serverTimeoutMs = 3000;
  uint32_t powerUpMs = 400;  // between servos, so the supply isn't hit by all six

  RobotConfig(const Limits (&range)[JOINT_COUNT], const int (&start)[JOINT_COUNT]) {
    for (int i = 0; i < JOINT_COUNT; i++) {
      limits[i] = range[i];
      home[i] = start[i];
    }
  }
};

const size_t ID_SIZE = 41;  // the server's ids are 36 characters

// Finished when every moving joint is on its target and waitMs have passed.
struct Action {
  bool moves[JOINT_COUNT] = {};
  int target[JOINT_COUNT] = {};
  uint32_t waitMs = 0;
};

struct Reply {
  enum Type { ACCEPTED, DONE, REJECTED, STOPPED, READY, PONG } type;
  char id[ID_SIZE];    // ACCEPTED, DONE, REJECTED: the action. STOPPED: the stop
  const char *reason;  // REJECTED
  int32_t seq;         // PONG
};

class Robot {
 public:
  explicit Robot(const RobotConfig &config);

  // readBack: what each servo is being told right now, 0 if it is off or unknown. Moves nothing.
  void start(const int (&readBack)[JOINT_COUNT]);

  int output(JointId joint) const { return powered_[joint] ? position_[joint] : 0; }  // 0: servo off
  int position(JointId joint) const { return position_[joint]; }
  bool positionKnown() const;               // false: enabling will switch servos on, which may be a sudden move
  const char *currentAction() const { return busy_ ? action_id_ : nullptr; }

  void connected(uint32_t now);
  void disconnected();      // halts
  void heard(uint32_t now);  // any message arrived from the server
  bool takeDisconnect();    // true once when the connection must be dropped and opened again

  void enable(uint32_t now);
  void execute(const char *id, const Action &action, uint32_t now);
  void reject(const char *id, const char *reason);
  void jog(JointId joint, int dir, uint32_t now);
  void jogStop() { jogging_ = false; }
  void stop(const char *id);
  void heartbeat(int32_t seq);

  void release();       // switches every servo off; the arm may fall
  void driverFailed();  // the servo driver does not answer: nothing can move until a restart

  void tick(uint32_t now);
  bool nextReply(Reply &reply);  // oldest first

 private:
  static const int REPLIES = 16;
  static const int REMEMBERED = 16;
  struct Known {
    char id[ID_SIZE];
    bool done;
  };

  void halt();
  void reply(Reply::Type type, const char *id = "", const char *reason = "", int32_t seq = 0);
  Known *find(const char *id);
  bool legal(const Action &action) const;
  void powerUp(uint32_t now);
  void step(JointId joint, int target);
  void perform(uint32_t now);

  RobotConfig config_;
  int position_[JOINT_COUNT];
  bool powered_[JOINT_COUNT] = {};
  bool driver_ok_ = true;

  bool connected_ = false;
  bool drop_ = false;
  uint32_t last_heard_ = 0;

  bool enabled_ = false;   // no motion before the server passes on a person's confirmation
  bool enabling_ = false;  // switching servos on
  uint32_t power_at_ = 0;

  bool busy_ = false;
  char action_id_[ID_SIZE] = "";
  Action action_;
  uint32_t action_at_ = 0;
  Known known_[REMEMBERED] = {};
  int known_next_ = 0;

  bool jogging_ = false;
  JointId jog_joint_ = BASE;
  int jog_dir_ = 0;
  uint32_t jog_at_ = 0;

  uint32_t last_step_ = 0;
  Reply replies_[REPLIES];
  int reply_first_ = 0;
  int reply_count_ = 0;
};
