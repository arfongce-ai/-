// 배포 후 검증: 유효한 session_metrics 문서 1건이 생성되는지 REST로 확인한다.
// 사용법: FIREBASE_API_KEY=... node scripts/verify-session-metric-rules.mjs
// 200이면 규칙 정상, 403이면 콘솔 규칙이 레포 파일과 다른 것(전체 파일 재배포 필요).
const key = process.env.FIREBASE_API_KEY;
if (!key) { console.error("FIREBASE_API_KEY 필요"); process.exit(2); }
const v = (x) => typeof x === "boolean" ? { booleanValue: x }
  : Number.isInteger(x) ? { integerValue: String(x) }
  : typeof x === "number" ? { doubleValue: x }
  : typeof x === "string" ? { stringValue: x }
  : Array.isArray(x) ? { arrayValue: { values: x.map(v) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, val]) => [k, v(val)])) } };
const doc = { schema: "poomsae-session-metric-v1", poomsae: "taegeuk1",
  reference_coverage: "both", training_mode: "exam", expected_athletes: 1,
  duration_bucket_s: 60, segment_count: 10, hold_count: 1, hold_rate: 0.1,
  detection_rate: 0.9, analysis_confidence: 0.8, score_100: 85,
  capture: { orientation: "portrait", aspect_ratio: "9:16", resolution_bucket: "720p", camera_count: 1, fps_bucket: "20_44" },
  movements: [{ segment: 1, detected: true, hold: false }] };
const res = await fetch(`https://firestore.googleapis.com/v1/projects/momgagym-poomsae-coach/databases/(default)/documents/session_metrics?key=${key}`,
  { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(doc).map(([k, val]) => [k, v(val)])) }) });
console.log("status", res.status, res.status === 200 ? "OK" : "FAIL - 규칙 전체 파일 재배포 필요");
process.exit(res.status === 200 ? 0 : 1);
