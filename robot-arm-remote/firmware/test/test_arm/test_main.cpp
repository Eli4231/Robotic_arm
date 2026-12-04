// Logic tests: time is injected and no servo is attached, so nothing moves.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <unity.h>

#include "ArmController.h"
#include "Protocol.h"

// Own copy of the starting limits, so calibrating limits.h doesn't change the tests.
static const Limits LIMITS[JOINT_COUNT] = {{1000, 2000}, {1480, 1530}, {1000, 1400},
                                           {600, 900},   {1000, 2000}, {1600, 1900}};
// The elbow home is outside its limits on purpose.
static const int HOME[JOINT_COUNT] = {1500, 1500, 1500, 700, 1500, 1750};
static const ArmConfig CONFIG(LIMITS, HOME, 1600, 1900);

// Calls tick every 10ms over [from, to].
static void run(ArmController &arm, uint32_t from, uint32_t to) {
  for (uint32_t t = from; t <= to; t += 10) arm.tick(t);
}

static bool send(ArmController &arm, const char *json, uint32_t now = 0) {
  return handleMessage(arm, json, strlen(json), now);
}

void setUp() {}
void tearDown() {}

void test_start_position() {
  ArmController arm(CONFIG);
  TEST_ASSERT_EQUAL(1500, arm.position(BASE));
  TEST_ASSERT_EQUAL(1400, arm.position(ELBOW));
  TEST_ASSERT_EQUAL(700, arm.position(WRIST_PITCH));
  TEST_ASSERT_EQUAL(1500, arm.position(WRIST_ROLL));
  TEST_ASSERT_EQUAL(1750, arm.position(CLAW));
  run(arm, 0, 1000);
  TEST_ASSERT_EQUAL(1750, arm.position(CLAW));  // nothing moves by itself
}

void test_claw_stops_on_target() {
  ArmController arm(ArmConfig(LIMITS, HOME, 1605, 1895));
  arm.claw(true);
  run(arm, 0, 2000);
  TEST_ASSERT_EQUAL(1605, arm.position(CLAW));
  arm.claw(false);
  run(arm, 2010, 5000);
  TEST_ASSERT_EQUAL(1895, arm.position(CLAW));
}

// The claw can be held like any joint: it moves only while the jog is repeated.
void test_claw_jog() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.claw(true);  // a pending automatic move is replaced by the jog
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"jog\",\"joint\":\"claw\",\"dir\":1}"));
  arm.tick(50);
  TEST_ASSERT_EQUAL(1760, arm.position(CLAW));
  arm.stop();
  run(arm, 60, 1000);
  TEST_ASSERT_EQUAL(1760, arm.position(CLAW));
  for (uint32_t t = 1010; t <= 3000; t += 10) {
    arm.jog(CLAW, 1, t);
    arm.tick(t);
  }
  TEST_ASSERT_EQUAL(1900, arm.position(CLAW));
  arm.jog(CLAW, -1, 3000);
  run(arm, 3010, 5000);  // never repeated: the deadman halts it
  TEST_ASSERT_TRUE(arm.position(CLAW) < 1900 && arm.position(CLAW) >= 1840);
}

void test_wrist_joints() {
  ArmController arm(CONFIG);
  arm.connect(0);
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"jog\",\"joint\":\"wristPitch\",\"dir\":1}"));
  arm.tick(50);
  TEST_ASSERT_EQUAL(710, arm.position(WRIST_PITCH));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"jog\",\"joint\":\"wristRoll\",\"dir\":-1}", 50));
  arm.tick(100);
  TEST_ASSERT_EQUAL(1490, arm.position(WRIST_ROLL));
  TEST_ASSERT_EQUAL(710, arm.position(WRIST_PITCH));
}

void test_one_step_per_50ms() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  arm.tick(49);
  TEST_ASSERT_EQUAL(1500, arm.position(BASE));
  arm.tick(50);
  TEST_ASSERT_EQUAL(1510, arm.position(BASE));
  arm.tick(99);
  TEST_ASSERT_EQUAL(1510, arm.position(BASE));
  arm.tick(100);
  TEST_ASSERT_EQUAL(1520, arm.position(BASE));
}

