#!/usr/bin/env node
/**
 * aggregate-session-metrics.js
 * ──────────────────────────────────────────────────────────────────────────
 * 동의한 사용자의 익명 세션 숫자(session_metrics, schema
 * poomsae-session-metric-v1)를 품새×동작별로 집계한다.
 *
 * 원칙 (docs/session-metrics-pipeline.md):
 * - 사용자 데이터만으로는 정확도(MAE)를 잴 수 없다. 정확도는 지도자 검수
 *   골든셋으로만 판단한다. 이 스크립트는 분포·편차·판정 보류율만 보여준다.
 * - 기준값은 자동으로 바꾸지 않는다. 후보(candidate) 리포트만 만들고,
 *   사람 승인 + 골든셋 합격 기준을 통과한 뒤에만 별도 절차로 반영한다.
 * - 표본이 적은 셀(k < 10)은 통계를 공개하지 않는다(suppressed).
 * - 이상치는 표시만 하고 삭제하지 않는다.
 *
 * 입력: Firestore session_metrics export JSON (배열 / {records:[...]} /
 *       {docId: record} 객체 모두 허용)
 * 사용:
 *   node scripts/aggregate-session-metrics.js <입력.json> [...]
 *     [--golden <골든셋.json>] [--baseline <기준.json>] [--out <폴더>]
 *     [--min-k 10]
 *   골든셋 형식: [{poomsae, segment, reviewed_start_ratio,
 *                  predicted_start_ratio}]  (지도자 검수 경계 vs 앱 예측)
 *   기준 형식:   {"taegeuk_1#3": 0.42, ...}  (품새#동작 → 현재 기준 경계 비율)
 *
 * 출력: 콘솔 요약 표 + (--out 지정 시) aggregate.json, candidate-report.md
 */
"use strict";
const fs = require("fs");
const path = require("path");

// ── 합격 기준 (후보가 사람 승인 단계로 넘어가려면 전부 통과해야 한다) ──
const ACCEPTANCE = {
  minGatedSamples: 200, // 품질 게이트 통과 표본 수 하한
  maxWorstSegmentMaeWorsening: 0.005, // 동작별 MAE 악화 상한(경계 비율)
  maxHoldRateIncrease: 0.02, // 판정 보류율 증가 상한(2%p)
  minCandidateDeltaRatio: 0.01, // 이보다 작은 편차는 후보로 만들지 않음
};
const DEFAULT_MIN_K = 10; // k-익명성: 이보다 적은 셀은 통계 비공개
// 품질 게이트: 앱 data_quality의 medium 하한과 같은 기준
const QUALITY_GATE = { minDetectionRate: 0.65, minAnalysisConfidence: 0.6 };

function isFiniteNumber(v) { return typeof v === "number" && Number.isFinite(v); }
function sortedNumbers(values) {
  return values.filter(isFiniteNumber).slice().sort((a, b) => a - b);
}
function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}
function median(values) { return quantile(sortedNumbers(values), 0.5); }
function mad(values, med) {
  const m = med == null ? median(values) : med;
  if (m == null) return null;
  return median(values.filter(isFiniteNumber).map((v) => Math.abs(v - m)));
}
function round(v, digits) {
  if (!isFiniteNumber(v)) return null;
  const f = 10 ** (digits == null ? 4 : digits);
  return Math.round(v * f) / f;
}
function summarize(values) {
  const s = sortedNumbers(values);
  if (!s.length) return null;
  const med = quantile(s, 0.5);
  const m = mad(s, med);
  // 이상치: MAD 기반 modified z-score > 3.5 (표시만, 삭제 아님)
  let outliers = 0;
  if (m != null && m > 0) {
    outliers = s.filter((v) => Math.abs((0.6745 * (v - med)) / m) > 3.5).length;
  }
  return {
    n: s.length,
    median: round(med),
    mad: round(m),
    p10: round(quantile(s, 0.1)),
    p90: round(quantile(s, 0.9)),
    outlier_count: outliers,
  };
}

