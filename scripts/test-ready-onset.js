// 준비 정지 구간 탐지(detectReadyOnset) 단위 테스트.
// 배포본 www/index.html의 실제 함수를 추출해 합성 곡선으로 검증한다. (루트 index.html은 www로 보내는 안내 파일)
const fs = require("fs");
const path = require("path");

function extract(html, sig) {
  const s = html.indexOf(sig);
  if (s === -1) { console.error("함수를 찾지 못함:", sig); process.exit(1); }
  let d = 0, i = html.indexOf("{", s), e = -1;
  for (; i < html.length; i++) { if (html[i] === "{") d++; else if (html[i] === "}") { d--; if (d === 0) { e = i + 1; break; } } }
  return html.slice(s, e);
}

let failures = 0;
function check(name, cond) {
  console.log((cond ? "PASS" : "FAIL") + " " + name);
  if (!cond) failures += 1;
}

// 2.6fps 합성 곡선: 구간별 움직임 값으로 표본 생성
function curve(segments, dur = 60) {
  const samples = [];
  for (let t = 0; t <= dur; t += 1 / 2.6) {
    let motion = 0.02;
    for (const [from, to, value] of segments) if (t >= from && t < to) motion = value;
    samples.push({ time: Math.round(t * 100) / 100, motion, valid: true });
  }
  return samples;
}

for (const rel of [path.join("www", "index.html")]) {
  const html = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const detectReadyOnset = new Function(extract(html, "function detectReadyOnset(motionSamples") + "\nreturn detectReadyOnset;")();

  // 인사(움직임) 후 준비 정지, 그 뒤 지속 동작 -> 정지 종료(약 6초)를 잡아야 한다
  const bowThenReady = curve([[0, 2, 0.5], [2, 6, 0.02], [6, 60, 0.8]]);
  const r1 = detectReadyOnset(bowThenReady, 60);
  check(rel + " 인사 후 준비", r1 !== null && Math.abs(r1 - 6) <= 1.0);

  // 준비 완성 상태로 시작해 바로 동작 -> 초반 정지 종료(약 3초)
  const readyStart = curve([[0, 3, 0.02], [3, 60, 0.8]]);
  const r2 = detectReadyOnset(readyStart, 60);
  check(rel + " 준비 완성 시작", r2 !== null && Math.abs(r2 - 3) <= 1.5);

  // 인사만 하고 다시 서서 정지 지속 -> 후보 없음(폴백)
  const bowOnly = curve([[0, 2, 0.02], [2, 3, 0.5], [3, 60, 0.02]]);
  check(rel + " 인사만이면 후보 없음", detectReadyOnset(bowOnly, 60) === null);

  // 정지 구간이 아예 없음 -> 후보 없음
  const alwaysMoving = curve([[0, 60, 0.8]]);
  check(rel + " 정지 없으면 후보 없음", detectReadyOnset(alwaysMoving, 60) === null);
}

if (failures) { console.error(failures + "개 실패"); process.exit(1); }
console.log("준비동작 onset 테스트 전부 통과");
