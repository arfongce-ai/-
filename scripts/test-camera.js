// 촬영 카메라: 후면 고정 + 30fps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const html = fs.readFileSync(path.join(__dirname, '..', 'www/index.html'), 'utf8').replace(/\r\n/g, '\n');
function extractFunction(name) {
  const match = new RegExp(`      (?:async )?function ${name}\\(`).exec(html);
  assert.ok(match, `Missing ${name}`);
  return html.slice(match.index, html.indexOf('\n      }', match.index) + '\n      }'.length);
}
function fakeStream(label, facingMode) {
  const track = { label, stopped: false, getSettings: () => ({ facingMode }), stop() { this.stopped = true; } };
  return { track, getVideoTracks: () => [track], getTracks: () => [track] };
}
function harness(devices) {
  const opened = [];
  const context = vm.createContext({
    console, String, captureWideCameraId: 'front',
    navigator: { mediaDevices: { enumerateDevices: async () => devices } },
    openCaptureStreamForDevice: async (id) => { opened.push(id); return fakeStream(id, 'environment'); }
  });
  for (const name of ['isFrontCaptureTrack', 'captureWideCameraScore', 'ensureRearCaptureStream']) vm.runInContext(extractFunction(name), context);
  return { context, opened };
}
const device = (deviceId, label) => ({ kind: 'videoinput', deviceId, label });

test('front stream is replaced by a rear camera', async () => {
  const { context, opened } = harness([device('f', 'camera 1, facing front'), device('b', 'camera 0, facing back')]);
  const front = fakeStream('camera 1, facing front', 'user');
  await context.ensureRearCaptureStream(front, false);
  assert.deepEqual(opened, ['b']);
  assert.equal(front.track.stopped, true);
});

test('rear stream and PC webcam are kept', async () => {
  const { context, opened } = harness([device('w', 'USB Webcam')]);
  for (const stream of [fakeStream('back', 'environment'), fakeStream('USB Webcam', undefined)]) {
    assert.equal(await context.ensureRearCaptureStream(stream, false), stream);
  }
  assert.deepEqual(opened, []);
});

test('camera and recording request 30fps', () => {
  assert.match(extractFunction('captureVideoConstraints'), /frameRate: \{ ideal: 30 \}/);
  assert.match(extractFunction('createCaptureRecordingStream'), /captureStream\(30\)/);
});