function loadRecords(files) {
  const all = [];
  for (const f of files) {
    const raw = JSON.parse(fs.readFileSync(f, "utf8"));
    let arr;
    if (Array.isArray(raw)) arr = raw;
    else if (Array.isArray(raw.records)) arr = raw.records;
    else if (raw && typeof raw === "object") arr = Object.values(raw);
    else arr = [];
    for (const r of arr) {
      if (r && r.schema === "poomsae-session-metric-v1" && Array.isArray(r.movements)) all.push(r);
    }
  }
  return all;
}

function passesQualityGate(session) {
  return isFiniteNumber(session.detection_rate)
    && session.detection_rate >= QUALITY_GATE.minDetectionRate
    && isFiniteNumber(session.analysis_confidence)
    && session.analysis_confidence >= QUALITY_GATE.minAnalysisConfidence;
}

/**
 * 품새×동작별 집계. baseline: {"poomsae#segment": ratio} (선택)
 * 반환 셀은 k<minK이면 suppressed:true이고 통계를 담지 않는다.
 */
function aggregateSessions(sessions, options) {
  const opts = options || {};
  const minK = opts.minK || DEFAULT_MIN_K;
  const baseline = opts.baseline || {};
  const cells = new Map();
  let gatedSessions = 0;
  for (const session of sessions || []) {
    const gated = passesQualityGate(session);
    if (gated) gatedSessions += 1;
    for (const mv of session.movements || []) {
      if (!isFiniteNumber(mv.segment)) continue;
      const key = `${session.poomsae || ""}#${mv.segment}`;
      if (!cells.has(key)) {
        cells.set(key, {
          poomsae: session.poomsae || "",
          segment: mv.segment,
          rows: [],
          gatedRows: [],
          holdCount: 0,
          gatedHoldCount: 0,
        });
      }
      const cell = cells.get(key);
      cell.rows.push(mv);
      if (mv.hold) cell.holdCount += 1;
      if (gated) {
        cell.gatedRows.push(mv);
        if (mv.hold) cell.gatedHoldCount += 1;
      }
    }
  }
  const out = [];
  for (const cell of [...cells.values()].sort((a, b) =>
    a.poomsae.localeCompare(b.poomsae) || a.segment - b.segment)) {
    const n = cell.rows.length;
    const base = {
      poomsae: cell.poomsae,
      segment: cell.segment,
      sample_count: n,
      gated_sample_count: cell.gatedRows.length,
    };
    if (n < minK) {
      out.push({ ...base, suppressed: true, reason: `k<${minK} 소규모 셀 비공개` });
      continue;
    }
    const pick = (rows, field) => rows.map((r) => r[field]);
    const boundary = summarize(pick(cell.gatedRows, "boundary_start_ratio"));
    const baselineRatio = baseline[`${cell.poomsae}#${cell.segment}`];
    out.push({
      ...base,
      suppressed: false,
      hold_rate: round(n ? cell.holdCount / n : 0),
      gated_hold_rate: round(cell.gatedRows.length ? cell.gatedHoldCount / cell.gatedRows.length : 0),
      boundary_start_ratio: boundary,
      boundary_end_ratio: summarize(pick(cell.gatedRows, "boundary_end_ratio")),
      start_rel_s: summarize(pick(cell.gatedRows, "start_rel_s")),
      detection_rate: summarize(pick(cell.rows, "detection_rate")),
      movement_confidence: summarize(pick(cell.rows, "movement_confidence")),
      angles_deg: {
        straight_arm: summarize(pick(cell.gatedRows, "straight_arm_deg")),
        front_knee: summarize(pick(cell.gatedRows, "front_knee_deg")),
        elbow_rom: summarize(pick(cell.gatedRows, "elbow_rom_deg")),
        knee_rom: summarize(pick(cell.gatedRows, "knee_rom_deg")),
        shoulder_rom: summarize(pick(cell.gatedRows, "shoulder_rom_deg")),
        hip_rom: summarize(pick(cell.gatedRows, "hip_rom_deg")),
      },
      baseline_ratio: isFiniteNumber(baselineRatio) ? baselineRatio : null,
      deviation_from_baseline: boundary && isFiniteNumber(baselineRatio)
        ? round(boundary.median - baselineRatio)
        : null,
    });
  }
  return {
    schema: "poomsae-session-aggregate-v1",
    generated_at: new Date().toISOString(),
    session_count: (sessions || []).length,
    gated_session_count: gatedSessions,
    quality_gate: QUALITY_GATE,
    min_k: minK,
    cells: out,
    note: "사용자 데이터 분포일 뿐 정확도(MAE)가 아니다. 정확도는 지도자 검수 골든셋으로만 판단한다.",
  };
}

