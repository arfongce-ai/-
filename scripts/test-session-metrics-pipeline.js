#!/usr/bin/env node
/**
 * 자동 수집→집계→후보 파이프라인 테스트.
 * 집계 로직은 실제 함수로 검증하고, 앱/규칙은 텍스트 검사로 검증한다
 * (기존 테스트 방식과 동일). 영상·파일명·이름·좌표 시계열이 전송 페이로드와
 * 규칙 화이트리스트에 들어가지 않는지도 함께 본다.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const agg = require("./aggregate-session-metrics.js");

let failed = 0;
function check(condition, label) {
  if (!condition) { failed += 1; console.error("FAIL", label); }
  else console.log("ok", label);
}
function near(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-9); }

// ── 통계 기본 ──
check(near(agg.median([1, 2, 3, 4]), 2.5), "중앙값");
check(near(agg.quantile([0, 10], 0.1), 1), "P10 보간");
check(near(agg.mad([1, 1, 2, 2, 4]), 1), "MAD");
const s = agg.summarize([0.40, 0.41, 0.42, 0.43, 0.44, 0.45, 0.46, 0.47, 0.48, 0.90]);
check(s.n === 10 && s.outlier_count >= 1, "이상치는 표시만 하고 삭제하지 않음");

// ── 합성 세션 ──
function session(ratio, overrides) {
  return {
    schema: "poomsae-session-metric-v1",
    poomsae: "taegeuk_1",
    detection_rate: 0.9,
    analysis_confidence: 0.85,
    movements: [{
      segment: 3,
      boundary_start_ratio: ratio,
      boundary_end_ratio: ratio + 0.05,
      start_rel_s: Math.round(ratio * 600) / 10,
      detection_rate: 0.9,
      movement_confidence: 0.8,
      hold: false,
      straight_arm_deg: 170,
      front_knee_deg: 140,
      elbow_rom_deg: 60,
      knee_rom_deg: 50,
      shoulder_rom_deg: 80,
      hip_rom_deg: 40,
    }],
    ...(overrides || {}),
  };
}

// k<10 비공개
const few = agg.aggregateSessions([session(0.4), session(0.41)], {});
check(few.cells.length === 1 && few.cells[0].suppressed === true
  && !("boundary_start_ratio" in few.cells[0]), "k<10 셀 통계 비공개");

// 품질 게이트: 낮은 감지율 세션은 게이트 표본에서 제외
const many = [];
for (let i = 0; i < 12; i += 1) many.push(session(0.40 + i * 0.001));
many.push(session(0.99, { detection_rate: 0.3, analysis_confidence: 0.2 }));
const result = agg.aggregateSessions(many, { baseline: { "taegeuk_1#3": 0.38 } });
const cell = result.cells[0];
check(cell.suppressed === false && cell.sample_count === 13 && cell.gated_sample_count === 12,
  "품질 게이트 표본 분리");
check(cell.boundary_start_ratio.median < 0.42, "게이트 제외 이상값이 중앙값을 끌지 않음");
check(cell.deviation_from_baseline > 0.02, "기준 대비 편차 계산");
check(cell.hold_rate === 0 && cell.angles_deg.straight_arm.median === 170, "보류율·관절각 요약");

// 판정 보류율
const holds = [];
for (let i = 0; i < 10; i += 1) {
  const one = session(0.4);
  if (i < 3) one.movements[0].hold = true;
  holds.push(one);
}
check(near(agg.aggregateSessions(holds, {}).cells[0].hold_rate, 0.3), "판정 보류율");

// ── 골든셋 MAE ──
const golden = [
  { poomsae: "taegeuk_1", segment: 3, reviewed_start_ratio: 0.40, predicted_start_ratio: 0.42 },
  { poomsae: "taegeuk_1", segment: 3, reviewed_start_ratio: 0.44, predicted_start_ratio: 0.47 },
];
const mae = agg.goldenMae(golden, { "taegeuk_1#3": -0.02 });
check(near(mae.mae, 0.025, 1e-9), "골든셋 MAE");
check(mae.mae_after_candidate < mae.mae, "후보 shift 적용 MAE");

// ── 후보 합격 기준 ──
check(agg.evaluateCandidate({
  gatedSampleCount: 250, goldenMaeBefore: 0.03, goldenMaeAfter: 0.02,
  worstSegmentMaeDelta: 0.001, holdRateBefore: 0.1, holdRateAfter: 0.11,
}).pass === true, "합격 기준 통과");
check(agg.evaluateCandidate({
  gatedSampleCount: 50, goldenMaeBefore: 0.03, goldenMaeAfter: 0.02,
  worstSegmentMaeDelta: 0, holdRateBefore: 0.1, holdRateAfter: 0.1,
}).pass === false, "표본 200 미만 불합격");
check(agg.evaluateCandidate({
  gatedSampleCount: 250, goldenMaeBefore: null, goldenMaeAfter: null,
  worstSegmentMaeDelta: null, holdRateBefore: 0.1, holdRateAfter: 0.1,
}).pass === false, "골든셋 없으면 불합격");
check(agg.evaluateCandidate({
  gatedSampleCount: 250, goldenMaeBefore: 0.02, goldenMaeAfter: 0.021,
  worstSegmentMaeDelta: 0.01, holdRateBefore: 0.1, holdRateAfter: 0.15,
}).pass === false, "MAE 악화·보류율 증가 불합격");

// 후보는 자동 반영 금지 상태로만 생성
const built = agg.buildCandidates(result, golden);
check(built.candidates.length === 1
  && built.candidates[0].auto_apply === false
  && built.candidates[0].status === "candidate_requires_human_approval",
  "후보는 사람 승인 대기 상태로만 생성");
check(built.candidates[0].evaluation.pass === false, "표본 부족 후보는 불합격 표시");
check(agg.candidateReportMarkdown(result, built).includes("자동 반영 아님"), "후보 리포트 생성");

// ── 앱 전송 페이로드 (텍스트 검사) ──
const html = fs.readFileSync(path.join(__dirname, "..", "www", "index.html"), "utf8");
check(html.includes('"poomsae-session-metric-v1"'), "세션 지표 스키마 버전 명시");
check(html.includes("function buildSessionMetric(report)"), "세션 지표 빌더");
check(html.includes("function sendSessionMetricToCloud(report)"), "세션 지표 전송 함수");
check(html.includes('createAppCloudQueue(CLOUD_SESSION_METRIC_QUEUE_KEY, "session_metrics"'),
  "session_metrics 전용 큐");
const builder = html.slice(html.indexOf("function buildSessionMetric"),
  html.indexOf("function queueSessionMetricForCloud"));
check(builder.length > 0 && !/\bfile\b|source_file|landmarks|frame_samples/.test(builder),
  "페이로드에 파일명·좌표 시계열 없음");
check(builder.includes("boundary_start_ratio") && builder.includes("start_rel_s"),
  "경계 비율·상대시간(0.1초) 포함");
check(builder.includes("quantizeAngleDeg") && builder.includes("resolution_bucket"),
  "관절각 양자화·촬영 조건 구간값 포함");
const queueFn = html.slice(html.indexOf("function queueSessionMetricForCloud"),
  html.indexOf("async function flushPendingSessionMetrics"));
check(queueFn.includes("if (!cloudSharingEnabled()) return null;"),
  "동의(cloudSharingEnabled)일 때만 전송");
check(html.includes("sessionMetricCloudQueue.clear();"), "동의 끄면 세션 큐 비움");
check(html.includes("sendSessionMetricToCloud(latestReport);"), "분석 완료 시 세션 1건 전송 연결");
check(html.includes('id="sessionMetricStatus"'), "선생님 화면에 수집 상태 표시");

// ── Firestore 규칙 화이트리스트 ──
const rules = fs.readFileSync(path.join(__dirname, "..", "firebase", "firestore.rules"), "utf8");
check(rules.includes("match /session_metrics/{docId}"), "session_metrics 규칙");
check(rules.includes("function isValidSessionMetric(d)"), "세션 지표 검증 함수");
const ruleFn = rules.slice(rules.indexOf("function isValidSessionMetric"),
  rules.indexOf("function isValidBanner"));
check(ruleFn.includes("hasOnly(") && ruleFn.includes("'movements'"), "규칙 화이트리스트");
check(!/'file'|'name'|'landmarks'/.test(ruleFn), "규칙에 파일명·이름·좌표 필드 없음");
check(rules.includes("allow delete: if isAdmin();"), "관리자 삭제(보관 기간 집행) 허용");

if (failed) { console.error(`${failed} checks failed`); process.exit(1); }
console.log("session-metrics pipeline tests passed");
