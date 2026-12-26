// 녹화 파일 정리, 리포트 A4 나누기, 보강운동 추천 범위.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'www/index.html'), 'utf8').replace(/\r\n/g, '\n');
const load = (file) => import(require('node:url').pathToFileURL(path.join(root, file)).href);

test('report pages never exceed A4 and break between sections', () => {
  const start = html.indexOf('      function reportPageSlices(');
  const context = vm.createContext({ Math });
  vm.runInContext(html.slice(start, html.indexOf('\n      }', start) + 8), context);
  const slices = context.reportPageSlices([970, 1694, 2358], 2668, 1980, 60);
  assert.equal(JSON.stringify(slices.map((s) => [s.start, s.height])), '[[0,1694],[1694,974]]');
  assert.ok(slices.every((s) => s.height + s.margin <= 1980));
});

test('a file that is not a fragmented MP4 is left alone', async () => {
  const { flattenFragmentedMp4, toSeekableMp4 } = await load('www/mp4-flatten.mjs');
  assert.equal(flattenFragmentedMp4(new Uint8Array(64)), null);
  const webm = new Blob(['x'], { type: 'video/webm' });
  assert.equal(await toSeekableMp4(webm), webm);
});

test('recommendations are conditioning exercises, not technique practice', async () => {
  const { buildPoomsaeExerciseRecommendations } = await load('www/exercise-library.mjs');
  const finish = (clearStop) => ({ available: true, clearStop });
  const segments = [
    { order: 3, name: '왼앞굽이 왼아래막기', snapScore: 30, stillnessScore: 30, stanceScore: 30, finishMetrics: finish(true) },
    { order: 5, name: '오른발 앞차고 오른지르기', snapScore: 20, stillnessScore: 20, powerScore: 40, finishMetrics: finish(true) },
    { order: 6, name: '왼안막기', snapScore: 0, stillnessScore: 0, finishMetrics: finish(false) }
  ];
  const picks = buildPoomsaeExerciseRecommendations({ segments, summary: { score_100: 70 } });
  assert.ok(picks.length >= 2);
  const practice = ['finish_drill', 'speed_drill', 'technique_hand', 'technique_iso', 'kick_drill', 'guard_hold', 'stance_hold', 'stance_move', 'turn_stop', 'breathing'];
  for (const pick of picks) {
    assert.ok(!practice.includes(pick.kind), pick.name);
    assert.notEqual(pick.focus_need, 'finish_check');
  }
});

test('null segment scores do not become exercise weaknesses', async () => {
  const { buildPoomsaeExerciseRecommendations } = await load('www/exercise-library.mjs');
  const segments = [
    { order: 1, name: '왼앞굽이 왼아래막기', velocityScore: null, snapScore: null, stillnessScore: null, stanceScore: null, powerScore: null }
  ];
  const picks = buildPoomsaeExerciseRecommendations({ segments, summary: { score_100: 90 } });
  assert.ok(picks.length >= 2);
  for (const pick of picks) assert.equal(pick.focus_need, 'general', pick.name);
});

test('reference coverage distinguishes video-only poomsae and analysis waits for references', () => {
  assert.ok(html.includes('video ? "video_only" : "none"'));
  assert.ok(html.includes('await ensureReferencesLoaded(selectedPoomsaeKey);'));
  assert.ok(html.includes('referenceLoadPromises.set(`video:${poomsaeKey}`'));
  // 준비·기합 구간은 반복 문제 집계에서 제외한다.
  assert.ok(html.includes('result.orderLabel === "준비" || result.orderLabel === "기합") return;'));
});

test('live pose detection is limited while recording and unchanged otherwise', async () => {
  const start = html.indexOf('      const CAPTURE_RECORDING_DETECT_INTERVAL_MS');
  const end = html.indexOf('\n      }\n', html.indexOf('function startCapturePoseLoop', start)) + 8;
  // 녹화 중 인식 간격: 1명 50ms, 2명 66ms, 3명 80ms(60Hz 화면에서는 다음 프레임에 맞춰진다).
  for (const [state, athletes, expected] of [['recording', 1, 20], ['recording', 2, 15], ['recording', 3, 12], ['inactive', 3, 60]]) {
    let now = 1000, calls = 0, next = null;
    const context = vm.createContext({
      console, Boolean, performance: { now: () => now }, mediaRecorder: { state },
      capturePoseLoopStarted: false, captureExpectedAthletes: () => athletes, renderCapturePoseFrame: async () => { calls += 1; },
      requestAnimationFrame: (fn) => { next = fn; }
    });
    vm.runInContext(html.slice(start, end), context);
    context.startCapturePoseLoop();
    for (let i = 0; i < 60; i += 1) { await next(); now += 1000 / 60; } // 화면 60Hz로 1초
    assert.ok(Math.abs(calls - expected) <= 1, `${state}/${athletes}명: ${calls}`);
  }
});
