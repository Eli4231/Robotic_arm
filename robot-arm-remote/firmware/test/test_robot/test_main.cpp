// Rules of the arm under the task server. Time is injected and nothing is attached, so nothing moves.
// Runs on a computer (node sim/build.mjs --test) and on the board (pio test -e esp32dev -f test_robot).
#ifdef ARDUINO
#include <Arduino.h>
#endif
#include <string.h>
#include <unity.h>

#include "Robot.h"
#include "RobotProtocol.h"

static const Limits LIMITS[JOINT_COUNT] = {{600, 2400}, {1170, 2500}, {600, 1820},
                                           {500, 1800}, {600, 2500},  {1430, 2220}};
static const int HOME[JOINT_COUNT] = {1500, 1500, 1500, 700, 1500, 1870};
static const int OFF[JOINT_COUNT] = {};
static const int CLAW_OPEN = 1430;
static const RobotConfig CONFIG(LIMITS, HOME);

static uint32_t now;
static Reply last;

// Time passes while the server keeps talking.
static void run(Robot &robot, uint32_t ms) {
  for (uint32_t end = now + ms; now != end;) {
    now += 5;
    robot.heard(now);
    robot.tick(now);
  }
}

static bool send(Robot &robot, const char *json) {
  return handleServerMessage(robot, CLAW_OPEN, json, strlen(json), now);
}

static int drain(Robot &robot) {
  int count = 0;
  while (robot.nextReply(last)) count++;
  return count;
}

static void expectReply(Robot &robot, Reply::Type type, const char *id = "") {
  TEST_ASSERT_TRUE_MESSAGE(robot.nextReply(last), "no reply");
  TEST_ASSERT_EQUAL(type, last.type);
  TEST_ASSERT_EQUAL_STRING(id, last.id);
}

// Connected and enabled at the home pose, as after a restart of the ESP32 only.
static void makeReady(Robot &robot) {
  robot.start(HOME);
  robot.connected(now);
  robot.enable(now);
  run(robot, 20);
  drain(robot);
}

static const char *MOVE = "{\"type\":\"execute\",\"actionId\":\"a1\",\"action\":{\"type\":\"move\",\"name\":\"x\",\"position\":"
                          "{\"base\":1700,\"shoulder\":1450,\"elbow\":1500,\"wristPitch\":700,\"wristRoll\":1500}}}";

void setUp() { now = 1000; }
void tearDown() {}

void test_starts_without_motion() {
  Robot robot(CONFIG);
  robot.start(OFF);
  robot.connected(now);
  run(robot, 5000);
  TEST_ASSERT_FALSE(robot.positionKnown());
  for (int i = 0; i < JOINT_COUNT; i++) TEST_ASSERT_EQUAL(0, robot.output(static_cast<JointId>(i)));
}

void test_keeps_the_pose_it_finds() {
  Robot robot(CONFIG);
  const int pose[JOINT_COUNT] = {800, 2000, 700, 600, 2400, 1500};
  robot.start(pose);
  robot.connected(now);
  TEST_ASSERT_TRUE(robot.positionKnown());
  robot.enable(now);
  run(robot, 1000);
  expectReply(robot, Reply::READY);
  for (int i = 0; i < JOINT_COUNT; i++) TEST_ASSERT_EQUAL(pose[i], robot.output(static_cast<JointId>(i)));
}

void test_out_of_range_read_back_is_unknown() {
  Robot robot(CONFIG);
  const int pose[JOINT_COUNT] = {800, 2000, 3000, 600, 2400, 1500};
  robot.start(pose);
  TEST_ASSERT_FALSE(robot.positionKnown());
  TEST_ASSERT_EQUAL(0, robot.output(ELBOW));
  TEST_ASSERT_EQUAL(800, robot.output(BASE));
}

void test_enable_powers_servos_one_at_a_time() {
  Robot robot(CONFIG);
  robot.start(OFF);
  robot.connected(now);
  robot.enable(now);
  run(robot, 5);
  TEST_ASSERT_EQUAL(1500, robot.output(BASE));
  TEST_ASSERT_EQUAL(0, robot.output(SHOULDER));
  run(robot, 400);
  TEST_ASSERT_EQUAL(1500, robot.output(SHOULDER));
  TEST_ASSERT_EQUAL(0, robot.output(ELBOW));
  TEST_ASSERT_EQUAL(0, drain(robot));
  run(robot, 2100);
  TEST_ASSERT_EQUAL(1870, robot.output(CLAW));
  TEST_ASSERT_TRUE(robot.positionKnown());
  expectReply(robot, Reply::READY);
}

