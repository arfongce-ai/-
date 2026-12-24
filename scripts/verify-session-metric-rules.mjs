// 배포 후 검증: 앱이 실제로 보내는 session_metrics 문서가 생성되는지 REST로 확인한다.
// 2026-12-24 실측: reference_coverage가 textbook_only/video_only인 문서가
// 배포 규칙에서 403 거부됐다(both/none만 통과). 태극1장은 textbook_only라
// 실제 앱 기록이 전부 막혔다. 그래서 네 가지 값을 모두 검증한다.
// 사용법: FIREBASE_API_KEY=<키> node scripts/verify-session-metric-rules.mjs
// 전부 200이면 규칙 정상, 하나라도 403이면 콘솔 규칙이 레포 파일
// (firebase/firestore.rules)과 다른 것 — 전체 파일 재배포 필요.
const key = process.env.FIREBASE_API_KEY;
if (!key) { console.error("FIREBASE_API_KEY 필요"); process.exit(2); }
const v = (x) => x === null ? { nullValue: null }
  : typeof x === "boolean" ? { booleanValue: x }
  : Number.isInteger(x) ? { integerValue: String(x) }
  : typeof x === "number" ? { doubleValue: x }
  : typeof x === "string" ? { stringValue: x }
  : Array.isArray(x) ? { arrayValue: { values: x.map(v) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, val]) => [k, v(val)])) } };
// 앱 buildSessionMetric과 같은 형태(19구간, null 포함, capture 5키)
const movement = { segment: 1, boundary_start_ratio: 0, boundary_end_ratio: 0.05,
  start_rel_s: 0, end_rel_s: 2.5, detected: true, hold: false, detection_rate: 1,
  movement_confidence: 0.97, straight_arm_deg: null, front_knee_deg: 135,
  elbow_rom_deg: null, knee_rom_deg: null, shoulder_rom_deg: null, hip_rom_deg: null };
const base = { schema: "poomsae-session-metric-v1", poomsae: "taegeuk_1",
  training_mode: "competition", expected_athletes: 1,
  duration_bucket_s: 60, segment_count: 19, hold_count: 0, hold_rate: 0,
  detection_rate: 1, analysis_confidence: 0.97, score_100: 74,
  capture: { orientation: "landscape", aspect_ratio: "16:9", resolution_bucket: "fhd", camera_count: 1, fps_bucket: "unknown" },
  movements: Array.from({ length: 19 }, (_, i) => ({ ...movement, segment: i + 1 })) };
let failed = 0;
for (const reference_coverage of ["both", "textbook_only", "video_only", "none"]) {
  const doc = { ...base, reference_coverage };
  const res = await fetch(`https://firestore.googleapis.com/v1/projects/momgagym-poomsae-coach/databases/(default)/documents/session_metrics?key=${key}`,
    { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: Object.fromEntries(Object.entries(doc).map(([k, val]) => [k, v(val)])) }) });
  console.log(reference_coverage, res.status, res.status === 200 ? "OK" : "FAIL");
  if (res.status !== 200) failed++;
}
if (failed) console.log("FAIL - firebase/firestore.rules 전체 파일 재배포 필요");
process.exit(failed ? 1 : 0);
