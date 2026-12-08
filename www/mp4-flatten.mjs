// 브라우저 MediaRecorder의 조각(fragmented) MP4는 머리글에 길이가 없어, 갤러리 앱에서 1~2초짜리로 보이거나
// 탐색이 안 된다. 같은 압축 데이터를 길이·색인(moov)이 있는 일반 MP4로 다시 담는다. 해석 못 하면 null.
const tag = (u8, at) => String.fromCharCode(u8[at], u8[at + 1], u8[at + 2], u8[at + 3]);
function boxes(u8, start = 0, end = u8.length) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const out = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    let head = 8;
    if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; }
    if (size === 0) size = end - at;
    if (size < head || at + size > end) break;
    out.push({ type: tag(u8, at + 4), at, body: at + head, end: at + size });
    at += size;
  }
  return out;
}
const child = (u8, box, type) => boxes(u8, box.body, box.end).find((item) => item.type === type);
const raw = (u8, box) => u8.subarray(box.at, box.end);
function concat(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
function words(values) {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value >>> 0));
  return out;
}
function box(type, ...parts) {
  const body = concat(parts);
  return concat([words([body.length + 8]), Uint8Array.from(type, (c) => c.charCodeAt(0)), body]);
}
// mvhd·tkhd·mdhd의 길이 칸만 바꾼 사본(버전 0/1 모두).
function withDuration(u8, header, duration) {
  const copy = raw(u8, header).slice();
  const view = new DataView(copy.buffer);
  const v1 = copy[8] === 1;
  const offset = header.type === "tkhd" ? (v1 ? 36 : 28) : (v1 ? 32 : 24);
  if (v1) view.setBigUint64(offset, BigInt(duration)); else view.setUint32(offset, duration);
  return copy;
}
const timescaleOf = (u8, header) => new DataView(u8.buffer, u8.byteOffset).getUint32(header.body + (u8[header.body] === 1 ? 20 : 12));
function runs(values) {
  const out = [];
  for (const value of values) {
    if (out.length && out[out.length - 1][1] === value) out[out.length - 1][0] += 1;
    else out.push([1, value]);
  }
  return out;
}