void test_deadman() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  run(arm, 0, 300);
  int at300 = arm.position(BASE);
  TEST_ASSERT_TRUE(at300 > 1500 && at300 <= 1560);
  run(arm, 310, 1000);
  TEST_ASSERT_EQUAL(at300, arm.position(BASE));
}

void test_deadman_after_stall() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  arm.tick(5000);
  TEST_ASSERT_EQUAL(1500, arm.position(BASE));
}

void test_millis_wraparound() {
  ArmController arm(CONFIG);
  const uint32_t start = 0xFFFFFFF0u;
  arm.connect(start);
  arm.jog(BASE, 1, start);
  for (uint32_t dt = 0; dt <= 300; dt += 10) arm.tick(start + dt);
  int moved = arm.position(BASE);
  TEST_ASSERT_TRUE(moved > 1500 && moved <= 1570);
  for (uint32_t dt = 310; dt <= 1000; dt += 10) arm.tick(start + dt);
  TEST_ASSERT_EQUAL(moved, arm.position(BASE));
}

void test_limits() {
  ArmController arm(CONFIG);
  arm.connect(0);
  for (uint32_t t = 0; t <= 1000; t += 10) {
    arm.jog(SHOULDER, 1, t);
    arm.tick(t);
  }
  TEST_ASSERT_EQUAL(1530, arm.position(SHOULDER));
  for (uint32_t t = 1010; t <= 2000; t += 10) {
    arm.jog(SHOULDER, -1, t);
    arm.tick(t);
  }
  TEST_ASSERT_EQUAL(1480, arm.position(SHOULDER));
}

void test_estop() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.claw(true);
  arm.jog(BASE, 1, 0);
  run(arm, 0, 200);
  arm.estop();
  int base = arm.position(BASE);
  int claw = arm.position(CLAW);
  TEST_ASSERT_TRUE(arm.estopped());
  TEST_ASSERT_FALSE(arm.jog(BASE, 1, 210));
  TEST_ASSERT_FALSE(arm.claw(false));
  run(arm, 210, 600);
  arm.disconnect();
  TEST_ASSERT_TRUE(arm.estopped());
  run(arm, 610, 900);
  TEST_ASSERT_EQUAL(base, arm.position(BASE));
  TEST_ASSERT_EQUAL(claw, arm.position(CLAW));
  arm.resume();
  TEST_ASSERT_FALSE(arm.estopped());
  run(arm, 910, 1200);
  TEST_ASSERT_EQUAL(claw, arm.position(CLAW));
}

void test_single_owner() {
  ArmController arm(CONFIG);
  TEST_ASSERT_TRUE(arm.connect(0));
  TEST_ASSERT_FALSE(arm.connect(10));
  TEST_ASSERT_TRUE(arm.appInControl());
  arm.disconnect();
  TEST_ASSERT_FALSE(arm.appInControl());
  TEST_ASSERT_TRUE(arm.connect(20));
}

void test_disconnect_halts_claw() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.claw(true);
  run(arm, 0, 300);
  arm.disconnect();
  int claw = arm.position(CLAW);
  TEST_ASSERT_TRUE(claw < 1750 && claw > 1600);
  run(arm, 310, 2000);
  TEST_ASSERT_EQUAL(claw, arm.position(CLAW));
}

void test_client_timeout() {
  ArmController arm(CONFIG);
  TEST_ASSERT_FALSE(arm.clientTimedOut(10000));
  arm.connect(0);
  TEST_ASSERT_FALSE(arm.clientTimedOut(2999));
  TEST_ASSERT_TRUE(arm.clientTimedOut(3000));
  arm.touch(2000);
  TEST_ASSERT_FALSE(arm.clientTimedOut(4999));
  TEST_ASSERT_TRUE(arm.clientTimedOut(5000));
}

