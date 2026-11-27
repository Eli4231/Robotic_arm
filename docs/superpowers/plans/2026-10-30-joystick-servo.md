# Joystick Servo Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** קרא ציר X של ג'ויסטיק אנלוגי ב-ESP32 והזז סרוו אחד בהתאם לערך.

**Architecture:** קריאת ADC מ-GPIO34, המרה לזווית 0–180 מעלות, כתיבה לסרוו דרך ESP32Servo. הלופ רץ ברציפות ללא delay.

**Tech Stack:** PlatformIO, Arduino framework, ESP32Servo library

**Spec:** ראיית השיחה — ג'ויסטיק ציר X → סרוו אחד, board: upesy_wrover

## Global Constraints

- Board: `upesy_wrover` (ESP32)
- Framework: Arduino
- Joystick VRx → GPIO34 (ADC1 ch6, input-only pin)
- Servo signal → GPIO13 (PWM-capable)
- Joystick VCC → 3.3V, GND → GND
- Servo VCC → 5V (חיצוני מומלץ), GND → GND
- ADC resolution: 12-bit (0–4095)
- Servo range: 0–180 degrees

## Review Focus

- ערכי ADC קיצוניים (0 או 4095) — הסרוו צריך לעבור לקצה ולא לחרוג מהטווח
- רעש ADC — ללא smoothing הסרוו עלול לרעוד; הוסף קריאה ממוצעת
- כוח לסרוו — אם יונק מה-ESP32 הוא עלול לאפס; יש לוודא אספקה חיצונית
- GPIO34 הוא input-only — לא ניתן לכתוב אליו, רק לקרוא (כבר מוגדר נכון)
- ESP32Servo מחייב `attach()` עם טווח מפורש כדי לא לחרוג מגבולות מכניים

---

### Task 1: הוסף ספריית ESP32Servo ל-platformio.ini

**Files:**
- Modify: `platformio.ini`

- [ ] **Step 1: הוסף `lib_deps` לסביבה**

```ini
lib_deps = madhephaestus/ESP32Servo@^3.0.6
```

- [ ] **Step 2: בנה את הפרויקט ווודא שהספרייה מורדת ומתקמפלת**

Run: `pio run` בתיקיית הפרויקט
Expected: BUILD SUCCESS, ספריית ESP32Servo מופיעה בלוג ה-download

- [ ] **Step 3: Commit**

```bash
git add platformio.ini
git commit -m "chore: add ESP32Servo library dependency"
```

---

### Task 2: כתוב לוגיקת ג'ויסטיק → סרוו ב-main.cpp

**Files:**
- Modify: `src/main.cpp`

**Interfaces:**
- Consumes: `ESP32Servo` — `Servo servo; servo.attach(pin, minUs, maxUs); servo.write(angle);`
- Produces: קובץ עצמאי, אין תלויות חוצות

- [ ] **Step 1: כתוב את main.cpp**

```cpp
#include <Arduino.h>
#include <ESP32Servo.h>

const int JOYSTICK_X_PIN = 34;
const int SERVO_PIN      = 13;
const int ADC_MAX        = 4095;
const int SAMPLES        = 5;

Servo servo;

int readSmoothed() {
    long sum = 0;
    for (int i = 0; i < SAMPLES; i++) sum += analogRead(JOYSTICK_X_PIN);
    return sum / SAMPLES;
}

void setup() {
    Serial.begin(115200);
    servo.attach(SERVO_PIN, 500, 2400);
}

void loop() {
    int raw   = readSmoothed();
    int angle = map(raw, 0, ADC_MAX, 0, 180);
    servo.write(angle);
    Serial.printf("raw: %4d  angle: %3d\n", raw, angle);
    delay(20);
}
```

- [ ] **Step 2: בנה ווודא אין שגיאות קומפילציה**

Run: `pio run`
Expected: BUILD SUCCESS

- [ ] **Step 3: העלה ל-ESP32 ובדוק Serial Monitor**

Run: `pio run --target upload && pio device monitor --baud 115200`
Expected: שורות `raw: XXXX  angle: XXX` מתעדכנות בזמן שמזיזים את הג'ויסטיק; הסרוו זז בהתאם

- [ ] **Step 4: Commit**

```bash
git add src/main.cpp
git commit -m "feat: joystick X axis controls servo angle"
```
