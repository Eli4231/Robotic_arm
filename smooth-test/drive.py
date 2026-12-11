"""Send keys to the test firmware and print what it answers.

Usage (with PlatformIO's Python, which has pyserial):
    python drive.py COM3 2t        select joint 2 and sweep it
    python drive.py COM3 x         release all servos
"""
import sys
import time

import serial


def listen(port, seconds):
    end = time.time() + seconds
    while time.time() < end:
        text = port.read(256).decode("utf-8", "replace")
        if text:
            print(text, end="", flush=True)


def main():
    name, keys = sys.argv[1], sys.argv[2]
    port = serial.Serial()
    port.port, port.baudrate, port.timeout = name, 115200, 0.1
    port.dtr = port.rts = False  # try not to reset the board on open
    port.open()
    listen(port, 5)  # lets a reset board finish starting
    for key in keys:
        port.write(key.encode())
        listen(port, 0.3)
    listen(port, 5)  # a sweep takes about 3 seconds
    port.close()


if __name__ == "__main__":
    main()
