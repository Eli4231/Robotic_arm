# Robot Arm Remote Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** אפליקציית טלפון שמזיזה את הזרוע הרובוטית דרך WebSocket.

**Architecture:** ה-ESP32 הוא שרת WebSocket. כל כללי התנועה והבטיחות נמצאים במחלקת C++ בלי תלות בחומרה (`ArmController`). האפליקציה שולחת פקודות ומציגה מצב. שרת מדומה ב-Node ובדיקות פרוטוקול אחת משותפות לו ולרובוט האמיתי.

**Tech Stack:** PlatformIO (`espressif32@6.12.0`, Arduino), ESP32Servo, links2004/WebSockets, ArduinoJson 7, Unity; Expo + TypeScript, jest-expo, AsyncStorage; Node 24 (`node:test`, `ws`).

**Spec:** `docs/superpowers/specs/2026-11-27-remote-control-design.md`

## Global Constraints

- שורש העבודה: `C:\Users\elila\OneDrive\מסמכים\PlatformIO\Projects\Robotic_Arm\robot-arm-remote`. לא משנים שום קובץ קיים ב-`Robotic_Arm` מחוץ לתיקייה הזאת.
- פורט `81`. הודעה = אובייקט JSON אחד.
- זמנים: צעד של מעלה כל `50ms`; ‏`jog` נשלח כל `100ms`; ‏Deadman ‏`300ms`; ‏`ping` כל `1000ms`; ניתוק לקוח אחרי `3000ms` שתיקה; `state` כל `200ms`; האפליקציה מנותקת אחרי `1000ms` בלי `state`; ניסיון חוזר אחרי `2000ms`.
- פינים: base=16, shoulder=17, elbow=18, claw=5; ג'ויסטיק X=34, Y=35, כפתור=32. סרוו: 50Hz, פולס 500–2400.
- גבולות התחלתיים: base 25–105, shoulder 89–98, elbow 77–87, claw 62–87 (פתוח=62, סגור=87).
- ג'ויסטיק: deadzone ‏100; מרכז תקין בין 1300 ל-2400; לחיצה ארוכה `600ms`.
- `firmware/include/secrets.h` לא נכנס ל-git.
- בדיקות קושחה על לוח אמיתי רצות עם כוח הסרוואים **מנותק**.
- commit בסוף כל משימה, עם שורת ה-`Co-Authored-By` של הסשן.

## File Structure

```
tools/     package.json, limits.json, mock-robot.mjs, protocol.test.mjs
firmware/  platformio.ini, include/{arm_limits.h,secrets.example.h},
           lib/arm/{ArmController.h,.cpp,Protocol.h,.cpp},
           src/main.cpp, test/test_arm/test_main.cpp
app/       App.tsx, src/{protocol,robotClient,jog,mapping}.ts, src/useRobot.ts,
           src/screens/{ConnectScreen,ControlScreen}.tsx, __tests__/
README.md
```

## Review Focus

1. הקשר נופל בזמן שחץ לחוץ: אחרי חיבור מחדש הזרוע לא ממשיכה לזוז (משימה 4).
2. כתובת IP עם רווחים, עם `ws://` או `:81`, ריקה או שגויה: מתוקנת או נדחית (משימה 4).
3. לחיצה על חץ שני ואז שחרור הראשון: השני ממשיך (משימה 4).
4. `disconnect()` בזמן המתנה לניסיון חוזר, או אירוע מאוחר מ-socket ישן: אין חיבור מחדש ואין שינוי מצב (משימה 4).
5. ניתוק של לקוח שנדחה (`busy`) לא לוקח את השליטה מהלקוח הראשון (משימה 1).

---

### Task 1: בדיקות הפרוטוקול ושרת מדומה

**Files:** Create: `tools/package.json`, `tools/limits.json`, `tools/mock-robot.mjs`, `tools/protocol.test.mjs`

