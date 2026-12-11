// Moves joints by small amounts over the same WebSocket protocol as the phone app.
// The app must be closed: the arm accepts one client at a time.
//   node move.mjs <arm-ip> state
//   node move.mjs <arm-ip> base:+100 elbow:-60      (microseconds, one joint after the other)
const [ip, ...moves] = process.argv.slice(2);
const SPEED = 300; // us/s, matches the test firmware
const MAX_STEP = 250; // refuses bigger single moves, so a typo can't swing the arm

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let state = null;
const socket = new WebSocket(`ws://${ip}:81`);
const send = (command) => socket.send(JSON.stringify(command));

socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.type === 'busy') {
    console.log('busy: the app is still connected');
    process.exit(1);
  }
  if (message.type === 'state') state = message;
};
socket.onerror = () => {
  console.log('connection failed');
  process.exit(1);
};

const positions = () => {
  const { type, estop, ...joints } = state;
  return Object.entries(joints).map(([name, us]) => `${name}=${us}`).join(' ') + (estop ? ' ESTOP' : '');
};

socket.onopen = async () => {
  const ping = setInterval(() => send({ cmd: 'ping' }), 500);
  while (!state) await sleep(50);
  console.log('before', positions());
  for (const move of moves) {
    if (move === 'state') continue;
    const [joint, amount] = move.split(':');
    const delta = Number(amount);
    if (!(joint in state) || !delta || Math.abs(delta) > MAX_STEP) {
      console.log('skipped', move);
      continue;
    }
    const end = Date.now() + (Math.abs(delta) / SPEED) * 1000;
    while (Date.now() < end) {
      send({ cmd: 'jog', joint, dir: Math.sign(delta) });
      await sleep(Math.min(100, Math.max(0, end - Date.now())));
    }
    send({ cmd: 'stop' });
    await sleep(500);
  }
  console.log('after ', positions());
  clearInterval(ping);
  socket.close();
  setTimeout(() => process.exit(0), 200);
};