void test_joystick_arbitration() {
  ArmController arm(CONFIG);
  arm.setJoystick(1, 1);
  arm.tick(50);
  TEST_ASSERT_EQUAL(1510, arm.position(BASE));
  TEST_ASSERT_EQUAL(1510, arm.position(SHOULDER));
  arm.joystickLongPress();
  arm.setJoystick(0, -1);
  arm.tick(100);
  TEST_ASSERT_EQUAL(1510, arm.position(SHOULDER));
  TEST_ASSERT_EQUAL(1390, arm.position(ELBOW));
  arm.joystickShortPress();  // claw starts between open and closed, so a press opens it
  arm.setJoystick(1, 0);
  arm.connect(100);
  arm.tick(150);
  TEST_ASSERT_EQUAL(1510, arm.position(BASE));
  arm.disconnect();
  arm.estop();
  arm.joystickShortPress();
  arm.tick(200);
  TEST_ASSERT_EQUAL(1510, arm.position(BASE));
}

void test_protocol_valid() {
  ArmController arm(CONFIG);
  arm.connect(0);
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"ping\"}"));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":-1}"));
  arm.tick(50);
  TEST_ASSERT_EQUAL(1490, arm.position(BASE));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"stop\"}"));
  arm.tick(100);
  TEST_ASSERT_EQUAL(1490, arm.position(BASE));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"claw\",\"value\":\"close\"}"));
  int claw = arm.position(CLAW);
  arm.tick(150);
  TEST_ASSERT_EQUAL(claw + 10, arm.position(CLAW));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"estop\"}"));
  TEST_ASSERT_TRUE(arm.estopped());
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"resume\"}"));
  TEST_ASSERT_FALSE(arm.estopped());
}

void test_protocol_invalid() {
  ArmController arm(CONFIG);
  arm.connect(0);
  const char *bad[] = {
      "garbage",
      "{}",
      "{\"cmd\":\"jog\",\"joint\":\"neck\",\"dir\":1}",
      "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":5}",
      "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":\"1\"}",
      "{\"cmd\":\"claw\",\"value\":\"x\"}",
      "{\"cmd\":\"fly\"}",
  };
  for (const char *message : bad) TEST_ASSERT_FALSE_MESSAGE(send(arm, message), message);
  arm.tick(50);
  TEST_ASSERT_EQUAL(1500, arm.position(BASE));
}

void test_write_state() {
  ArmController arm(CONFIG);
  char out[256];
  size_t length = writeState(arm, out, sizeof(out));
  JsonDocument doc;
  TEST_ASSERT_FALSE(deserializeJson(doc, out, length));
  TEST_ASSERT_EQUAL_STRING("state", doc["type"]);
  TEST_ASSERT_EQUAL(1500, doc["base"].as<int>());
  TEST_ASSERT_EQUAL(1500, doc["shoulder"].as<int>());
  TEST_ASSERT_EQUAL(1400, doc["elbow"].as<int>());
  TEST_ASSERT_EQUAL(700, doc["wristPitch"].as<int>());
  TEST_ASSERT_EQUAL(1500, doc["wristRoll"].as<int>());
  TEST_ASSERT_EQUAL(1750, doc["claw"].as<int>());
  TEST_ASSERT_TRUE(doc["estop"].is<bool>());
  TEST_ASSERT_FALSE(doc["estop"].as<bool>());
}

void setup() {
  delay(2000);
  UNITY_BEGIN();
  RUN_TEST(test_start_position);
  RUN_TEST(test_claw_stops_on_target);
  RUN_TEST(test_claw_jog);
  RUN_TEST(test_wrist_joints);
  RUN_TEST(test_one_step_per_50ms);
  RUN_TEST(test_deadman);
  RUN_TEST(test_deadman_after_stall);
  RUN_TEST(test_millis_wraparound);
  RUN_TEST(test_limits);
  RUN_TEST(test_estop);
  RUN_TEST(test_single_owner);
  RUN_TEST(test_disconnect_halts_claw);
  RUN_TEST(test_client_timeout);
  RUN_TEST(test_joystick_arbitration);
  RUN_TEST(test_protocol_valid);
  RUN_TEST(test_protocol_invalid);
  RUN_TEST(test_write_state);
  UNITY_END();
}

void loop() {}
