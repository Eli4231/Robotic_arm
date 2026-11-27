// Logic tests: time is injected and no servo is attached, so nothing moves.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <unity.h>

#include "ArmController.h"
#include "Protocol.h"

// Own copy of the starting limits, so calibrating limits.h doesn't change the tests.
static const ArmConfig CONFIG({25, 105}, {89, 98}, {77, 87}, {62, 87}, 62, 87);

// Calls tick every 10ms over [from, to].
static void run(ArmController &arm, uint32_t from, uint32_t to) {
  for (uint32_t t = from; t <= to; t += 10) arm.tick(t);
}

static bool send(ArmController &arm, const char *json, uint32_t now = 0) {
  return handleMessage(arm, json, strlen(json), now);
}

void setUp() {}
void tearDown() {}

void test_start_angles() {
  ArmController arm(CONFIG);
  TEST_ASSERT_EQUAL(90, arm.angle(BASE));
  TEST_ASSERT_EQUAL(90, arm.angle(SHOULDER));
  TEST_ASSERT_EQUAL(87, arm.angle(ELBOW));
  TEST_ASSERT_EQUAL(87, arm.angle(CLAW));
  for (uint32_t i = 1; i <= 25; i++) arm.tick(i * 50);
  TEST_ASSERT_EQUAL(62, arm.angle(CLAW));
}

void test_one_step_per_50ms() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  arm.tick(49);
  TEST_ASSERT_EQUAL(90, arm.angle(BASE));
  arm.tick(50);
  TEST_ASSERT_EQUAL(91, arm.angle(BASE));
  arm.tick(99);
  TEST_ASSERT_EQUAL(91, arm.angle(BASE));
  arm.tick(100);
  TEST_ASSERT_EQUAL(92, arm.angle(BASE));
}

void test_deadman() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  run(arm, 0, 300);
  int at300 = arm.angle(BASE);
  TEST_ASSERT_TRUE(at300 > 90 && at300 <= 96);
  run(arm, 310, 1000);
  TEST_ASSERT_EQUAL(at300, arm.angle(BASE));
}

void test_deadman_after_stall() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.jog(BASE, 1, 0);
  arm.tick(5000);
  TEST_ASSERT_EQUAL(90, arm.angle(BASE));
}

void test_millis_wraparound() {
  ArmController arm(CONFIG);
  const uint32_t start = 0xFFFFFFF0u;
  arm.connect(start);
  arm.jog(BASE, 1, start);
  for (uint32_t dt = 0; dt <= 300; dt += 10) arm.tick(start + dt);
  int moved = arm.angle(BASE);
  TEST_ASSERT_TRUE(moved > 90 && moved <= 97);
  for (uint32_t dt = 310; dt <= 1000; dt += 10) arm.tick(start + dt);
  TEST_ASSERT_EQUAL(moved, arm.angle(BASE));
}

void test_limits() {
  ArmController arm(CONFIG);
  arm.connect(0);
  for (uint32_t t = 0; t <= 1000; t += 10) {
    arm.jog(SHOULDER, 1, t);
    arm.tick(t);
  }
  TEST_ASSERT_EQUAL(98, arm.angle(SHOULDER));
  for (uint32_t t = 1010; t <= 2000; t += 10) {
    arm.jog(SHOULDER, -1, t);
    arm.tick(t);
  }
  TEST_ASSERT_EQUAL(89, arm.angle(SHOULDER));
}

void test_estop() {
  ArmController arm(CONFIG);
  arm.connect(0);
  arm.claw(true);
  arm.jog(BASE, 1, 0);
  run(arm, 0, 200);
  arm.estop();
  int base = arm.angle(BASE);
  int claw = arm.angle(CLAW);
  TEST_ASSERT_TRUE(arm.estopped());
  TEST_ASSERT_FALSE(arm.jog(BASE, 1, 210));
  TEST_ASSERT_FALSE(arm.claw(false));
  run(arm, 210, 600);
  arm.disconnect();
  TEST_ASSERT_TRUE(arm.estopped());
  run(arm, 610, 900);
  TEST_ASSERT_EQUAL(base, arm.angle(BASE));
  TEST_ASSERT_EQUAL(claw, arm.angle(CLAW));
  arm.resume();
  TEST_ASSERT_FALSE(arm.estopped());
  run(arm, 910, 1200);
  TEST_ASSERT_EQUAL(claw, arm.angle(CLAW));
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
  int claw = arm.angle(CLAW);
  TEST_ASSERT_TRUE(claw < 87 && claw > 62);
  run(arm, 310, 2000);
  TEST_ASSERT_EQUAL(claw, arm.angle(CLAW));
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
  TEST_ASSERT_EQUAL(91, arm.angle(BASE));
  TEST_ASSERT_EQUAL(91, arm.angle(SHOULDER));
  arm.joystickLongPress();
  arm.setJoystick(0, -1);
  arm.tick(100);
  TEST_ASSERT_EQUAL(91, arm.angle(SHOULDER));
  TEST_ASSERT_EQUAL(86, arm.angle(ELBOW));
  arm.joystickShortPress();  // claw target starts at open, so a press closes it
  arm.setJoystick(1, 0);
  arm.connect(100);
  arm.tick(150);
  TEST_ASSERT_EQUAL(91, arm.angle(BASE));
  arm.disconnect();
  arm.estop();
  arm.joystickShortPress();
  arm.tick(200);
  TEST_ASSERT_EQUAL(91, arm.angle(BASE));
}

void test_protocol_valid() {
  ArmController arm(CONFIG);
  arm.connect(0);
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"ping\"}"));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":-1}"));
  arm.tick(50);
  TEST_ASSERT_EQUAL(89, arm.angle(BASE));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"stop\"}"));
  arm.tick(100);
  TEST_ASSERT_EQUAL(89, arm.angle(BASE));
  TEST_ASSERT_TRUE(send(arm, "{\"cmd\":\"claw\",\"value\":\"close\"}"));
  int claw = arm.angle(CLAW);
  arm.tick(150);
  TEST_ASSERT_EQUAL(claw + 1, arm.angle(CLAW));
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
      "{\"cmd\":\"jog\",\"joint\":\"claw\",\"dir\":1}",
      "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":5}",
      "{\"cmd\":\"jog\",\"joint\":\"base\",\"dir\":\"1\"}",
      "{\"cmd\":\"claw\",\"value\":\"x\"}",
      "{\"cmd\":\"fly\"}",
  };
  for (const char *message : bad) TEST_ASSERT_FALSE_MESSAGE(send(arm, message), message);
  arm.tick(50);
  TEST_ASSERT_EQUAL(90, arm.angle(BASE));
}

void test_write_state() {
  ArmController arm(CONFIG);
  char out[128];
  size_t length = writeState(arm, out, sizeof(out));
  JsonDocument doc;
  TEST_ASSERT_FALSE(deserializeJson(doc, out, length));
  TEST_ASSERT_EQUAL_STRING("state", doc["type"]);
  TEST_ASSERT_EQUAL(90, doc["base"].as<int>());
  TEST_ASSERT_EQUAL(90, doc["shoulder"].as<int>());
  TEST_ASSERT_EQUAL(87, doc["elbow"].as<int>());
  TEST_ASSERT_EQUAL(87, doc["claw"].as<int>());
  TEST_ASSERT_TRUE(doc["estop"].is<bool>());
  TEST_ASSERT_FALSE(doc["estop"].as<bool>());
}

void setup() {
  delay(2000);
  UNITY_BEGIN();
  RUN_TEST(test_start_angles);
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
