export const INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;

/**
 * Downsample mono Float32 PCM audio to targetSampleRate using linear interpolation
 * and box-averaged filtering to avoid harsh aliasing when hardware ignores 16kHz.
 */
export function downsampleToRate(
  input: Float32Array,
  inputRate: number,
  targetRate: number
): Float32Array<ArrayBuffer> {
  if (inputRate === targetRate) {
    const copy = new Float32Array(new ArrayBuffer(input.length * 4));
    copy.set(input);
    return copy;
  }

  const ratio = inputRate / targetRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(new ArrayBuffer(outputLength * 4));

  let offsetBuffer = 0;
  for (let i = 0; i < outputLength; i++) {
    const nextOffsetBuffer = Math.min(
      input.length,
      Math.round((i + 1) * ratio)
    );
    let sum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      sum += input[j];
      count++;
    }
    output[i] = count > 0 ? sum / count : 0;
    offsetBuffer = nextOffsetBuffer;
  }

  return output;
}

/**
 * Compute normalized RMS amplitude [0, 1] for audio-reactive UI feedback.
 */
export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return Math.min(1, rms * 3.8);
}

/**
 * Convert Float32 PCM [-1, 1] to little-endian 16-bit PCM base64 string.
 */
export function float32ToBase64Pcm16(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decode little-endian 16-bit PCM base64 string into Float32Array<ArrayBuffer>.
 */
export function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLength = binary.length;
  const sampleCount = Math.floor(byteLength / 2);
  const buffer = new ArrayBuffer(byteLength);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(buffer);
  const output = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    output[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return output;
}

/**
 * Read current RMS amplitude [0, 1] from a Web Audio AnalyserNode.
 */
export function readAnalyserLevel(
  analyser: AnalyserNode,
  scratch: Uint8Array<ArrayBuffer>
): number {
  analyser.getByteTimeDomainData(scratch);
  let sumSq = 0;
  for (let i = 0; i < scratch.length; i++) {
    const centered = (scratch[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / scratch.length);
  return Math.min(1, rms * 4.2);
}
