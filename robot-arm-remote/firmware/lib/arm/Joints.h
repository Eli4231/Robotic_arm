#pragma once
#include <stdint.h>

// Joint i is on PCA9685 channel i.
enum JointId : uint8_t { BASE, SHOULDER, ELBOW, WRIST_PITCH, WRIST_ROLL, CLAW, JOINT_COUNT };

// Servo pulse widths in microseconds.
struct Limits {
  int min;
  int max;
};
