
export const AUDIO_SAMPLE_RATE = 16000; // Gemini Live prefers 16kHz

export function createPCM16Blob(data: Float32Array): Blob {
  const l = data.length;
  const int16 = new Int16Array(l);
  for (let i = 0; i < l; i++) {
    // Clamp and scale to 16-bit integer range
    const s = Math.max(-1, Math.min(1, data[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return new Blob([int16], { type: 'audio/pcm' });
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function calculateRMS(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i] * data[i];
  }
  return Math.sqrt(sum / data.length);
}

/**
 * Calculates the average energy in the specific frequency band associated with human voice (300Hz - 3400Hz).
 */
export function calculateVoiceBandEnergy(
  frequencyData: Uint8Array, 
  sampleRate: number, 
  fftSize: number
): number {
  const binSize = sampleRate / fftSize;
  const startBin = Math.floor(300 / binSize); // Start of voice range (~300Hz)
  const endBin = Math.floor(3400 / binSize);  // End of voice range (~3400Hz)
  
  let sum = 0;
  let count = 0;
  
  const limit = Math.min(endBin, frequencyData.length);
  
  for (let i = startBin; i < limit; i++) {
    sum += (frequencyData[i] / 255.0);
    count++;
  }
  
  return count > 0 ? sum / count : 0;
}

/**
 * Analyzes the spectral footprint to categorize the sound type.
 * Returns a short technical description string.
 */
export function analyzeSpectralSignature(
  frequencyData: Uint8Array,
  sampleRate: number,
  fftSize: number
): string {
  const binSize = sampleRate / fftSize;
  const length = frequencyData.length;
  
  // Define Bands
  const bassEnd = Math.floor(250 / binSize);
  const midEnd = Math.floor(2000 / binSize);
  const highEnd = Math.floor(8000 / binSize);
  
  let bassEnergy = 0;
  let midEnergy = 0;
  let highEnergy = 0;
  
  for (let i = 0; i < length; i++) {
    const val = frequencyData[i] / 255.0;
    if (i < bassEnd) bassEnergy += val;
    else if (i < midEnd) midEnergy += val;
    else if (i < highEnd) highEnergy += val;
  }
  
  // Average the energies
  bassEnergy /= (bassEnd || 1);
  midEnergy /= (midEnd - bassEnd || 1);
  highEnergy /= (highEnd - midEnd || 1);
  
  // Identify Dominant Characteristic
  if (bassEnergy > midEnergy * 1.5 && bassEnergy > highEnergy) {
    return "LOW_FREQ_RUMBLE";
  }
  if (highEnergy > midEnergy && highEnergy > bassEnergy) {
    return "HIGH_FREQ_NOISE";
  }
  if (midEnergy > 0.5 && midEnergy > bassEnergy && midEnergy > highEnergy) {
    return "MID_RANGE_TONAL";
  }
  
  // Check for broadband noise (energy spread relatively evenly)
  const variance = Math.abs(bassEnergy - midEnergy) + Math.abs(midEnergy - highEnergy);
  if (variance < 0.1 && bassEnergy > 0.1) {
    return "BROADBAND_NOISE";
  }

  return "UNCATEGORIZED";
}

export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext
): Promise<AudioBuffer> {
  const OUTPUT_SAMPLE_RATE = 24000;
  const dataInt16 = new Int16Array(data.buffer);
  const buffer = ctx.createBuffer(1, dataInt16.length, OUTPUT_SAMPLE_RATE);
  const channelData = buffer.getChannelData(0);
  
  for (let i = 0; i < dataInt16.length; i++) {
    channelData[i] = dataInt16[i] / 32768.0;
  }
  
  return buffer;
}

export const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        const base64 = reader.result.split(',')[1];
        resolve(base64);
      } else {
        reject(new Error('Failed to convert blob to base64'));
      }
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};
