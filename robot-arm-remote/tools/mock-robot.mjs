// Mock robot: same protocol and rules as the firmware, no hardware.
// Run directly: node mock-robot.mjs   (listens on port 81)
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';

const limits = JSON.parse(readFileSync(new URL('./limits.json', import.meta.url)));
const [CLAW_OPEN, CLAW_CLOSED] = limits.claw;
const STEP_MS = 50;
const JOG_TIMEOUT_MS = 300;
const CLIENT_TIMEOUT_MS = 3000;
const STATE_MS = 200;
const JOG_JOINTS = ['base', 'shoulder', 'elbow'];

const clamp = (v, [min, max]) => Math.min(max, Math.max(min, v));

function createArm() {
  const angle = Object.fromEntries(Object.entries(limits).map(([j, l]) => [j, clamp(90, l)]));
  let jog = null;
  let clawTarget = CLAW_OPEN;
  let estop = false;
  let lastStep = Date.now();

  function halt() {
    jog = null;
    clawTarget = angle.claw;
  }

  return {
    halt,
    state: () => ({ type: 'state', ...angle, estop }),
    handle(text) {
      let m;
      try { m = JSON.parse(text); } catch { return; }
      if (m?.cmd === 'jog') {
        if (!estop && JOG_JOINTS.includes(m.joint) && (m.dir === 1 || m.dir === -1)) {
          jog = { joint: m.joint, dir: m.dir, at: Date.now() };
        }
      } else if (m?.cmd === 'claw') {
        if (!estop && (m.value === 'open' || m.value === 'close')) {
          clawTarget = m.value === 'open' ? CLAW_OPEN : CLAW_CLOSED;
        }
      } else if (m?.cmd === 'stop') {
        jog = null;
      } else if (m?.cmd === 'estop') {
        halt();
        estop = true;
      } else if (m?.cmd === 'resume') {
        estop = false;
      }
    },
    tick() {
      const now = Date.now();
      if (jog && now - jog.at >= JOG_TIMEOUT_MS) jog = null;
      if (now - lastStep < STEP_MS) return;
      lastStep = now;
      if (estop) return;
      if (jog) angle[jog.joint] = clamp(angle[jog.joint] + jog.dir, limits[jog.joint]);
      angle.claw += Math.sign(clawTarget - angle.claw);
    },
  };
}

export function startMockRobot({ port = 81 } = {}) {
  const arm = createArm();
  const server = new WebSocketServer({ port });
  let owner = null;
  let lastMessage = 0;
  let lastState = 0;

  server.on('connection', (socket) => {
    if (owner) {
      socket.send(JSON.stringify({ type: 'busy' }));
      socket.close();
      return;
    }
    owner = socket;
    lastMessage = Date.now();
    const release = () => {
      if (owner !== socket) return;
      owner = null;
      arm.halt();
    };
    socket.on('message', (data) => {
      if (owner !== socket) return;
      lastMessage = Date.now();
      arm.handle(data.toString());
    });
    socket.on('close', release);
    socket.on('error', release);
  });

  const timer = setInterval(() => {
    const now = Date.now();
    if (owner && now - lastMessage >= CLIENT_TIMEOUT_MS) {
      const silent = owner;
      owner = null;
      arm.halt();
      silent.close();
    }
    arm.tick();
    if (owner && now - lastState >= STATE_MS && owner.readyState === owner.OPEN) {
      lastState = now;
      owner.send(JSON.stringify(arm.state()));
    }
  }, 10);

  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      clearInterval(timer);
      reject(error);
    });
    server.once('listening', () => resolve({
      port: server.address().port,
      close: () => new Promise((done) => {
        clearInterval(timer);
        for (const socket of server.clients) socket.terminate();
        server.close(() => done());
      }),
    }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { port } = await startMockRobot();
  const addresses = Object.values(networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log(`Mock robot on port ${port}. Enter one of these in the app: ${addresses.join(', ')}`);
}