**Interfaces:**
- Produces: `startMockRobot({ port = 81 }): Promise<{ port: number, close(): Promise<void> }>` (`port: 0` = פורט פנוי). הרצה ישירה (`node mock-robot.mjs`) מאזינה ב-81 ומדפיסה את כתובות ה-IPv4 של המחשב.
- Produces: `limits.json`: `{"base":[25,105],"shoulder":[89,98],"elbow":[77,87],"claw":[62,87]}`.
- Produces: `npm test` ב-`tools/`. בלי `ROBOT_URL` הבדיקות רצות מול השרת המדומה; עם `ROBOT_URL=ws://<ip>:81` מול הרובוט.

- [ ] **Step 1:** `package.json` עם `"type": "module"`, תלות `ws`, ו-`"test": "node --test protocol.test.mjs"`. להריץ `npm install`.
- [ ] **Step 2:** לכתוב את `protocol.test.mjs`. הלקוח: `WebSocket` המובנה של Node, שולח `ping` כל 1000ms (אלא אם הבדיקה מבטלת). כל בדיקה מתחילה ב-`resume`, מסיימת בסגירה וממתינה 200ms. תנועה בודקים בכיוון שיש בו מקום (לפי `limits.json`).

| שם הבדיקה | פעולה | Assert |
|---|---|---|
| `state is sent every 200ms` | האזנה שנייה | 3–7 הודעות; שדות `base,shoulder,elbow,claw,estop`; כל זווית בגבולות |
| `jog moves and stop halts` | `jog` על base כל 100ms במשך 600ms, `stop` | הזווית השתנתה בכיוון הנכון; אחרי 300ms, שתי דגימות במרחק 500ms זהות |
| `deadman halts a single jog` | `jog` אחד על base, המתנה 700ms | שינוי של 4–8 מעלות; לא משתנה יותר |
| `limits are enforced` | `jog` על shoulder לכל כיוון, במשך `(max−min)×50+500` ms | מגיע בדיוק ל-min ול-max, אף דגימה לא חורגת |
| `claw reaches target despite stop` | `claw close`, מיד `stop`; אחר כך `open` | מגיע ל-87, ואז ל-62 |
| `estop halts and blocks` | `estop` באמצע תנועת צבת, `jog`, `claw` | `estop:true`; אין שינוי זווית |
| `estop survives reconnect` | `estop`, סגירה, חיבור | `estop:true`; אחרי `resume` ‏`jog` עובד |
| `second client gets busy` | לקוח B בזמן ש-A מחובר | B מקבל `{"type":"busy"}` ונסגר; אחר כך A עדיין מזיז, ולקוח C עדיין מקבל `busy` |
| `invalid messages are ignored` | `garbage`, `{}`, `jog` עם `joint:"claw"`, `dir:5`, `dir:"1"`, `claw value:"x"`, `cmd:"fly"` | אין שינוי זווית; החיבור פתוח |
| `silent client is dropped` | בלי `ping` | נסגר אחרי 2.5–5 שניות |
| `disconnect halts the claw` | `claw close` מ-62, סגירה אחרי 300ms, חיבור | זווית בין 62 ל-87 ונשארת קבועה |

- [ ] **Step 3:** להריץ `npm test`. Expected: FAIL (אין `mock-robot.mjs`).
- [ ] **Step 4:** לממש את `mock-robot.mjs` לפי סעיפים 4–5 במסמך התכנון. זוויות התחלה: 90 מוגבל לטווח; יעד הצבת 62.
- [ ] **Step 5:** `npm test`. Expected: 11 pass, 0 fail.
- [ ] **Step 6:** Commit `test: add protocol tests and mock robot`.

### Task 2: לוגיקת הזרוע בקושחה

**Files:** Create: `firmware/platformio.ini`, `firmware/lib/arm/ArmController.{h,cpp}`, `firmware/lib/arm/Protocol.{h,cpp}`, `firmware/include/arm_limits.h`, `firmware/test/test_arm/test_main.cpp`

**Interfaces (Produces):**