/**
 * 골든셋 MAE. entries: [{poomsae, segment, reviewed_start_ratio,
 * predicted_start_ratio}] — shiftByKey({"poomsae#segment": delta})를 주면
 * 후보 적용 후 MAE도 함께 계산한다.
 */
function goldenMae(entries, shiftByKey) {
  const shifts = shiftByKey || {};
  const groups = new Map();
  let totalAbs = 0;
  let totalAbsShifted = 0;
  let count = 0;
  for (const e of entries || []) {
    if (!isFiniteNumber(e.reviewed_start_ratio) || !isFiniteNumber(e.predicted_start_ratio)) continue;
    const key = `${e.poomsae || ""}#${e.segment}`;
    const shift = isFiniteNumber(shifts[key]) ? shifts[key] : 0;
    const abs = Math.abs(e.predicted_start_ratio - e.reviewed_start_ratio);
    const absShifted = Math.abs(e.predicted_start_ratio + shift - e.reviewed_start_ratio);
    if (!groups.has(key)) groups.set(key, { poomsae: e.poomsae || "", segment: e.segment, n: 0, abs: 0, absShifted: 0 });
    const g = groups.get(key);
    g.n += 1; g.abs += abs; g.absShifted += absShifted;
    totalAbs += abs; totalAbsShifted += absShifted; count += 1;
  }
  const cells = [...groups.values()].map((g) => ({
    poomsae: g.poomsae,
    segment: g.segment,
    n: g.n,
    mae: round(g.abs / g.n),
    mae_after_candidate: round(g.absShifted / g.n),
    mae_delta: round(g.absShifted / g.n - g.abs / g.n),
  })).sort((a, b) => a.poomsae.localeCompare(b.poomsae) || a.segment - b.segment);
  return {
    count,
    mae: count ? round(totalAbs / count) : null,
    mae_after_candidate: count ? round(totalAbsShifted / count) : null,
    worst_segment_mae_delta: cells.length ? Math.max(...cells.map((c) => c.mae_delta)) : null,
    cells,
  };
}

/**
 * 후보 합격 판정. 전부 통과해야 사람 승인 단계로 넘어간다.
 * input: {gatedSampleCount, goldenMaeBefore, goldenMaeAfter,
 *         worstSegmentMaeDelta, holdRateBefore, holdRateAfter}
 */