void test_stop_interrupts_powering_up() {
  Robot robot(CONFIG);
  robot.start(OFF);
  robot.connected(now);
  robot.enable(now);
  run(robot, 5);
  robot.stop("s1");
  run(robot, 5000);
  TEST_ASSERT_EQUAL(1500, robot.output(BASE));
  TEST_ASSERT_EQUAL(0, robot.output(SHOULDER));
  expectReply(robot, Reply::STOPPED, "s1");
  TEST_ASSERT_EQUAL(0, drain(robot));
}

void test_move() {
  Robot robot(CONFIG);
  makeReady(robot);
  TEST_ASSERT_TRUE(send(robot, MOVE));
  expectReply(robot, Reply::ACCEPTED, "a1");
  TEST_ASSERT_EQUAL_STRING("a1", robot.currentAction());
  run(robot, 500);  // 200 us/s
  TEST_ASSERT_INT_WITHIN(4, 1600, robot.position(BASE));
  TEST_ASSERT_EQUAL(1450, robot.position(SHOULDER));
  TEST_ASSERT_EQUAL(0, drain(robot));
  run(robot, 520);
  TEST_ASSERT_EQUAL(1700, robot.position(BASE));
  TEST_ASSERT_NULL(robot.currentAction());
  expectReply(robot, Reply::DONE, "a1");
}

void test_claw_and_wait() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, "{\"type\":\"execute\",\"actionId\":\"c\",\"action\":{\"type\":\"claw\",\"op\":\"close\",\"width\":1903}}");
  run(robot, 300);
  TEST_ASSERT_EQUAL(1903, robot.position(CLAW));
  send(robot, "{\"type\":\"execute\",\"actionId\":\"o\",\"action\":{\"type\":\"claw\",\"op\":\"open\"}}");
  run(robot, 2500);
  TEST_ASSERT_EQUAL(1430, robot.position(CLAW));
  TEST_ASSERT_EQUAL(4, drain(robot));
  send(robot, "{\"type\":\"execute\",\"actionId\":\"w\",\"action\":{\"type\":\"wait\",\"ms\":500}}");
  run(robot, 490);
  TEST_ASSERT_EQUAL(1, drain(robot));
  run(robot, 30);
  expectReply(robot, Reply::DONE, "w");
}

void test_repeated_action_is_performed_once() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, MOVE);
  run(robot, 200);
  send(robot, MOVE);
  TEST_ASSERT_EQUAL(2, drain(robot));  // accepted, twice
  run(robot, 1000);
  expectReply(robot, Reply::DONE, "a1");
  robot.jog(BASE, -1, now);
  run(robot, 100);
  robot.jogStop();
  int moved = robot.position(BASE);
  send(robot, MOVE);
  expectReply(robot, Reply::ACCEPTED, "a1");
  expectReply(robot, Reply::DONE, "a1");
  run(robot, 1000);
  TEST_ASSERT_EQUAL(moved, robot.position(BASE));
}

void test_refuses_what_it_must() {
  Robot robot(CONFIG);
  robot.start(HOME);
  robot.connected(now);
  send(robot, MOVE);
  expectReply(robot, Reply::REJECTED, "a1");
  TEST_ASSERT_EQUAL_STRING("not enabled", last.reason);
  robot.enable(now);
  run(robot, 20);
  drain(robot);
  const char *illegal[] = {
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"claw\",\"op\":\"close\",\"width\":2221}}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"claw\",\"op\":\"close\"}}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"wait\",\"ms\":60001}}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"wait\",\"ms\":-1}}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"fly\"}}",
      "{\"type\":\"execute\",\"actionId\":\"b\"}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"move\",\"name\":\"x\",\"position\":"
      "{\"base\":1700,\"shoulder\":1450,\"elbow\":1500,\"wristPitch\":700}}}",
      "{\"type\":\"execute\",\"actionId\":\"b\",\"action\":{\"type\":\"move\",\"name\":\"x\",\"position\":"
      "{\"base\":2401,\"shoulder\":1450,\"elbow\":1500,\"wristPitch\":700,\"wristRoll\":1500}}}",
  };
  for (const char *message : illegal) {
    send(robot, message);
    TEST_ASSERT_TRUE_MESSAGE(robot.nextReply(last), message);
    TEST_ASSERT_EQUAL_MESSAGE(Reply::REJECTED, last.type, message);
    TEST_ASSERT_NULL(robot.currentAction());
  }
  send(robot, MOVE);
  send(robot, "{\"type\":\"execute\",\"actionId\":\"c\",\"action\":{\"type\":\"wait\",\"ms\":500}}");
  expectReply(robot, Reply::ACCEPTED, "a1");
  expectReply(robot, Reply::REJECTED, "c");
  TEST_ASSERT_EQUAL_STRING("busy", last.reason);
}