```cpp
enum JointId : uint8_t { BASE, SHOULDER, ELBOW, CLAW, JOINT_COUNT };
struct Limits { int min; int max; };
struct ArmConfig {
  Limits limits[JOINT_COUNT];
  int clawOpen, clawClosed;
  uint32_t stepMs = 50, jogTimeoutMs = 300, clientTimeoutMs = 3000;
};
class ArmController {
 public:
  explicit ArmController(const ArmConfig &config);
  int angle(JointId joint) const;
  bool estopped() const;
  bool appInControl() const;
  bool connect(uint32_t now);               // false: כבר יש לקוח שולט
  void disconnect();                        // עוצר הכול, מחזיר לג'ויסטיק
  void touch(uint32_t now);                 // התקבלה הודעה מהלקוח
  bool clientTimedOut(uint32_t now) const;
  bool jog(JointId joint, int dir, uint32_t now);  // false: estop, CLAW, או dir שאינו ±1
  bool claw(bool open);                     // false: estop
  void stop();                              // jog בלבד
  void estop();
  void resume();
  void setJoystick(int xStep, int yStep);   // -1, 0, 1
  void joystickShortPress();                // צבת
  void joystickLongPress();                 // כתף <-> מרפק
  void tick(uint32_t now);                  // קודם Deadman, אחר כך צעד אם עבר stepMs
};
// Protocol.h
bool handleMessage(ArmController &arm, const char *data, size_t length, uint32_t now);  // false: לא תקינה
size_t writeState(const ArmController &arm, char *out, size_t size);
```

`arm_limits.h` מגדיר `const ArmConfig ARM_CONFIG` עם הערכים מ-Global Constraints. ג'ויסטיק לא משפיע כשהאפליקציה שולטת או ב-estop. חישובי זמן בחיסור unsigned.

- [ ] **Step 1:** `platformio.ini`: סביבה `esp32dev` כמו בפרויקט הקיים (`board = esp32dev`, `monitor_speed = 115200`), ‏`platform = espressif32@6.12.0`, ‏`lib_deps`: ‏`madhephaestus/ESP32Servo`, ‏`links2004/WebSockets`, ‏`bblanchon/ArduinoJson@^7`.
- [ ] **Step 2:** לכתוב בדיקות Unity (זמן מוזרק, בלי `delay` ובלי סרוואים). הבדיקות מגדירות `ArmConfig` משלהן עם הגבולות ההתחלתיים, ולא משתמשות ב-`ARM_CONFIG`:

| בדיקה | Assert |
|---|---|
| `test_start_angles` | base=90, shoulder=90, elbow=87, claw=87; אחרי 25 צעדים claw=62 |
| `test_one_step_per_50ms` | `tick` ב-49ms לא מזיז שוב; ב-50ms מזיז מעלה אחת |
| `test_deadman` | `jog` ב-t=0, ‏`tick` כל 10ms עד 1000: שינוי ≤6, אין שינוי אחרי 300 |
| `test_deadman_after_stall` | `jog` ב-0, ‏`tick` ראשון ב-5000: אין תנועה |
| `test_millis_wraparound` | `jog` ב-`0xFFFFFFF0`: זז, ונעצר אחרי 300ms |
| `test_limits` | `jog` ממושך נעצר ב-min וב-max |
| `test_estop` | עוצר jog וצבת; `jog`/`claw` מחזירים false; נשאר אחרי `disconnect` |
| `test_single_owner` | `connect` שני מחזיר false |
| `test_disconnect_halts_claw` | הזווית נשארת קבועה אחרי `disconnect` |
| `test_client_timeout` | false ב-2999, true ב-3000; `touch` מאפס |
| `test_joystick_arbitration` | מזיז בלי לקוח; לא מזיז עם לקוח או estop; לחיצה ארוכה מעבירה Y למרפק |
| `test_protocol_valid` | כל 6 הפקודות מחזירות true ומשנות מצב בהתאם |
| `test_protocol_invalid` | ההודעות השגויות ממשימה 1 מחזירות false |
| `test_write_state` | JSON עם `type:"state"`, ארבע זוויות ו-`estop` |

