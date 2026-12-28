#include "Robot.h"

#include <string.h>

// The PCA9685 rounds pulses to about 5 us, so a pose that was at a limit may read back slightly outside it.
static const int READ_BACK_TOLERANCE_US = 10;

static int clampTo(int value, const Limits &limits) {
  if (value < limits.min) return limits.min;
  if (value > limits.max) return limits.max;
  return value;
}

static void copyId(char (&to)[ID_SIZE], const char *from) {
  strncpy(to, from, ID_SIZE - 1);
  to[ID_SIZE - 1] = '\0';
}

Robot::Robot(const RobotConfig &config) : config_(config) {
  for (int i = 0; i < JOINT_COUNT; i++) position_[i] = clampTo(config_.home[i], config_.limits[i]);
}

void Robot::start(const int (&readBack)[JOINT_COUNT]) {
  for (int i = 0; i < JOINT_COUNT; i++) {
    const Limits &limits = config_.limits[i];
    powered_[i] = readBack[i] >= limits.min - READ_BACK_TOLERANCE_US &&
                  readBack[i] <= limits.max + READ_BACK_TOLERANCE_US;
    position_[i] = clampTo(powered_[i] ? readBack[i] : config_.home[i], limits);
  }
}

bool Robot::positionKnown() const {
  for (bool powered : powered_) {
    if (!powered) return false;
  }
  return true;
}

// ---- Connection ----

void Robot::connected(uint32_t now) {
  halt();
  connected_ = true;
  drop_ = false;
  reply_count_ = 0;  // they belong to the previous connection
  last_heard_ = now;
}

void Robot::disconnected() {
  halt();
  connected_ = false;
}

void Robot::heard(uint32_t now) { last_heard_ = now; }

bool Robot::takeDisconnect() {
  bool drop = drop_;
  drop_ = false;
  return drop;
}

// ---- Commands ----

void Robot::enable(uint32_t now) {
  if (!connected_ || !driver_ok_ || enabling_) return;
  enabling_ = true;
  power_at_ = now;
}

void Robot::execute(const char *id, const Action &action, uint32_t now) {
  if (!connected_) return;
  if (Known *known = find(id)) {  // a resend: report again, never perform again
    reply(Reply::ACCEPTED, id);
    if (known->done) reply(Reply::DONE, id);
    return;
  }
  if (!enabled_) return reject(id, "not enabled");
  if (busy_ || jogging_) return reject(id, "busy");
  if (!legal(action)) return reject(id, "illegal action");

  copyId(known_[known_next_].id, id);
  known_[known_next_].done = false;
  known_next_ = (known_next_ + 1) % REMEMBERED;
  copyId(action_id_, id);
  action_ = action;
  action_at_ = now;
  busy_ = true;
  reply(Reply::ACCEPTED, id);
}

void Robot::reject(const char *id, const char *reason) { reply(Reply::REJECTED, id, reason); }

void Robot::jog(JointId joint, int dir, uint32_t now) {
  if (!enabled_ || busy_ || joint >= JOINT_COUNT || (dir != 1 && dir != -1)) return;
  jogging_ = true;
  jog_joint_ = joint;
  jog_dir_ = dir;
  jog_at_ = now;
}

void Robot::stop(const char *id) {
  halt();
  if (id[0] != '\0') reply(Reply::STOPPED, id);
}

void Robot::heartbeat(int32_t seq) { reply(Reply::PONG, "", "", seq); }

void Robot::release() {
  halt();
  for (bool &powered : powered_) powered = false;
  drop_ = true;  // the next hello tells the operator that the position is no longer known
}

void Robot::driverFailed() {
  if (busy_) reject(action_id_, "servo driver");
  halt();
  driver_ok_ = false;
}

// ---- Time ----

void Robot::tick(uint32_t now) {
  // Safety first, so a delayed tick never moves on an old command.
  if (connected_ && now - last_heard_ >= config_.serverTimeoutMs) {
    disconnected();
    drop_ = true;
  }
  if (jogging_ && now - jog_at_ >= config_.jogTimeoutMs) jogging_ = false;

  if (enabling_) powerUp(now);

  uint32_t late = now - last_step_;
  if (late < config_.stepMs) return;
  last_step_ = late < 2 * config_.stepMs ? last_step_ + config_.stepMs : now;
  if (jogging_) {
    const Limits &limits = config_.limits[jog_joint_];
    step(jog_joint_, jog_dir_ > 0 ? limits.max : limits.min);
  }
  if (busy_) perform(now);
}

void Robot::powerUp(uint32_t now) {
  if (static_cast<int32_t>(now - power_at_) < 0) return;
  for (bool &powered : powered_) {
    if (powered) continue;
    powered = true;  // at the home pose
    power_at_ = now + config_.powerUpMs;
    return;
  }
  enabling_ = false;
  enabled_ = true;
  reply(Reply::READY);
}

void Robot::perform(uint32_t now) {
  bool finished = now - action_at_ >= action_.waitMs;
  for (int i = 0; i < JOINT_COUNT; i++) {
    if (!action_.moves[i]) continue;
    step(static_cast<JointId>(i), action_.target[i]);
    if (position_[i] != action_.target[i]) finished = false;
  }
  if (!finished) return;
  busy_ = false;  // cleared before DONE is sent, so no later state message names a finished action
  if (Known *known = find(action_id_)) known->done = true;
  reply(Reply::DONE, action_id_);
}

void Robot::step(JointId joint, int target) {
  int left = clampTo(target, config_.limits[joint]) - position_[joint];
  if (left > config_.stepUs) left = config_.stepUs;
  if (left < -config_.stepUs) left = -config_.stepUs;
  position_[joint] += left;
}

// ---- Helpers ----

// The servos keep holding their position; only motion ends. Moving again needs enable().
void Robot::halt() {
  enabled_ = false;
  enabling_ = false;
  busy_ = false;
  jogging_ = false;
}

bool Robot::legal(const Action &action) const {
  for (int i = 0; i < JOINT_COUNT; i++) {
    if (action.moves[i] && action.target[i] != clampTo(action.target[i], config_.limits[i])) return false;
  }
  return true;
}

Robot::Known *Robot::find(const char *id) {
  for (Known &known : known_) {
    if (known.id[0] != '\0' && strcmp(known.id, id) == 0) return &known;
  }
  return nullptr;
}

void Robot::reply(Reply::Type type, const char *id, const char *reason, int32_t seq) {
  if (reply_count_ == REPLIES) {  // nobody is reading: keep the newest
    reply_first_ = (reply_first_ + 1) % REPLIES;
    reply_count_--;
  }
  Reply &slot = replies_[(reply_first_ + reply_count_++) % REPLIES];
  slot.type = type;
  copyId(slot.id, id);
  slot.reason = reason;
  slot.seq = seq;
}

bool Robot::nextReply(Reply &reply) {
  if (reply_count_ == 0) return false;
  reply = replies_[reply_first_];
  reply_first_ = (reply_first_ + 1) % REPLIES;
  reply_count_--;
  return true;
}
