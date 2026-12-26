// 같은 영상 = 같은 점수(분석 프레임 고정)와 녹화 끊김 완화 설정 확인
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "www", "index.html"), "utf8");

assert(html.includes("poseLandmarker.detectForVideo(freezeAnalysisFrame(), ts)"), "분석 검출은 고정한 프레임으로 해야 합니다.");
assert(/if \(fast && SUPPORTS_RVFC\) watchTargetFrame\(\);\s*video\.currentTime = safeTarget;/.test(html), "seek 전에 프레임 알림을 등록해야 합니다.");
assert(!/if \(fast\) \{\s*finish\(video\.currentTime\);\s*return;/.test(html), "seeked만 보고 바로 검출하면 안 됩니다.");
const expectedAthletes = new Function("capturePoseMode", `${/function captureExpectedAthletes\(\) \{[\s\S]*?\n      \}/.exec(html)[0]} return captureExpectedAthletes();`);
assert.strictEqual(expectedAthletes("pair"), 2, "복식 촬영은 2명만 찾아야 합니다.");
assert(html.includes("const wanted = captureExpectedAthletes();"), "촬영 인원만큼만 찾아야 합니다.");
assert(expectedAthletes("single") === 1, "개인 촬영은 1명만 찾아야 합니다.");
assert(html.includes("await configureCapturePoseCount(landmarker);"), "촬영 검출 전에 인원 설정을 맞춰야 합니다.");
assert(/if \(now < nextDrawAt - 4\) return;/.test(html), "녹화 합성은 30fps로 제한해야 합니다.");
const worker = fs.readFileSync(path.join(__dirname, "..", "www", "service-worker.js"), "utf8");
for (const match of html.matchAll(/^\s*import .* from "(\.\/[^"]+)";/gm)) {
  assert(worker.includes(`"${match[1]}"`), `오프라인 목록 누락: ${match[1]}`);
}
console.log("stable score / capture smoothness: OK");