void test_stop_holds_until_enabled_again() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, MOVE);
  run(robot, 300);
  TEST_ASSERT_TRUE(send(robot, "{\"type\":\"stop\",\"stopId\":\"s1\"}"));
  int held = robot.position(BASE);
  TEST_ASSERT_TRUE(held > 1500 && held < 1700);
  expectReply(robot, Reply::ACCEPTED, "a1");
  expectReply(robot, Reply::STOPPED, "s1");
  send(robot, "{\"type\":\"jog\",\"joint\":\"base\",\"dir\":1}");
  run(robot, 1000);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));
  TEST_ASSERT_EQUAL(held, robot.output(BASE));  // still holding
  TEST_ASSERT_EQUAL(0, drain(robot));
  robot.enable(now);
  run(robot, 1000);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));  // the stopped action is not resumed
}

void test_stop_without_a_valid_id_still_stops() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, MOVE);
  run(robot, 100);
  send(robot, "{\"type\":\"stop\"}");
  int held = robot.position(BASE);
  run(robot, 500);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));
}

void test_jog_and_deadman() {
  Robot robot(CONFIG);
  makeReady(robot);
  TEST_ASSERT_TRUE(send(robot, "{\"type\":\"jog\",\"joint\":\"wristRoll\",\"dir\":-1}"));
  run(robot, 445);
  int moved = robot.position(WRIST_ROLL);
  TEST_ASSERT_TRUE(moved <= 1416 && moved >= 1408);
  run(robot, 1000);
  TEST_ASSERT_INT_WITHIN(4, moved, robot.position(WRIST_ROLL));
  send(robot, "{\"type\":\"jog\",\"joint\":\"base\",\"dir\":1}");
  run(robot, 100);
  send(robot, "{\"type\":\"jogStop\"}");
  moved = robot.position(BASE);
  TEST_ASSERT_TRUE(moved > 1500);
  run(robot, 300);
  TEST_ASSERT_EQUAL(moved, robot.position(BASE));
}

void test_jog_after_a_stall_does_not_move() {
  Robot robot(CONFIG);
  makeReady(robot);
  robot.jog(BASE, 1, now);
  now += 2000;
  robot.heard(now);
  robot.tick(now);
  TEST_ASSERT_EQUAL(1500, robot.position(BASE));
}

void test_limits() {
  Robot robot(CONFIG);
  makeReady(robot);
  for (int i = 0; i < 100; i++) {
    robot.jog(SHOULDER, 1, now);
    run(robot, 100);
  }
  TEST_ASSERT_EQUAL(2500, robot.position(SHOULDER));
  for (int i = 0; i < 100; i++) {
    robot.jog(SHOULDER, -1, now);
    run(robot, 100);
  }
  TEST_ASSERT_EQUAL(1170, robot.position(SHOULDER));
}

void test_silent_server_halts() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, "{\"type\":\"execute\",\"actionId\":\"far\",\"action\":{\"type\":\"move\",\"name\":\"x\",\"position\":"
              "{\"base\":2400,\"shoulder\":1500,\"elbow\":1500,\"wristPitch\":700,\"wristRoll\":1500}}}");
  robot.heard(now);
  uint32_t start = now;
  while (now - start < 2995) robot.tick(now += 5);
  TEST_ASSERT_FALSE(robot.takeDisconnect());
  robot.tick(now += 5);
  TEST_ASSERT_TRUE(robot.takeDisconnect());
  TEST_ASSERT_FALSE(robot.takeDisconnect());
  int held = robot.position(BASE);
  while (now - start < 9000) robot.tick(now += 5);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));
  robot.connected(now);
  run(robot, 1000);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));
}

// Messages that were stuck in the network while the arm gave up on the server.
void test_late_messages_after_silence_are_ignored() {
  Robot robot(CONFIG);
  robot.start(HOME);
  robot.connected(now);
  robot.tick(now += 3000);
  send(robot, "{\"type\":\"enable\"}");
  run(robot, 100);
  send(robot, MOVE);
  send(robot, "{\"type\":\"jog\",\"joint\":\"base\",\"dir\":1}");
  run(robot, 1000);
  TEST_ASSERT_EQUAL(1500, robot.position(BASE));
  TEST_ASSERT_EQUAL(0, drain(robot));
}

void test_disconnect_halts_and_forgets_replies() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, MOVE);
  run(robot, 100);
  robot.disconnected();
  int held = robot.position(BASE);
  robot.connected(now);
  run(robot, 1000);
  TEST_ASSERT_EQUAL(held, robot.position(BASE));
  TEST_ASSERT_EQUAL(0, drain(robot));
}