function evaluateCandidate(input) {
  const reasons = [];
  if (!(input.gatedSampleCount >= ACCEPTANCE.minGatedSamples)) {
    reasons.push(`품질 게이트 표본 ${input.gatedSampleCount || 0} < ${ACCEPTANCE.minGatedSamples}`);
  }
  if (!isFiniteNumber(input.goldenMaeBefore) || !isFiniteNumber(input.goldenMaeAfter)) {
    reasons.push("골든셋 MAE 없음 — 지도자 검수 없이는 반영 불가");
  } else if (!(input.goldenMaeAfter < input.goldenMaeBefore)) {
    reasons.push(`골든셋 MAE 개선 없음 (${input.goldenMaeBefore} → ${input.goldenMaeAfter})`);
  }
  if (isFiniteNumber(input.worstSegmentMaeDelta)
    && input.worstSegmentMaeDelta > ACCEPTANCE.maxWorstSegmentMaeWorsening) {
    reasons.push(`동작별 MAE 악화 ${input.worstSegmentMaeDelta} > 상한 ${ACCEPTANCE.maxWorstSegmentMaeWorsening}`);
  }
  if (isFiniteNumber(input.holdRateBefore) && isFiniteNumber(input.holdRateAfter)
    && input.holdRateAfter - input.holdRateBefore > ACCEPTANCE.maxHoldRateIncrease) {
    reasons.push(`판정 보류율 증가 ${round(input.holdRateAfter - input.holdRateBefore)} > 상한 ${ACCEPTANCE.maxHoldRateIncrease}`);
  }
  return { pass: reasons.length === 0, reasons, acceptance: ACCEPTANCE };
}

/**
 * 집계 결과에서 기준 후보만 만든다. 자동 반영은 하지 않는다(auto_apply:false).
 * 후보 delta는 골든셋 MAE 평가용 shift로도 쓰인다.
 */
function buildCandidates(aggregate, goldenEntries) {
  const candidates = [];
  for (const cell of aggregate.cells) {
    if (cell.suppressed || !cell.boundary_start_ratio) continue;
    if (!isFiniteNumber(cell.deviation_from_baseline)) continue;
    if (Math.abs(cell.deviation_from_baseline) < ACCEPTANCE.minCandidateDeltaRatio) continue;
    candidates.push({
      poomsae: cell.poomsae,
      segment: cell.segment,
      gated_sample_count: cell.gated_sample_count,
      current_baseline_ratio: cell.baseline_ratio,
      candidate_ratio: cell.boundary_start_ratio.median,
      delta_ratio: cell.deviation_from_baseline,
      gated_hold_rate: cell.gated_hold_rate,
      status: "candidate_requires_human_approval",
      auto_apply: false,
    });
  }
  const shiftByKey = {};
  for (const c of candidates) shiftByKey[`${c.poomsae}#${c.segment}`] = c.delta_ratio;
  const golden = goldenEntries && goldenEntries.length ? goldenMae(goldenEntries, shiftByKey) : null;
  for (const c of candidates) {
    c.evaluation = evaluateCandidate({
      gatedSampleCount: c.gated_sample_count,
      goldenMaeBefore: golden ? golden.mae : null,
      goldenMaeAfter: golden ? golden.mae_after_candidate : null,
      worstSegmentMaeDelta: golden ? golden.worst_segment_mae_delta : null,
      // 보류율은 후보 적용 전후를 같은 집계에서 잴 수 없어 현재값만 기록한다.
      // 반영 후 재집계에서 증가 상한을 다시 확인해야 한다(문서 절차).
      holdRateBefore: c.gated_hold_rate,
      holdRateAfter: c.gated_hold_rate,
    });
  }
  return { candidates, golden };
}

