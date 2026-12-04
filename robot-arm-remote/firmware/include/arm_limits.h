#pragma once
#include "ArmController.h"

// Servo pulse widths in microseconds, measured on the 6-DOF arm on 2026-12-04 through the PCA9685.
// Order: base, shoulder, elbow, wrist pitch, wrist roll, claw. Keep in sync with tools/limits.json.
static const Limits ARM_LIMITS[JOINT_COUNT] = {{600, 2400}, {1170, 2500}, {600, 1820},
                                               {500, 1800}, {600, 2500},  {1430, 2220}};
// The arm drives to this pose at every power-up.
static const int ARM_HOME[JOINT_COUNT] = {1500, 1500, 1500, 700, 1500, 1870};
static const ArmConfig ARM_CONFIG(ARM_LIMITS, ARM_HOME, 1430 /* claw open */, 2220 /* claw closed */);