void test_release_needs_a_new_hello() {
  Robot robot(CONFIG);
  makeReady(robot);
  robot.release();
  TEST_ASSERT_EQUAL(0, robot.output(BASE));
  TEST_ASSERT_FALSE(robot.positionKnown());
  TEST_ASSERT_TRUE(robot.takeDisconnect());  // so that the operator is warned before servos come back on
  run(robot, 1000);
  TEST_ASSERT_EQUAL(0, robot.output(BASE));
}

void test_failed_driver_never_becomes_ready() {
  Robot robot(CONFIG);
  makeReady(robot);
  send(robot, MOVE);
  drain(robot);
  robot.driverFailed();
  expectReply(robot, Reply::REJECTED, "a1");
  robot.enable(now);
  run(robot, 5000);
  TEST_ASSERT_EQUAL(0, drain(robot));
}

void test_time_wraparound() {
  Robot robot(CONFIG);
  now = 0xFFFFFF00u;
  makeReady(robot);
  send(robot, MOVE);
  run(robot, 1100);
  TEST_ASSERT_EQUAL(1700, robot.position(BASE));
}

void test_invalid_messages() {
  Robot robot(CONFIG);
  makeReady(robot);
  const char *bad[] = {
      "garbage", "{}", "[]", "null", "{\"type\":\"fly\"}", "{\"type\":\"jog\",\"joint\":\"neck\",\"dir\":1}",
      "{\"type\":\"jog\",\"joint\":\"base\",\"dir\":5}", "{\"type\":\"jog\",\"joint\":\"base\",\"dir\":\"1\"}",
      "{\"type\":\"heartbeat\"}",
      "{\"type\":\"execute\",\"actionId\":\"0123456789012345678901234567890123456789X\",\"action\":{\"type\":\"wait\",\"ms\":500}}",
  };
  for (const char *message : bad) TEST_ASSERT_FALSE_MESSAGE(send(robot, message), message);
  run(robot, 500);
  TEST_ASSERT_EQUAL(1500, robot.position(BASE));
  TEST_ASSERT_EQUAL(0, drain(robot));
}

void test_written_messages() {
  Robot robot(CONFIG);
  makeReady(robot);
  char out[512];
  writeHello(robot, "key", "boot", out, sizeof(out));
  TEST_ASSERT_EQUAL_STRING("{\"type\":\"hello\",\"key\":\"key\",\"bootId\":\"boot\",\"positionKnown\":true}", out);
  writeRobotState(robot, out, sizeof(out));
  TEST_ASSERT_EQUAL_STRING("{\"type\":\"state\",\"position\":{\"base\":1500,\"shoulder\":1500,\"elbow\":1500,"
                           "\"wristPitch\":700,\"wristRoll\":1500,\"claw\":1870},\"actionId\":null}", out);
  send(robot, "{\"type\":\"heartbeat\",\"seq\":7}");
  send(robot, MOVE);
  send(robot, "{\"type\":\"stop\",\"stopId\":\"s\"}");
  const char *expected[] = {"{\"type\":\"pong\",\"seq\":7}", "{\"type\":\"accepted\",\"actionId\":\"a1\"}",
                            "{\"type\":\"stopped\",\"stopId\":\"s\"}"};
  for (const char *text : expected) {
    TEST_ASSERT_TRUE(robot.nextReply(last));
    writeReply(last, out, sizeof(out));
    TEST_ASSERT_EQUAL_STRING(text, out);
  }
}

static int runAll() {
  UNITY_BEGIN();
  RUN_TEST(test_starts_without_motion);
  RUN_TEST(test_keeps_the_pose_it_finds);
  RUN_TEST(test_out_of_range_read_back_is_unknown);
  RUN_TEST(test_enable_powers_servos_one_at_a_time);
  RUN_TEST(test_stop_interrupts_powering_up);
  RUN_TEST(test_move);
  RUN_TEST(test_claw_and_wait);
  RUN_TEST(test_repeated_action_is_performed_once);
  RUN_TEST(test_refuses_what_it_must);
  RUN_TEST(test_stop_holds_until_enabled_again);
  RUN_TEST(test_stop_without_a_valid_id_still_stops);
  RUN_TEST(test_jog_and_deadman);
  RUN_TEST(test_jog_after_a_stall_does_not_move);
  RUN_TEST(test_limits);
  RUN_TEST(test_silent_server_halts);
  RUN_TEST(test_late_messages_after_silence_are_ignored);
  RUN_TEST(test_disconnect_halts_and_forgets_replies);
  RUN_TEST(test_release_needs_a_new_hello);
  RUN_TEST(test_failed_driver_never_becomes_ready);
  RUN_TEST(test_time_wraparound);
  RUN_TEST(test_invalid_messages);
  RUN_TEST(test_written_messages);
  return UNITY_END();
}

#ifdef ARDUINO
void setup() {
  delay(2000);
  runAll();
}
void loop() {}
#else
int main() { return runAll(); }
#endif