- [ ] **Step 3:** להריץ `pio test -d firmware --without-uploading --without-testing`. Expected: כשל קומפילציה (המחלקה לא קיימת).
- [ ] **Step 4:** לממש את `ArmController` ו-`Protocol`.
- [ ] **Step 5:** אותה פקודה. Expected: build עובר.
- [ ] **Step 6:** עם לוח מחובר: `pio test -d firmware`. Expected: 14 pass. אם אין לוח, לדווח זאת ולא לסמן את השלב.
- [ ] **Step 7:** Commit `feat(firmware): add arm controller and protocol`.

### Task 3: רשת, סרוואים וג'ויסטיק

**Files:** Create: `firmware/src/main.cpp`, `firmware/include/secrets.example.h`

**Interfaces:** Consumes: `ArmController`, `handleMessage`, `writeState`, `ARM_CONFIG`. Produces: שרת `ws://<ip>:81`. ‏`secrets.h` מגדיר `WIFI_SSID`, `WIFI_PASSWORD`.

- [ ] **Step 1:** לממש את `main.cpp`:
  - `WiFi.begin` בלי המתנה חוסמת, `setAutoReconnect(true)`, `setSleep(false)`; הדפסת ה-IP בכל חיבור.
  - `WebSocketsServer(81)`. בחיבור: אם `connect` נכשל, שולחים `busy` ומנתקים. שומרים את מספר הלקוח השולט; אירועים מלקוח אחר לא נוגעים בבקר.
  - כל הודעת טקסט מהשולט: `touch` ואז `handleMessage`.
  - סדר הלולאה: Serial ‏(`x`), ‏`webSocket.loop()`, בדיקת `clientTimedOut` ו-`WiFi.status()` (ניתוק), ג'ויסטיק, `tick`, כתיבה לסרוואים רק כשזווית השתנתה, `state` כל 200ms.
  - ג'ויסטיק וכפתור כמו בפרויקט הקיים (דגימה כל 50ms). ציר עם מרכז שגוי שולח 0.
  - מקש `x` (גם בתו מעל 126): `detach` לכל הסרוואים ועצירת הכתיבה עד EN/RST.
- [ ] **Step 2:** `pio run -d firmware`. Expected: SUCCESS.
- [ ] **Step 3:** ליצור `secrets.h` (המשתמש ממלא את פרטי ה-WiFi), לוודא ש-`git status` לא מציג אותו, ולצרוב: `pio run -d firmware -t upload`, ואז `pio device monitor -d firmware`. Expected: כתובת IP.
- [ ] **Step 4:** כוח סרוואים מנותק. ב-`tools/`: ‏`$env:ROBOT_URL="ws://<ip>:81"; npm test`. Expected: 11 pass.
- [ ] **Step 5:** Commit `feat(firmware): add websocket server`.

### Task 4: אפליקציה: שכבת תקשורת ולוגיקת לחיצה

**Files:** Create: `app/` (דרך `npx create-expo-app@latest app --template blank-typescript`), `app/src/{protocol,robotClient,jog,mapping}.ts`, `app/__tests__/{protocol,robotClient,jog}.test.ts`

**Interfaces (Produces):**

```ts
// protocol.ts
export type JogJoint = 'base' | 'shoulder' | 'elbow';
export type Dir = 1 | -1;
export type Command =
  | { cmd: 'jog'; joint: JogJoint; dir: Dir }
  | { cmd: 'claw'; value: 'open' | 'close' }
  | { cmd: 'stop' | 'estop' | 'resume' | 'ping' };
export type RobotState = { type: 'state'; base: number; shoulder: number; elbow: number; claw: number; estop: boolean };
export function parseServerMessage(raw: string): RobotState | { type: 'busy' } | null;
export function toRobotUrl(input: string): string | null;
// robotClient.ts
export type Status = 'connected' | 'connecting' | 'disconnected' | 'busy';
export type Snapshot = { status: Status; state: RobotState | null };
export type SocketLike = Pick<WebSocket, 'send' | 'close' | 'readyState' | 'onopen' | 'onmessage' | 'onclose' | 'onerror'>;
export class RobotClient {
  constructor(createSocket?: (url: string) => SocketLike);
  connect(url: string): void;
  disconnect(): void;
  send(command: Command): boolean;          // false אם לא connected
  getSnapshot(): Snapshot;                  // אותו אובייקט עד שיש שינוי
  subscribe(listener: () => void): () => void;
}
// jog.ts
export class JogController {
  constructor(send: (command: Command) => void, intervalMs?: number);  // 100
  press(joint: JogJoint, dir: Dir): void;
  release(joint: JogJoint, dir: Dir): void;
  cancel(options?: { silent?: boolean }): void;
}
// mapping.ts
export type Vertical = 'shoulder' | 'elbow';
export function arrowToJog(arrow: 'up' | 'down' | 'left' | 'right', vertical: Vertical): { joint: JogJoint; dir: Dir };
```

