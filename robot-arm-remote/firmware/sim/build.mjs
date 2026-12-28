// Builds the arm logic for this computer, without a board. Needs g++, clang++ or Visual Studio with C++,
// and the libraries PlatformIO downloads (pio pkg install -d firmware).
//   node sim/build.mjs               builds sim/build/robot-sim, the arm logic as a program
//   node sim/build.mjs --acceptance  and runs the server's acceptance tests against it
//   node sim/build.mjs --test        builds and runs test/test_robot
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'sim', 'build');
mkdirSync(out, { recursive: true });

function library(name, file) {
  const base = join(root, '.pio', 'libdeps');
  const found = (existsSync(base) ? readdirSync(base) : [])
    .map((env) => join(base, env, name, 'src')).find((path) => existsSync(join(path, file)));
  if (!found) throw new Error(`${name} is missing. Run: pio pkg install -d firmware`);
  return found;
}

const testing = process.argv.includes('--test');
const includes = ['include', 'lib/arm', 'lib/robot'].map((path) => join(root, path));
includes.push(library('ArduinoJson', 'ArduinoJson.h'));
const sources = ['lib/robot/Robot.cpp', 'lib/robot/RobotProtocol.cpp'].map((path) => join(root, path));
if (testing) {
  const unity = library('Unity', 'unity.h');
  includes.push(unity);
  sources.push(join(unity, 'unity.c'), join(root, 'test/test_robot/test_main.cpp'));
} else {
  sources.push(join(root, 'sim/main.cpp'));
}
const program = join(out, `${testing ? 'robot-test' : 'robot-sim'}${process.platform === 'win32' ? '.exe' : ''}`);

const gnu = ['g++', 'clang++'].find((name) => spawnSync(name, ['--version']).status === 0);
if (gnu) {
  execFileSync(gnu, ['-std=c++17', '-Wall', '-O1', '-pthread', ...includes.map((path) => `-I${path}`),
    ...sources.flatMap((path) => (path.endsWith('.c') ? ['-x', 'c++', path, '-x', 'none'] : [path])), '-o', program],
  { stdio: 'inherit' });
} else {
  const vswhere = join(process.env['ProgramFiles(x86)'] ?? '', 'Microsoft Visual Studio/Installer/vswhere.exe');
  if (!existsSync(vswhere)) throw new Error('No C++ compiler found (g++, clang++ or Visual Studio).');
  const studio = execFileSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8' }).trim();
  const quote = (path) => `"${path}"`;
  const script = join(out, 'build.cmd');
  writeFileSync(script, [
    '@echo off',
    `call ${quote(join(studio, 'VC/Auxiliary/Build/vcvars64.bat'))} >nul || exit /b 1`,
    `cl /nologo /std:c++17 /EHsc /W3 /O1 /utf-8 /D_CRT_SECURE_NO_WARNINGS ${includes.map((path) => `/I${quote(path)}`).join(' ')} `
      + `${sources.map(quote).join(' ')} /Fo${quote(out + '/').replaceAll('\\', '/')} /Fe${quote(program)}`,
  ].join('\r\n'));
  execFileSync('cmd.exe', ['/d', '/s', '/c', `"${script}"`], {
    stdio: 'inherit',
    windowsVerbatimArguments: true,
    env: { ...process.env, PATH: `${process.env.PATH};${dirname(vswhere)}` },
  });
}

if (testing) process.exit(spawnSync(program, { stdio: 'inherit' }).status ?? 1);
console.log(`Built ${program}`);
if (process.argv.includes('--acceptance')) {
  const { status } = spawnSync(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--test', 'test/acceptance.test.ts'],
    { cwd: join(root, '../server'), stdio: 'inherit', env: { ...process.env, FIRMWARE_SIM: program } });
  process.exit(status ?? 1);
}
