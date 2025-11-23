
export interface AudioConfig {
  sampleRate: number;
  channelCount: number;
}

export interface TranscriptionItem {
  id: string;
  timestamp: number;
  role: 'user' | 'model' | 'system';
  text: string;
  speakerLabel?: string;
  isFinal: boolean;
  latestChunk?: string;
}

export interface SoundEvent {
  id: string;
  timestamp: number;
  description: string;
  audioSignature?: string; // New field for spectral context
}

export enum AppState {
  IDLE = 'IDLE',
  CONNECTING = 'CONNECTING',
  RECORDING = 'RECORDING',
  PROCESSING = 'PROCESSING',
  ERROR = 'ERROR',
}

export interface SpeakerProfile {
  id: string;
  name: string;
  color: string;
  confidence: number;
  lastActive: number;
  voiceSignature: string; // Simulated embedding ID
}