התנהגות: `connected` רק אחרי `state` ראשון. ניסיון חיבור בלי `state` תוך 3000ms נסגר ונכשל **[החלטת מתכנן]**. `busy` נשאר מוצג בזמן הניסיונות החוזרים עד `state` או כשל אחר. `state` הוא `null` כשלא מחוברים. `arrowToJog`: right=base+1, left=base−1, up=vertical+1, down=vertical−1.

- [ ] **Step 1:** ליצור את הפרויקט, להתקין `jest-expo`, `jest`, `@types/jest` (עם `npx expo install`), להגדיר `"test": "jest"` ו-preset ‏`jest-expo`. לוודא שלא נוצר `app/.git`.
- [ ] **Step 2:** לכתוב בדיקות (socket מדומה ו-`jest.useFakeTimers()`):

| בדיקה | Assert |
|---|---|
| `toRobotUrl accepts variants` | `" 192.168.1.5 "`, `"ws://192.168.1.5:81"`, `"192.168.1.5:81"` → `ws://192.168.1.5:81` |
| `toRobotUrl rejects bad input` | `""`, `"abc"`, `"192.168.1"`, `"300.1.1.1"` → `null` |
| `parseServerMessage` | `state` ו-`busy` תקינים; JSON שבור או שדה חסר → `null` |
| `connected after first state` | `connecting` → `connected` |
| `pings every second` | שתי הודעות `ping` אחרי 2000ms |
| `stale state disconnects and retries` | אחרי 1000ms: `disconnected`; אחרי עוד 2000ms נוצר socket חדש |
| `connect attempt times out` | בלי `state` ‏3000ms: `disconnected` ואז ניסיון נוסף |
| `busy is shown and retried` | `status` ‏`busy`; ניסיון נוסף אחרי 2000ms |
| `disconnect cancels retries` | אחרי `disconnect()` ‏10000ms: אין socket חדש |
| `old socket events are ignored` | הודעה מ-socket קודם לא משנה מצב |
| `press repeats every 100ms` | `jog` מיידי ועוד 3 אחרי 300ms |
| `release stops` | `stop` אחד, אין עוד `jog` |
| `second press wins` | אחרי `release` של הראשון ממשיכות הודעות של השני, בלי `stop` |
| `silent cancel does not resume` | `cancel({silent:true})`: שום הודעה נוספת, גם אחרי זמן |
| `arrow mapping` | ארבעת החצים לכל `vertical` |

- [ ] **Step 3:** `npm test` ב-`app/`. Expected: FAIL (מודולים חסרים).
- [ ] **Step 4:** לממש את ארבעת הקבצים. בלי ייבוא React Native בהם.
- [ ] **Step 5:** `npm test` וגם `npx tsc --noEmit`. Expected: הכול עובר.
- [ ] **Step 6:** Commit `feat(app): add robot client and jog logic`.

### Task 5: מסכים

**Files:** Create: `app/src/useRobot.ts`, `app/src/screens/{ConnectScreen,ControlScreen}.tsx`; Modify: `app/App.tsx`

**Interfaces:**
- Consumes: כל מה שיוצא ממשימה 4.
- Produces: `useRobot(): { snapshot: Snapshot; connect(url: string): void; disconnect(): void; send(c: Command): boolean; jog: JogController }`.