function candidateReportMarkdown(aggregate, built) {
  const lines = [
    "# 기준 후보 리포트 (자동 반영 아님)",
    "",
    `- 생성: ${aggregate.generated_at}`,
    `- 세션 ${aggregate.session_count}건 (품질 게이트 통과 ${aggregate.gated_session_count}건), k<${aggregate.min_k} 셀 비공개`,
    `- 합격 기준: 게이트 표본 ≥${ACCEPTANCE.minGatedSamples}, 골든셋 MAE 개선, 동작별 악화 ≤${ACCEPTANCE.maxWorstSegmentMaeWorsening}, 보류율 증가 ≤${ACCEPTANCE.maxHoldRateIncrease}`,
    "",
  ];
  if (built.golden) {
    lines.push(`골든셋 ${built.golden.count}건 MAE ${built.golden.mae} → 후보 적용 시 ${built.golden.mae_after_candidate} (최악 동작 변화 ${built.golden.worst_segment_mae_delta})`, "");
  } else {
    lines.push("골든셋 없음 — 정확도를 판단할 수 없어 어떤 후보도 반영할 수 없습니다.", "");
  }
  if (!built.candidates.length) lines.push("후보 없음 (기준 대비 편차가 작거나 표본/기준이 부족합니다).");
  for (const c of built.candidates) {
    lines.push(
      `## ${c.poomsae} ${c.segment}번 동작`,
      `- 기준 ${c.current_baseline_ratio} → 후보 ${c.candidate_ratio} (Δ ${c.delta_ratio}), 게이트 표본 ${c.gated_sample_count}, 보류율 ${c.gated_hold_rate}`,
      `- 판정: ${c.evaluation.pass ? "합격 — 사람 승인 대기" : "불합격: " + c.evaluation.reasons.join("; ")}`,
      "- 자동 반영 금지. 승인 시 버전·롤백 절차는 docs/session-metrics-pipeline.md 참조.",
      "",
    );
  }
  return lines.join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  const files = [];
  let goldenFile = null;
  let baselineFile = null;
  let outDir = null;
  let minK = DEFAULT_MIN_K;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--golden") goldenFile = args[++i];
    else if (args[i] === "--baseline") baselineFile = args[++i];
    else if (args[i] === "--out") outDir = args[++i];
    else if (args[i] === "--min-k") minK = Math.max(1, Number(args[++i]) || DEFAULT_MIN_K);
    else files.push(args[i]);
  }
  if (!files.length) {
    console.error("사용: node scripts/aggregate-session-metrics.js <입력.json> [...] [--golden g.json] [--baseline b.json] [--out 폴더] [--min-k 10]");
    process.exit(2);
  }
  const sessions = loadRecords(files);
  const baseline = baselineFile ? JSON.parse(fs.readFileSync(baselineFile, "utf8")) : {};
  const goldenEntries = goldenFile ? JSON.parse(fs.readFileSync(goldenFile, "utf8")) : null;
  const aggregate = aggregateSessions(sessions, { minK, baseline });
  const built = buildCandidates(aggregate, Array.isArray(goldenEntries) ? goldenEntries : null);
  console.log(`세션 ${aggregate.session_count}건 · 품질 게이트 통과 ${aggregate.gated_session_count}건 · k<${minK} 비공개`);
  for (const cell of aggregate.cells) {
    if (cell.suppressed) {
      console.log(`${cell.poomsae} ${cell.segment}번: 표본 ${cell.sample_count} (비공개)`);
    } else {
      const b = cell.boundary_start_ratio;
      console.log(`${cell.poomsae} ${cell.segment}번: 표본 ${cell.sample_count}(게이트 ${cell.gated_sample_count}) 경계비율 중앙값 ${b ? b.median : "-"} MAD ${b ? b.mad : "-"} P10~P90 ${b ? `${b.p10}~${b.p90}` : "-"} 보류율 ${cell.hold_rate} 기준편차 ${cell.deviation_from_baseline == null ? "-" : cell.deviation_from_baseline} 이상치 ${b ? b.outlier_count : 0}건(표시만)`);
    }
  }
  console.log(`후보 ${built.candidates.length}건 (자동 반영 없음, 사람 승인 필요)`);
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, "aggregate.json"), JSON.stringify({ aggregate, candidates: built.candidates, golden: built.golden }, null, 2));
    fs.writeFileSync(path.join(outDir, "candidate-report.md"), candidateReportMarkdown(aggregate, built));
    console.log(`출력: ${outDir}/aggregate.json, ${outDir}/candidate-report.md`);
  }
}

if (require.main === module) main(process.argv);

module.exports = {
  ACCEPTANCE,
  DEFAULT_MIN_K,
  QUALITY_GATE,
  aggregateSessions,
  buildCandidates,
  candidateReportMarkdown,
  evaluateCandidate,
  goldenMae,
  loadRecords,
  mad,
  median,
  passesQualityGate,
  quantile,
  summarize,
};
