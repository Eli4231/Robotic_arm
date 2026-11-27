#pragma once
#include "ArmController.h"

// Keep in sync with tools/limits.json.
// Shoulder and elbow are the conservative ranges until they are measured on the arm.
static const ArmConfig ARM_CONFIG(
    {25, 105},  // base
    {89, 98},   // shoulder
    {77, 87},   // elbow
    {62, 87},   // claw
    62,         // claw open
    87);        // claw closed, just before the jaws touch
