#pragma once
#include <stddef.h>

#include "ArmController.h"

// Applies one JSON command to the arm. Returns false if the message is invalid (it is then ignored).
bool handleMessage(ArmController &arm, const char *data, size_t length, uint32_t now);

// Writes the state message into out and returns its length.
size_t writeState(const ArmController &arm, char *out, size_t size);
