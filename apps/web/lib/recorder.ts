const RATE = 16000;
const MAX_MS = 10_000;

/** 16-bit mono WAV, which every speech model reads. */
function wav(samples: Float32Array) {
  const v = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([v.buffer], { type: 'audio/wav' });
}

export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/** Records one question. It ends when the speaker goes quiet, after 10 s, or on stop(). Null means nobody spoke. */
export async function record(onEnd: (audio: Blob | null) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const ctx = new AudioContext();
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(meter);
  const rec = new MediaRecorder(stream);
  const parts: Blob[] = [];
  const buf = new Float32Array(meter.fftSize);
  const began = Date.now();
  let floor = 1, heard = 0, lastLoud = 0, dropped = false;
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(buf);
    const level = Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / buf.length);
    floor = Math.min(floor * 1.01, Math.max(level, 0.002));
    if (level > Math.max(0.01, floor * 3)) { heard++; lastLoud = Date.now(); }
    const now = Date.now();
    if (now - began > MAX_MS || (heard > 2 && now - lastLoud > 1300)) stop();
  }, 50);
  const stop = () => { if (rec.state !== 'inactive') rec.stop(); };
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  rec.onstop = async () => {
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    try {
      if (dropped) return;
      const whole = await ctx.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer());
      const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(whole.duration * RATE)), RATE);
      const src = off.createBufferSource();
      src.buffer = whole; src.connect(off.destination); src.start();
      onEnd(whole.duration < 0.4 ? null : wav((await off.startRendering()).getChannelData(0)));
    } catch { onEnd(null); } finally { void ctx.close(); }
  };
  rec.start(250);
  return { stop, abort: () => { dropped = true; stop(); } };
}