- [ ] **Step 1:** `useRobot`: מופע יחיד של `RobotClient` ו-`JogController`, ‏`useSyncExternalStore`. כשה-status יוצא מ-`connected` או כשה-`estop` נדלק: `jog.cancel({silent:true})`. ‏`AppState` שאינו `active`: ‏`jog.cancel()` ואז `disconnect()`; בחזרה: חיבור לאותה כתובת.
- [ ] **Step 2:** `ConnectScreen`: כותרת "ממחזר חכם", שדה "כתובת IP" (מקלדת מספרית), כפתור "התחבר", שמירה ב-AsyncStorage (מפתח `robotHost`, להתקין עם `npx expo install`). טקסטים: "כתובת לא תקינה", "אין חיבור לרובוט", "הרובוט תפוס". ב-`connected` עוברים למסך השליטה. בלי ספריית ניווט.
- [ ] **Step 3:** `ControlScreen` לפי ההדמיה (כחול, כותרת "שליטה ידנית", כפתור חזרה שמנתק):
  - חיווי "מחובר" / "מתחבר" / "מנותק" / "הרובוט תפוס".
  - לוח חצים עם `onPressIn`/`onPressOut`; האמצעי מחליף "כתף"/"מרפק" (מבטל `jog` לפני ההחלפה) ומציג את הפעיל.
  - "פתח" ירוק, "סגור" אדום. כפתור "עצירת חירום" ⇄ "המשך" (פעיל כשמחוברים).
  - זוויות בטקסט קטן. כפתורי תנועה מושבתים בלי חיבור או ב-`estop`. ‏unmount מבטל `jog`.
- [ ] **Step 4:** RTL: `I18nManager.allowRTL(false)` ב-`App.tsx` ויישור עברית מפורש (`textAlign`, `writingDirection`) **[החלטת מתכנן]**. ההגדרה עשויה לא לחול ב-Expo Go או לפני טעינה מחדש, ולכן למיכל לוח החצים ולשורת "פתח"/"סגור" נותנים גם `style={{ direction: 'ltr' }}`. בדיקה ב-Step 6 בטלפון שמוגדר בעברית: חץ ימינה נמצא מימין. `mapping.ts` משנים רק בגלל כיוון הסרוו, לא בגלל היפוך בתצוגה.
- [ ] **Step 5:** `npm test` ו-`npx tsc --noEmit`. Expected: עובר.
- [ ] **Step 6:** בדיקה ידנית עם Expo Go: ‏`node tools/mock-robot.mjs` (לאשר בחומת האש של Windows) ו-`npx expo start`. לבדוק: חיבור, תנועה בלחיצה ממושכת, עצירה בשחרור, צבת, estop, מעבר לרקע, כיבוי השרת וחזרתו, כתובת שגויה.
- [ ] **Step 7:** Commit `feat(app): add connect and manual control screens`.

### Task 6: כיול, בדיקה על הזרוע ו-README

**Files:** Create: `README.md`; Modify: `firmware/include/arm_limits.h`, `tools/limits.json`

- [ ] **Step 1:** המשתמש צורב את הפרויקט הקיים ‏(`pio run -t upload` בתיקייתו, בלי לשנות קבצים), מזיז כתף ומרפק לאט ורושם את הגבולות. אם תנועה נתקעת, עוצרים ב-`x`.
- [ ] **Step 2:** להכניס את הגבולות (עם מרווח 2 מעלות מכל עצירה) לשני הקבצים; `pio test -d firmware` ו-`npm test` ב-`tools/`. Expected: עובר.
- [ ] **Step 3:** לצרוב את הקושחה החדשה, לחבר ספק 5V חיצוני עם GND משותף, ולעבור עם המשתמש על רשימת "על הזרוע" בסעיף 8 של מסמך התכנון. אם חץ זז בכיוון הפוך, לתקן ב-`mapping.ts` ובבדיקה שלו.
- [ ] **Step 4:** `README.md` בעברית: התקנה, `secrets.h`, צריבה, הרצת האפליקציה, שרת מדומה, בטיחות, חזרה לג'ויסטיק בלבד.
- [ ] **Step 5:** Commit `docs: add readme and calibrated limits`.