export function flattenFragmentedMp4(u8) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const top = boxes(u8);
  const ftyp = top.find((item) => item.type === "ftyp");
  const moov = top.find((item) => item.type === "moov");
  if (!ftyp || !moov || !top.some((item) => item.type === "moof")) return null;
  const tracks = new Map();
  for (const trak of boxes(u8, moov.body, moov.end).filter((item) => item.type === "trak")) {
    const tkhd = child(u8, trak, "tkhd");
    const id = view.getUint32(tkhd.body + (u8[tkhd.body] === 1 ? 20 : 12));
    tracks.set(id, { trak, tkhd, samples: [], chunks: [], time: 0, defaults: [0, 0, 0] });
  }
  const mvex = child(u8, moov, "mvex");
  for (const trex of mvex ? boxes(u8, mvex.body, mvex.end).filter((item) => item.type === "trex") : []) {
    const track = tracks.get(view.getUint32(trex.body + 4));
    if (track) track.defaults = [view.getUint32(trex.body + 12), view.getUint32(trex.body + 16), view.getUint32(trex.body + 20)];
  }
  for (const moof of top.filter((item) => item.type === "moof")) {
    let previousEnd = moof.at;
    for (const traf of boxes(u8, moof.body, moof.end).filter((item) => item.type === "traf")) {
      const tfhd = child(u8, traf, "tfhd");
      const flags = view.getUint32(tfhd.body) & 0xffffff;
      const track = tracks.get(view.getUint32(tfhd.body + 4));
      if (!track) return null;
      let at = tfhd.body + 8;
      let base = flags & 0x20000 ? moof.at : previousEnd;
      if (flags & 0x1) { base = Number(view.getBigUint64(at)); at += 8; }
      if (flags & 0x2) at += 4;
      const defaults = track.defaults.slice();
      [0x8, 0x10, 0x20].forEach((bit, index) => { if (flags & bit) { defaults[index] = view.getUint32(at); at += 4; } });
      const tfdt = child(u8, traf, "tfdt");
      if (tfdt && track.samples.length) {
        const start = u8[tfdt.body] === 1 ? Number(view.getBigUint64(tfdt.body + 4)) : view.getUint32(tfdt.body + 4);
        // 조각 사이에 빈 시간이 있으면 앞 프레임을 그만큼 늘려 재생 시간을 유지한다.
        const gap = start - track.time;
        if (gap > 0) { track.samples[track.samples.length - 1].duration += gap; track.time = start; }
      } else if (tfdt) {
        track.time = u8[tfdt.body] === 1 ? Number(view.getBigUint64(tfdt.body + 4)) : view.getUint32(tfdt.body + 4);
      }
      let offset = base;
      for (const trun of boxes(u8, traf.body, traf.end).filter((item) => item.type === "trun")) {
        const trunFlags = view.getUint32(trun.body) & 0xffffff;
        const count = view.getUint32(trun.body + 4);
        let cursor = trun.body + 8;
        const next = () => { const value = view.getUint32(cursor); cursor += 4; return value; };
        if (trunFlags & 0x1) offset = base + (next() | 0);
        const firstFlags = trunFlags & 0x4 ? next() : null;
        const chunk = [];
        for (let index = 0; index < count; index += 1) {
          const duration = trunFlags & 0x100 ? next() : defaults[0];
          const size = trunFlags & 0x200 ? next() : defaults[1];
          const sampleFlags = trunFlags & 0x400 ? next() : (index === 0 && firstFlags != null ? firstFlags : defaults[2]);
          const shift = trunFlags & 0x800 ? next() | 0 : 0;
          if (offset + size > u8.length) return null;
          const sample = { duration, size, shift, sync: !(sampleFlags & 0x10000) };
          track.samples.push(sample);
          chunk.push(u8.subarray(offset, offset + size));
          offset += size;
          track.time += duration;
        }
        if (chunk.length) track.chunks.push({ count: chunk.length, data: concat(chunk) });
      }
      previousEnd = offset;
    }
  }
  const mvhd = child(u8, moov, "mvhd");
  const movieScale = timescaleOf(u8, mvhd);
  const used = [...tracks.values()].filter((track) => track.samples.length);
  if (!used.length) return null;
  const head = raw(u8, ftyp);
  const mdat = box("mdat", ...used.flatMap((track) => track.chunks.map((chunk) => chunk.data)));
  let position = head.length + 8;
  for (const track of used) for (const chunk of track.chunks) { chunk.offset = position; position += chunk.data.length; }
  let movieDuration = 0;
  // moov를 mdat 뒤에 두면 조각 위치(stco)가 moov 크기에 영향받지 않는다.
  const traks = used.map((track) => {
    const mdia = child(u8, track.trak, "mdia");
    const mdhd = child(u8, mdia, "mdhd");
    const minf = child(u8, mdia, "minf");
    const stsd = child(u8, child(u8, minf, "stbl"), "stsd");
    const duration = track.samples.reduce((sum, sample) => sum + sample.duration, 0);
    const inMovie = Math.round(duration * movieScale / timescaleOf(u8, mdhd));
    movieDuration = Math.max(movieDuration, inMovie);
    const pairs = (values) => words([0, values.length, ...values.flat()]);
    const sync = track.samples.flatMap((sample, index) => sample.sync ? [index + 1] : []);
    const stbl = box("stbl",
      raw(u8, stsd),
      box("stts", pairs(runs(track.samples.map((sample) => sample.duration)))),
      ...(track.samples.some((sample) => sample.shift) ? [box("ctts", (() => {
        const out = pairs(runs(track.samples.map((sample) => sample.shift)));
        out[0] = 1;
        return out;
      })())] : []),
      ...(sync.length < track.samples.length ? [box("stss", words([0, sync.length, ...sync]))] : []),
      box("stsc", words([0, track.chunks.length, ...track.chunks.flatMap((chunk, index) => [index + 1, chunk.count, 1])])),
      box("stsz", words([0, 0, track.samples.length, ...track.samples.map((sample) => sample.size)])),
      box("stco", words([0, track.chunks.length, ...track.chunks.map((chunk) => chunk.offset)])));
    const newMinf = box("minf", ...boxes(u8, minf.body, minf.end).filter((item) => item.type !== "stbl").map((item) => raw(u8, item)), stbl);
    const newMdia = box("mdia", withDuration(u8, mdhd, duration), raw(u8, child(u8, mdia, "hdlr")), newMinf);
    return box("trak", withDuration(u8, track.tkhd, inMovie), newMdia);
  });
  return concat([head, mdat, box("moov", withDuration(u8, mvhd, movieDuration), ...traks)]);
}

export async function toSeekableMp4(blob) {
  if (!/mp4/i.test(blob.type)) return blob;
  try {
    const flat = flattenFragmentedMp4(new Uint8Array(await blob.arrayBuffer()));
    return flat ? new Blob([flat], { type: blob.type }) : blob;
  } catch (error) {
    console.warn("MP4 정리 실패, 원본을 저장합니다.", error);
    return blob;
  }
}
