#pragma once
#include <stddef.h>

#include "Robot.h"

// JSON messages between the ESP32 and the task server. They are defined in server/src/protocol.ts.

// Applies one message from the server. False: it was invalid and ignored (a stop is always obeyed).
bool handleServerMessage(Robot &robot, int clawOpen, const char *data, size_t length, uint32_t now);

// Each writes one message into out and returns its length.
size_t writeHello(const Robot &robot, const char *key, const char *bootId, char *out, size_t size);
size_t writeReply(const Reply &reply, char *out, size_t size);
size_t writeRobotState(const Robot &robot, char *out, size_t size);
