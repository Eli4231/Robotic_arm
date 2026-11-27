#pragma once
#include <stdint.h>

// Movement and safety rules of the arm, without any hardware dependency.
// All times are millis() values; differences are unsigned so wraparound is harmless.

enum JointId : uint8_t { BASE, SHOULDER, ELBOW, CLAW, JOINT_COUNT };

struct Limits {
  int min;
  int max;
};

struct ArmConfig {
  Limits limits[JOINT_COUNT];
  int clawOpen;
  int clawClosed;
  uint32_t stepMs = 50;
  uint32_t jogTimeoutMs = 300;
  uint32_t clientTimeoutMs = 3000;

  // Constructor because C++11 can't brace-initialise a struct that has default members.
  ArmConfig(Limits base, Limits shoulder, Limits elbow, Limits claw, int open, int closed)
      : limits{base, shoulder, elbow, claw}, clawOpen(open), clawClosed(closed) {}
};

class ArmController {
 public:
  explicit ArmController(const ArmConfig &config);

  int angle(JointId joint) const { return angle_[joint]; }
  bool estopped() const { return estop_; }
  bool appInControl() const { return connected_; }

  bool connect(uint32_t now);  // false: another client is already in control
  void disconnect();           // halts everything and returns control to the joystick
  void touch(uint32_t now);    // a message arrived from the client
  bool clientTimedOut(uint32_t now) const;

  bool jog(JointId joint, int dir, uint32_t now);  // false: estop, claw, or dir other than 1/-1
  bool claw(bool open);                            // false: estop
  void stop();                                     // stops jogging only
  void estop();
  void resume();

  void setJoystick(int xStep, int yStep);  // -1, 0, 1
  void joystickShortPress();               // opens / closes the claw
  void joystickLongPress();                // switches Y between shoulder and elbow

  void tick(uint32_t now);  // deadman first, then at most one step every stepMs

 private:
  void halt();
  void step(JointId joint, int dir);
  bool joystickActive() const { return !connected_ && !estop_; }

  ArmConfig config_;
  int angle_[JOINT_COUNT];
  int clawTarget_;
  bool connected_ = false;
  bool estop_ = false;
  bool jogging_ = false;
  JointId jogJoint_ = BASE;
  int jogDir_ = 0;
  uint32_t jogAt_ = 0;
  uint32_t lastMessage_ = 0;
  uint32_t lastStep_ = 0;
  int joyX_ = 0;
  int joyY_ = 0;
  JointId joyYJoint_ = SHOULDER;
};
