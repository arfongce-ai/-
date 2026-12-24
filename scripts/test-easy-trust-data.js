const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "www", "index.html"), "utf8");
let failed = 0;
function check(condition, label) {
  if (!condition) { failed += 1; console.error("FAIL", label); }
  else console.log("ok", label);
}
// 동의 기반: 기본 꺼짐, 명시적으로 켠 경우만 전송
check(!/id="cloudShareToggle" checked/.test(html), "숫자 기록 보내기 기본 꺼짐");
check(html.includes('localStorage.getItem(CLOUD_SHARE_PREF_KEY) === "on"'), "명시 동의(on)일 때만 전송");
check(html.includes("14세 미만은 보호자"), "미성년 보호자 동의 안내");
check(html.includes("영상·사진·이름·파일명은 보내지 않아요"), "영상/파일명 미전송 안내");
// 기준 비교 없는 품새 10개 표시
for (const key of ["taegeuk_7", "taegeuk_8", "keumgang", "taebaek", "pyongwon", "sipjin", "jitae", "cheonkwon", "hansu", "ilyeo"]) {
  check(!new RegExp(`TEXTBOOK_REFERENCE_KEYS = new Set\\(\\[[^\\]]*"${key}"`).test(html), `${key} 교본 기준 없음으로 분류`);
}
check(!html.includes("기준 비교 없음"), "기준 비교 없음 표시 없음(사용자 지시)");
check(html.includes("교본 참고 자세") || html.includes("교본 자세 일치"), "교본은 참고로만 표기");
check(!html.includes("교본 기반"), "교본 기반 표현 없음");
check(html.includes("판정 보류"), "판정 보류 유지");
// 쉬운말 + 전문용어 병기, 큰 버튼
for (const label of ["점수 보기", "결과지", "몸뼈 그림(스켈레톤)", "색띠(유급자)", "검은띠(유단자)", "선생님용 · 분석 기록(기기 안) 보기"]) {
  check(html.includes(label), `쉬운말: ${label}`);
}
check(html.includes("#teacherFold button { width: 100%; min-height: 52px"), "선생님용 큰 버튼");
// 정확도 지표: 숫자만, 자동학습 금지 문구, 기록 지우기 포함
check(html.includes("poomsae-accuracy-metric-v1"), "정확도 지표 기록");
check(html.includes("hold_rate"), "판정 보류 비율 지표");
check(html.includes("ACCURACY_METRIC_LOG_KEY") && html.includes("AUTO_PUBLISH_LOG_KEY, ACCURACY_METRIC_LOG_KEY"), "기록 지우기에 지표 포함");
check(html.includes("자동으로 바꾸지 않아요"), "자동학습으로 점수 변경 금지 안내");
const metricBlock = html.slice(html.indexOf("function recordAccuracyMetric"), html.indexOf("function accuracyMetricSummary"));
check(!/file|name:/.test(metricBlock.replace("poomsae:", "")), "지표에 파일명/이름 없음");
if (failed) { console.error(`${failed} checks failed`); process.exit(1); }
console.log("easy-trust-data tests passed");
