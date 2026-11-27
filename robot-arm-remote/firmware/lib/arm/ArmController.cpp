#include "ArmController.h"

static int clampTo(int value, const Limits &limits) {
  if (value < limits.min) return limits.min;
  if (value > limits.max) return limits.max;
  return value;
}

ArmController::ArmController(const ArmConfig &config) : config_(config), clawTarget_(config.clawOpen) {
  // Every joint starts at 90 (assembly position), kept inside its limits; the claw then opens slowly.
  for (int i = 0; i < JOINT_COUNT; i++) angle_[i] = clampTo(90, config_.limits[i]);
}

bool ArmController::connect(uint32_t now) {
  if (connected_) return false;
  connected_ = true;
  lastMessage_ = now;
  return true;
}

void ArmController::disconnect() {
  connected_ = false;
  halt();
}

void ArmController::touch(uint32_t now) { lastMessage_ = now; }

bool ArmController::clientTimedOut(uint32_t now) const {
  return connected_ && now - lastMessage_ >= config_.clientTimeoutMs;
}

bool ArmController::jog(JointId joint, int dir, uint32_t now) {
  if (estop_ || joint >= CLAW || (dir != 1 && dir != -1)) return false;
  jogging_ = true;
  jogJoint_ = joint;
  jogDir_ = dir;
  jogAt_ = now;
  return true;
}

bool ArmController::claw(bool open) {
  if (estop_) return false;
  clawTarget_ = open ? config_.clawOpen : config_.clawClosed;
  return true;
}

void ArmController::stop() { jogging_ = false; }

void ArmController::estop() {
  halt();
  estop_ = true;
}

void ArmController::resume() { estop_ = false; }

void ArmController::setJoystick(int xStep, int yStep) {
  joyX_ = xStep;
  joyY_ = yStep;
}

void ArmController::joystickShortPress() {
  if (!joystickActive()) return;
  clawTarget_ = clawTarget_ == config_.clawOpen ? config_.clawClosed : config_.clawOpen;
}

void ArmController::joystickLongPress() {
  if (!joystickActive()) return;
  joyYJoint_ = joyYJoint_ == SHOULDER ? ELBOW : SHOULDER;
}

void ArmController::tick(uint32_t now) {
  if (jogging_ && now - jogAt_ >= config_.jogTimeoutMs) jogging_ = false;
  if (now - lastStep_ < config_.stepMs) return;
  lastStep_ = now;
  if (estop_) return;

  if (jogging_) step(jogJoint_, jogDir_);
  if (joystickActive()) {
    step(BASE, joyX_);
    step(joyYJoint_, joyY_);
  }
  if (angle_[CLAW] != clawTarget_) step(CLAW, clawTarget_ > angle_[CLAW] ? 1 : -1);
}

void ArmController::halt() {
  jogging_ = false;
  clawTarget_ = angle_[CLAW];
}

void ArmController::step(JointId joint, int dir) {
  angle_[joint] = clampTo(angle_[joint] + dir, config_.limits[joint]);
}
