
import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { 
  Mic, 
  MicOff, 
  Activity, 
  Save, 
  Trash2, 
  Zap,
  Radio,
  ChevronDown, 
  ChevronUp,
  Settings2,
  Cpu,
  Ear,
  Waves,
  Terminal,
  Clock,
  BarChart3,
  Users,
  User,
  Filter
} from 'lucide-react';

import Visualizer from './components/Visualizer';
import { decodeAudioData, base64ToUint8Array, calculateRMS, calculateVoiceBandEnergy, analyzeSpectralSignature, AUDIO_SAMPLE_RATE } from './services/audioUtils';
import { AppState, TranscriptionItem, SoundEvent, SpeakerProfile } from './types';

// Icons and UI components
const Button: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'danger' | 'secondary' | 'ghost' }> = 
  ({ className = '', variant = 'primary', children, ...props }) => {
    const baseStyle = "flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-medium transition-all duration-200 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed";
    const variants = {
      primary: "bg-blue-600 hover:bg-blue-500 text-white shadow-[0_0_15px_rgba(37,99,235,0.4)]",
      danger: "bg-red-600 hover:bg-red-500 text-white shadow-[0_0_15px_rgba(220,38,38,0.4)]",
      secondary: "bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700",
      ghost: "bg-transparent hover:bg-white/5 text-zinc-400 hover:text-white"
    };
    return <button className={`${baseStyle} ${variants[variant]} ${className}`} {...props}>{children}</button>;
};

const formatTimestamp = (timestamp: number) => {
  const d = new Date(timestamp);
  return `${d.toLocaleTimeString([], { hour12: false })}.${d.getMilliseconds().toString().padStart(3, '0').slice(0, 2)}`;
};

const SPEAKER_COLORS = [
  '#22d3ee', // Cyan
  '#a855f7', // Purple
  '#22c55e', // Green
  '#f97316', // Orange
  '#ec4899', // Pink
  '#eab308', // Yellow
  '#3b82f6', // Blue
];

const KNOWN_SIGNATURES = [
  'ALL',
  'LOW_FREQ_RUMBLE', 
  'HIGH_FREQ_NOISE', 
  'MID_RANGE_TONAL', 
  'BROADBAND_NOISE', 
  'UNCATEGORIZED'
];

export default function App() {
  // --- State ---
  const [apiKey] = useState(process.env.API_KEY || '');
  const [appState, setAppState] = useState<AppState>(AppState.IDLE);
  const [transcripts, setTranscripts] = useState<TranscriptionItem[]>([]);
  const [soundEvents, setSoundEvents] = useState<SoundEvent[]>([]);
  const [acousticFilter, setAcousticFilter] = useState<string>('ALL');
  
  // Speaker Diarization State
  const [speakerProfiles, setSpeakerProfiles] = useState<Map<string, SpeakerProfile>>(new Map());
  const [activeSpeaker, setActiveSpeaker] = useState<SpeakerProfile | null>(null);

  const [inputSensitivity, setInputSensitivity] = useState(3); // Input Gain 1x-10x
  const [isUserSpeaking, setIsUserSpeaking] = useState(false); // VAD State
  const [hasStream, setHasStream] = useState(false);
  const [liveInputPreview, setLiveInputPreview] = useState<string>(""); // For immediate "Hearing..." feedback
  
  // VAD Configuration State
  const [vadThreshold, setVadThreshold] = useState(0.01); // Base RMS threshold
  const [vadSpeechProb, setVadSpeechProb] = useState(0.1); // Spectral Energy threshold (0.0 - 1.0)
  const [vadAttack, setVadAttack] = useState(2);
  const [vadRelease, setVadRelease] = useState(15);
  const [showVadSettings, setShowVadSettings] = useState(false);

  // --- Refs ---
  const audioContextRef = useRef<AudioContext | null>(null);
  const inputSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const inputGainNodeRef = useRef<GainNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sessionRef = useRef<Promise<any> | null>(null);
  const frequencyDataRef = useRef<Uint8Array | null>(null); // Buffer for spectral analysis
  
  // Critical: Refs to hold state accessible inside async callbacks (stale closure fix)
  const activeSpeakerRef = useRef<SpeakerProfile | null>(null);
  const speakerProfilesRef = useRef<Map<string, SpeakerProfile>>(new Map());
  
  // Holds the spectral signature of the most recent loud noise
  const lastSignificantProfileRef = useRef<{ signature: string; timestamp: number }>({ signature: 'SILENCE', timestamp: 0 });
  
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const soundLogEndRef = useRef<HTMLDivElement>(null);

  // VAD Refs
  const vadStateRef = useRef({
      speechFrames: 0,
      silenceFrames: 0,
      isSpeaking: false
  });
  
  const vadParamsRef = useRef({
      threshold: 0.01,
      speechProb: 0.1,
      attack: 2,
      release: 15
  });

  // --- Effects ---

  useEffect(() => {
      vadParamsRef.current = {
          threshold: vadThreshold,
          speechProb: vadSpeechProb,
          attack: vadAttack,
          release: vadRelease
      };
  }, [vadThreshold, vadSpeechProb, vadAttack, vadRelease]);

  // Sync Refs with State
  useEffect(() => {
      activeSpeakerRef.current = activeSpeaker;
  }, [activeSpeaker]);

  useEffect(() => {
      speakerProfilesRef.current = speakerProfiles;
  }, [speakerProfiles]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts, liveInputPreview]);

  useEffect(() => {
    soundLogEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [soundEvents, acousticFilter]);

  useEffect(() => {
    if (inputGainNodeRef.current && audioContextRef.current) {
      try {
        inputGainNodeRef.current.gain.setTargetAtTime(inputSensitivity, audioContextRef.current.currentTime, 0.1);
      } catch(e) {
        inputGainNodeRef.current.gain.value = inputSensitivity;
      }
    }
  }, [inputSensitivity]);

  useEffect(() => {
    return () => {
      stopSession();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Handlers ---

  // Helper to safely update speaker profiles both in State and Ref for immediate access
  const updateSpeakerProfileInRef = (label: string): SpeakerProfile => {
      const map = new Map(speakerProfilesRef.current);
      let profile = map.get(label);

      if (profile) {
          // Update stats
          profile.lastActive = Date.now();
          profile.confidence = Math.min(0.99, profile.confidence + 0.01);
      } else {
          // Create new
          const colorIndex = map.size % SPEAKER_COLORS.length;
          profile = {
              id: label,
              name: label,
              color: SPEAKER_COLORS[colorIndex],
              confidence: 0.5,
              lastActive: Date.now(),
              voiceSignature: `SIG-${Date.now().toString(36).toUpperCase()}`
          };
      }
      
      map.set(label, profile);
      
      // Update Ref immediately
      speakerProfilesRef.current = map;
      // Update State to trigger render
      setSpeakerProfiles(map);
      
      return profile;
  };

  const startSession = async () => {
    if (!apiKey) {
      alert('API Key not found in environment.');
      return;
    }

    try {
      setAppState(AppState.CONNECTING);
      
      // 1. Get User Media with Noise Suppression
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        sampleRate: AUDIO_SAMPLE_RATE,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }});
      
      streamRef.current = stream;
      setHasStream(true);

      // 2. Setup Input Audio Context
      let audioCtx: AudioContext;
      try {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: AUDIO_SAMPLE_RATE });
      } catch (e) {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      await audioCtx.resume();
      audioContextRef.current = audioCtx;
      
      const actualSampleRate = audioCtx.sampleRate;

      // 3. Audio Graph Setup
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048; // Gives us 1024 frequency bins
      analyser.smoothingTimeConstant = 0.8;
      analyserRef.current = analyser;
      
      // Initialize frequency buffer
      frequencyDataRef.current = new Uint8Array(analyser.frequencyBinCount);

      const source = audioCtx.createMediaStreamSource(stream);
      inputSourceRef.current = source;

      const gainNode = audioCtx.createGain();
      gainNode.gain.value = inputSensitivity;
      inputGainNodeRef.current = gainNode;

      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(gainNode);
      gainNode.connect(analyser);
      gainNode.connect(processor);
      processor.connect(audioCtx.destination);

      // 4. Setup Output Audio Context
      const outCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      outputAudioContextRef.current = outCtx;

      // 5. Initialize Gemini Client
      const ai = new GoogleGenAI({ apiKey });

      // Strict System Instruction for Scribe Mode
      const systemInstruction = `You are a high-precision acoustic analysis and transcription engine.
      
      TASKS:
      1. Transcribe speech verbatim.
      2. SPEAKER DIARIZATION: You MUST start every new speaker's turn with [Speaker N].
         Example: "[Speaker 1] Hello, how are you? [Speaker 2] I am good."
      3. DETECT AND IDENTIFY BACKGROUND SOUNDS. 
      4. CRITICAL: You must describe the exact sound in brackets.
         - CORRECT: [Keyboard Typing], [Distant Siren], [Dog Barking], [Glass Breaking], [Laughter].
         - INCORRECT: [Sound], [Noise].
      5. Output text immediately as it happens.
      6. Do NOT converse.
      `;

      // 6. Connect Live Session
      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO], 
          systemInstruction: systemInstruction,
          inputAudioTranscription: {}, 
        },
        callbacks: {
          onopen: () => {
            console.log('Gemini Live Session Opened');
            setAppState(AppState.RECORDING);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Pass the Refs to the handler to avoid stale closures
            handleServerMessage(message);
          },
          onclose: () => {
            console.log('Session Closed');
            setAppState(AppState.IDLE);
            setIsUserSpeaking(false);
            setActiveSpeaker(null);
            activeSpeakerRef.current = null;
          },
          onerror: (err) => {
            console.error('Session Error', err);
            setAppState(AppState.ERROR);
            stopSession();
          }
        }
      });

      sessionRef.current = sessionPromise;

      // 7. Audio Processing Loop
      processor.onaudioprocess = (e) => {
        const inputData = e.inputBuffer.getChannelData(0);
        
        // --- ENHANCED VAD & SPECTRAL LOGIC ---
        const rms = calculateRMS(inputData);
        const vadParams = vadParamsRef.current;
        const state = vadStateRef.current;

        // Get Spectral Data for Tone Analysis
        let voiceEnergy = 0;
        if (analyserRef.current && frequencyDataRef.current) {
             analyserRef.current.getByteFrequencyData(frequencyDataRef.current);
             
             // 1. VAD Calculation
             voiceEnergy = calculateVoiceBandEnergy(
                 frequencyDataRef.current, 
                 audioCtx.sampleRate, 
                 analyserRef.current.fftSize
             );

             // 2. Spectral Signature Capture
             if (rms > 0.005) {
                 const signature = analyzeSpectralSignature(
                     frequencyDataRef.current,
                     audioCtx.sampleRate,
                     analyserRef.current.fftSize
                 );
                 lastSignificantProfileRef.current = {
                     signature,
                     timestamp: Date.now()
                 };
             }
        }
        
        // Combined Threshold
        const isSpeechSignal = (rms > vadParams.threshold) && (voiceEnergy > vadParams.speechProb);
        
        if (isSpeechSignal) {
            state.speechFrames += 1;
            state.silenceFrames = 0;
        } else {
            state.silenceFrames += 1;
            state.speechFrames = 0;
        }
        
        if (state.speechFrames > vadParams.attack) { 
             if (!state.isSpeaking) {
                 state.isSpeaking = true;
                 setIsUserSpeaking(true);
             }
        } else if (state.silenceFrames > vadParams.release) { 
             if (state.isSpeaking) {
                 state.isSpeaking = false;
                 setIsUserSpeaking(false);
             }
        }

        // Robust Resampling to 16kHz
        let dataToSend = inputData;
        if (actualSampleRate !== AUDIO_SAMPLE_RATE) {
            const ratio = actualSampleRate / AUDIO_SAMPLE_RATE;
            const newLength = Math.floor(inputData.length / ratio);
            dataToSend = new Float32Array(newLength);
            
            for (let i = 0; i < newLength; i++) {
                const originalIndex = i * ratio;
                const index1 = Math.floor(originalIndex);
                const index2 = Math.min(index1 + 1, inputData.length - 1);
                const fraction = originalIndex - index1;
                dataToSend[i] = inputData[index1] * (1 - fraction) + inputData[index2] * fraction;
            }
        }

        const l = dataToSend.length;
        const int16 = new Int16Array(l);
        for (let i = 0; i < l; i++) {
            const s = Math.max(-1, Math.min(1, dataToSend[i]));
            int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        
        let binary = '';
        const bytes = new Uint8Array(int16.buffer);
        const len = bytes.byteLength;
        for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        const base64 = btoa(binary);

        sessionPromise.then(session => {
            session.sendRealtimeInput({
                media: {
                    mimeType: 'audio/pcm;rate=16000',
                    data: base64
                }
            });
        });
      };

    } catch (err) {
      console.error("Failed to start session", err);
      setAppState(AppState.ERROR);
    }
  };

  const handleServerMessage = async (message: LiveServerMessage) => {
    const { serverContent } = message;
    if (!serverContent) return;

    // 1. Live Input Preview
    if (serverContent.inputTranscription) {
        const text = serverContent.inputTranscription.text;
        if (text) {
            setLiveInputPreview(prev => prev + text);
        }
        if (serverContent.turnComplete) {
           setLiveInputPreview(""); 
        }
    }

    // 2. Turn Completion
    if (serverContent.turnComplete || serverContent.interrupted) {
        setTranscripts(prev => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            if (!last.isFinal) {
                return [
                    ...prev.slice(0, -1),
                    { ...last, isFinal: true, latestChunk: undefined }
                ];
            }
            return prev;
        });
        setLiveInputPreview(""); 
        if (serverContent.interrupted) nextStartTimeRef.current = 0;
    }

    // 3. Model Output (Transcript & Sound Events)
    if (serverContent.modelTurn?.parts?.[0]?.text) {
       let text = serverContent.modelTurn.parts[0].text;
       
       // --- Speaker Diarization Parsing ---
       // Regex to find [Speaker N]
       const speakerRegex = /\[(Speaker\s+\d+)\]/i;
       const match = speakerRegex.exec(text);
       
       let currentSpeakerLabel: string | undefined;
       
       if (match) {
           currentSpeakerLabel = match[1]; // e.g. "Speaker 1"
           // Use Helper to update Refs immediately
           const profile = updateSpeakerProfileInRef(currentSpeakerLabel);
           
           activeSpeakerRef.current = profile;
           setActiveSpeaker(profile);
           
           // Remove the label from the text so it doesn't appear in the bubble body
           text = text.replace(match[0], '').trimStart();
       }

       // Only update transcript if there is remaining text or if we just switched speakers
       // Pass the active speaker directly from Ref to ensure latest data
       if (text || currentSpeakerLabel) {
           updateTranscript('model', text, currentSpeakerLabel, activeSpeakerRef.current?.name);
       }
       
       // Pass the original text (or remaining text) to sound detector
       if (serverContent.modelTurn?.parts?.[0]?.text) {
           detectSoundEvents(serverContent.modelTurn.parts[0].text);
       }
    }
  };

  const detectSoundEvents = (text: string) => {
      // Regex to match content in square brackets
      const bracketRegex = /\[(.*?)\]/g;
      let match;
      
      while ((match = bracketRegex.exec(text)) !== null) {
          const content = match[1].trim();
          // Filter out Speaker labels to isolate actual sounds
          if (!content.toLowerCase().includes('speaker')) {
              
              let technicalContext = "UNCATEGORIZED";
              const now = Date.now();
              const lastProfile = lastSignificantProfileRef.current;
              
              if (now - lastProfile.timestamp < 3000) {
                  technicalContext = lastProfile.signature;
              }

              setSoundEvents(prev => [
                  ...prev,
                  {
                      id: Date.now().toString() + Math.random(),
                      timestamp: Date.now(),
                      description: content,
                      audioSignature: technicalContext 
                  }
              ]);
          }
      }
  };

  const updateTranscript = (role: 'user' | 'model', text: string, newLabel?: string, currentActiveLabel?: string) => {
    setTranscripts(prev => {
        const last = prev[prev.length - 1];
        
        // Determine the effective label.
        // 1. Explicit new label from parsing?
        // 2. Or current active speaker from Ref?
        const effectiveLabel = newLabel || currentActiveLabel;

        const shouldCreateNewBlock = 
            !last || 
            last.isFinal || 
            (effectiveLabel && last.speakerLabel !== effectiveLabel) ||
            (last.role !== role);

        if (!shouldCreateNewBlock && text) {
            // Append to existing block
            return [
                ...prev.slice(0, -1),
                { 
                    ...last, 
                    text: last.text + text,
                    latestChunk: text 
                } 
            ];
        }
        
        // Only create a new block if we actually have text or a label change.
        // We allow empty text if it's just a speaker tag switch to prepare the bubble.
        if (shouldCreateNewBlock && (text || effectiveLabel)) {
            return [
                ...prev,
                {
                    id: Date.now().toString(),
                    timestamp: Date.now(),
                    role,
                    text: text || '',
                    latestChunk: text,
                    isFinal: false,
                    speakerLabel: effectiveLabel
                }
            ];
        }
        
        return prev;
    });
  };

  const stopSession = () => {
    if (sessionRef.current) {
        sessionRef.current.then(session => {
             // session.close();
        });
        sessionRef.current = null;
    }
    if (inputSourceRef.current) inputSourceRef.current.disconnect();
    if (processorRef.current) processorRef.current.disconnect();
    if (inputGainNodeRef.current) inputGainNodeRef.current.disconnect();
    if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
    }
    if (outputAudioContextRef.current) {
        outputAudioContextRef.current.close();
        outputAudioContextRef.current = null;
    }
    if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
    }
    setAppState(AppState.IDLE);
    setIsUserSpeaking(false);
    setHasStream(false);
    setLiveInputPreview("");
    setActiveSpeaker(null);
    activeSpeakerRef.current = null;
    nextStartTimeRef.current = 0;
  };

  const clearHistory = () => {
      setTranscripts([]);
      setSoundEvents([]);
      setLiveInputPreview("");
      setSpeakerProfiles(new Map());
      speakerProfilesRef.current = new Map();
      setActiveSpeaker(null);
      activeSpeakerRef.current = null;
  };

  const exportTranscript = () => {
      const text = transcripts.map(t => `[${new Date(t.timestamp).toLocaleTimeString()}] ${t.speakerLabel ? t.speakerLabel + ': ' : ''}${t.text}`).join('\n');
      const blob = new Blob([text], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nebula-scribe-${Date.now()}.txt`;
      a.click();
  };

  const renderStyledText = (text: string, latestChunk?: string) => {
    const parts = text.split(/(\[.*?\])/g);
    return parts.map((part, i) => {
        const isBracket = part.startsWith('[') && part.endsWith(']');
        // Highlight if it's the latest chunk. 
        // We simply check if this part includes the latest text delta for effect.
        const isLatest = latestChunk && part.includes(latestChunk) && latestChunk.length > 0;
        
        if (isBracket) {
             return <span key={i} className="text-zinc-500 text-xs align-middle mx-1 bg-zinc-800/50 px-1 rounded">{part}</span>;
        }
        
        if (isLatest) {
             return <span key={i} className="stream-text">{part}</span>;
        }
        
        return <span key={i}>{part}</span>;
    });
  };

  // Helper to find profile color
  const getSpeakerColor = (label?: string) => {
      if (!label) return '#9ca3af'; // Zinc 400 default
      // Try Ref first for speed, then State
      const profile = speakerProfilesRef.current.get(label) || speakerProfiles.get(label);
      return profile ? profile.color : '#9ca3af';
  };

  const filteredEvents = acousticFilter === 'ALL' 
      ? soundEvents 
      : soundEvents.filter(e => e.audioSignature === acousticFilter);

  return (
    <div className="min-h-screen flex flex-col bg-[#050505] text-gray-200 selection:bg-blue-500/30">
      {/* Header */}
      <header className="sticky top-0 z-50 bg-[#050505]/80 backdrop-blur-md border-b border-white/5 px-6 py-4 flex justify-between items-center">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-blue-600 to-cyan-600 flex items-center justify-center shadow-lg shadow-blue-900/20">
            <Cpu className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">Nebula Scribe</h1>
            <p className="text-xs text-gray-500 font-mono uppercase tracking-widest">Acoustic Intelligence Engine</p>
          </div>
        </div>

        {/* Active Speaker & Status */}
        <div className="flex items-center gap-3">
           {/* Active Speaker Indicator */}
           {activeSpeaker && hasStream && (
             <div 
                className="px-3 py-1 rounded-full text-xs font-mono flex items-center gap-2 border transition-all duration-300"
                style={{ 
                    borderColor: `${activeSpeaker.color}40`, 
                    backgroundColor: `${activeSpeaker.color}10`,
                    color: activeSpeaker.color
                }}
             >
                 <User size={12} />
                 <span className="font-bold tracking-wide">{activeSpeaker.name.toUpperCase()}</span>
                 <div className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ backgroundColor: activeSpeaker.color }} />
             </div>
           )}

           {hasStream && !activeSpeaker && (
             <div className={`px-3 py-1 rounded-full text-xs font-mono flex items-center gap-2 transition-colors duration-300 border ${
                 isUserSpeaking 
                 ? 'border-pink-500/50 bg-pink-500/10 text-pink-400 shadow-[0_0_15px_rgba(236,72,153,0.3)]' 
                 : 'border-zinc-800/50 bg-zinc-900/50 text-zinc-600'
             }`}>
                 <Radio size={12} className={isUserSpeaking ? 'animate-pulse' : ''} />
                 {isUserSpeaking ? 'DETECTING...' : 'LISTENING...'}
             </div>
           )}
           
           <div className={`px-3 py-1 rounded-full text-xs font-mono flex items-center gap-2 border ${
               appState === AppState.RECORDING 
               ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400' 
               : 'border-zinc-800 bg-zinc-900 text-zinc-500'
           }`}>
               <div className={`w-2 h-2 rounded-full ${appState === AppState.RECORDING ? 'bg-cyan-500 animate-pulse' : 'bg-zinc-600'}`} />
               {appState === AppState.RECORDING ? 'LIVE' : 'READY'}
           </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-6 grid grid-cols-1 lg:grid-cols-4 gap-6 h-[calc(100vh-5rem)]">
        
        {/* Left Column: Visualizer & Controls */}
        <div className="lg:col-span-1 flex flex-col gap-6 h-full overflow-y-auto pb-6 custom-scrollbar">
            {/* Visualizer Card */}
            <div 
                className="bg-[#0a0a0a] border rounded-2xl p-1 shadow-2xl shadow-black/50 overflow-hidden relative transition-colors duration-500 shrink-0"
                style={{ borderColor: activeSpeaker ? `${activeSpeaker.color}30` : 'rgba(255,255,255,0.05)' }}
            >
                 <div className="absolute inset-0 bg-gradient-to-b from-blue-500/5 to-cyan-500/5 pointer-events-none" />
                 <Visualizer 
                    analyser={analyserRef.current} 
                    isActive={hasStream} 
                    color={activeSpeaker ? activeSpeaker.color : '#3b82f6'}
                 />
                 
                 <div className="p-4 flex flex-col gap-4">
                     <div className="flex justify-between items-center">
                         <span className="text-xs font-mono text-zinc-500">SPECTROGRAM</span>
                         <div className="flex items-center gap-2">
                             {activeSpeaker && (
                                 <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-zinc-800" style={{ color: activeSpeaker.color }}>
                                     CONF: {(activeSpeaker.confidence * 100).toFixed(0)}%
                                 </span>
                             )}
                             <span className="text-xs font-mono text-zinc-500">{hasStream ? 'ACTIVE' : 'OFFLINE'}</span>
                         </div>
                     </div>
                 </div>
            </div>

            {/* Controls */}
            <div className="bg-[#0a0a0a] border border-white/5 rounded-2xl p-6 flex flex-col gap-4 shrink-0">
                <h2 className="text-sm font-bold text-zinc-400 uppercase tracking-wider mb-2">Sensor Controls</h2>
                
                <div className="space-y-3 mb-2 pb-4 border-b border-white/5">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-zinc-400">
                            <Zap size={14} className="text-yellow-500" />
                            <span className="text-xs font-mono uppercase">Input Gain</span>
                        </div>
                        <span className="text-xs font-mono text-yellow-500 bg-yellow-900/20 px-2 py-0.5 rounded">
                            {inputSensitivity}x
                        </span>
                    </div>
                    
                    <input
                        type="range"
                        min="1"
                        max="10"
                        step="0.5"
                        value={inputSensitivity}
                        onChange={(e) => setInputSensitivity(parseFloat(e.target.value))}
                        className="w-full h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-yellow-500 [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(234,179,8,0.5)] [&::-webkit-slider-thumb]:transition-all hover:[&::-webkit-slider-thumb]:scale-110"
                    />
                </div>

                <div className="space-y-3 mb-2 pb-4 border-b border-white/5">
                     <button 
                        onClick={() => setShowVadSettings(!showVadSettings)}
                        className="w-full flex items-center justify-between group"
                     >
                        <div className="flex items-center gap-2 text-zinc-400 group-hover:text-zinc-200 transition-colors">
                            <Settings2 size={14} className="text-pink-500" />
                            <span className="text-xs font-mono uppercase">VAD Settings</span>
                        </div>
                        {showVadSettings ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                     </button>

                     {showVadSettings && (
                         <div className="space-y-4 pt-2 animate-in fade-in slide-in-from-top-2">
                             <div className="space-y-1">
                                 <div className="flex justify-between text-[10px] font-mono text-zinc-500">
                                     <span>RMS Threshold</span>
                                     <span className="text-pink-400">{vadThreshold.toFixed(3)}</span>
                                 </div>
                                 <input
                                     type="range"
                                     min="0.001"
                                     max="0.05"
                                     step="0.001"
                                     value={vadThreshold}
                                     onChange={(e) => setVadThreshold(parseFloat(e.target.value))}
                                     className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:bg-pink-500 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(236,72,153,0.5)]"
                                 />
                             </div>
                             
                             <div className="space-y-1">
                                 <div className="flex justify-between text-[10px] font-mono text-zinc-500">
                                     <span>Voice Filter</span>
                                     <span className="text-cyan-400">{vadSpeechProb.toFixed(2)}</span>
                                 </div>
                                 <input
                                     type="range"
                                     min="0.0"
                                     max="0.5"
                                     step="0.01"
                                     value={vadSpeechProb}
                                     onChange={(e) => setVadSpeechProb(parseFloat(e.target.value))}
                                     className="w-full h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:bg-cyan-500 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(6,182,212,0.5)]"
                                 />
                             </div>
                         </div>
                     )}
                </div>
                
                <Button 
                    variant={appState === AppState.RECORDING || appState === AppState.CONNECTING ? "danger" : "primary"}
                    className="w-full py-4"
                    onClick={appState === AppState.RECORDING || appState === AppState.CONNECTING ? stopSession : startSession}
                    disabled={appState === AppState.CONNECTING}
                >
                    {appState === AppState.RECORDING ? (
                        <> <MicOff size={18} /> STOP ANALYSIS </>
                    ) : appState === AppState.CONNECTING ? (
                        <> <Activity size={18} className="animate-spin" /> INITIALIZING </>
                    ) : (
                        <> <Mic size={18} /> START LISTENING </>
                    )}
                </Button>
            </div>
        </div>

        {/* Right Column: Split View */}
        <div className="lg:col-span-3 flex flex-col h-full gap-4 overflow-hidden">
            
            {/* Top: Main Transcript */}
            <div className="flex-grow basis-2/3 bg-[#0a0a0a] border border-white/5 rounded-2xl overflow-hidden flex flex-col relative min-h-0">
                 <div className="absolute top-0 left-0 right-0 p-4 bg-gradient-to-b from-[#0a0a0a] to-transparent z-20 flex justify-between items-center pointer-events-none">
                     <h2 className="text-sm font-bold text-zinc-400 uppercase tracking-wider flex items-center gap-2">
                         <Users size={14} /> Diarized Transcript
                     </h2>
                     <div className="pointer-events-auto flex gap-2">
                         <Button variant="ghost" onClick={clearHistory} disabled={transcripts.length === 0} className="text-[10px] h-6 px-2">
                             Clear
                         </Button>
                         <Button variant="secondary" onClick={exportTranscript} disabled={transcripts.length === 0} className="text-[10px] h-6 px-2">
                             Export
                         </Button>
                     </div>
                 </div>

                {transcripts.length === 0 && liveInputPreview === "" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-zinc-700 gap-4 pointer-events-none">
                        <div className={`w-16 h-16 rounded-full border-2 border-dashed ${appState === AppState.RECORDING ? 'border-zinc-600 animate-spin-slow' : 'border-zinc-800'} flex items-center justify-center`}>
                            <Activity size={24} />
                        </div>
                        <p className="font-mono text-sm">
                            {appState === AppState.RECORDING ? 'Analyzing audio stream...' : 'Awaiting Audio Input...'}
                        </p>
                    </div>
                )}
                
                <div className="flex-1 overflow-y-auto p-6 pt-12 space-y-6 scroll-smooth custom-scrollbar">
                    {transcripts.map((item, idx) => {
                        const speakerColor = getSpeakerColor(item.speakerLabel);
                        
                        return (
                        <div key={idx} className="flex gap-4 group justify-start animate-in fade-in slide-in-from-bottom-1 duration-300">
                            <div 
                                className="w-8 h-8 mt-1 rounded-lg flex-shrink-0 flex items-center justify-center border transition-colors"
                                style={{ borderColor: `${speakerColor}40`, backgroundColor: `${speakerColor}10`, color: speakerColor }}
                            >
                                <User size={14} />
                            </div>
                            
                            <div className="flex flex-col max-w-3xl w-full">
                                {item.speakerLabel && (
                                    <span className="text-[10px] font-bold tracking-wider mb-1 ml-1 uppercase" style={{ color: speakerColor }}>
                                        {item.speakerLabel}
                                    </span>
                                )}
                                <div 
                                    className="p-4 rounded-xl rounded-tl-none text-sm leading-6 bg-zinc-900/30 text-gray-100 border font-mono relative transition-all hover:bg-zinc-900/50"
                                    style={{ borderColor: `${speakerColor}20` }}
                                >
                                    {!item.isFinal && (
                                        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-blue-500/5 to-transparent animate-pulse pointer-events-none" />
                                    )}
                                    <div className="relative z-10 whitespace-pre-wrap">
                                        {renderStyledText(item.text, item.latestChunk)}
                                    </div>
                                    <div className="absolute bottom-1 right-2 text-[9px] text-zinc-600">
                                        {formatTimestamp(item.timestamp)}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )})}

                    {/* Live Input Preview */}
                    {liveInputPreview && (
                         <div className="flex gap-4 justify-start opacity-60 grayscale">
                             <div className="w-8 h-8 mt-1 rounded-lg bg-zinc-800 flex-shrink-0 flex items-center justify-center">
                                 <Waves size={14} className="text-zinc-500 animate-pulse" />
                             </div>
                             <div className="flex flex-col max-w-3xl">
                                 <div className="p-3 rounded-xl rounded-tl-none text-sm leading-6 bg-zinc-900/20 text-zinc-400 border border-white/5 font-mono italic">
                                     {liveInputPreview}...
                                 </div>
                             </div>
                         </div>
                    )}
                    <div ref={messagesEndRef} />
                </div>
            </div>

            {/* Bottom: Acoustic Event Log */}
            <div className="flex-grow basis-1/3 bg-[#050505] border border-white/10 rounded-2xl overflow-hidden flex flex-col min-h-0 shadow-inner shadow-black">
                <div className="bg-zinc-900/50 border-b border-white/5 px-4 py-2 flex justify-between items-center">
                    <div className="flex items-center gap-2">
                        <Terminal size={14} className="text-pink-500" />
                        <span className="text-xs font-bold font-mono text-zinc-300 uppercase tracking-wider">Acoustic Event Log</span>
                    </div>
                    
                    {/* Filter Control */}
                    <div className="flex items-center gap-2">
                        <Filter size={12} className="text-zinc-500" />
                        <select 
                            value={acousticFilter} 
                            onChange={(e) => setAcousticFilter(e.target.value)}
                            className="bg-black/50 border border-white/10 text-[10px] text-zinc-400 rounded px-2 py-0.5 outline-none focus:border-pink-500/50"
                        >
                            {KNOWN_SIGNATURES.map(sig => (
                                <option key={sig} value={sig}>{sig.replace(/_/g, ' ')}</option>
                            ))}
                        </select>
                        <span className="text-[10px] font-mono text-zinc-500 ml-2 border-l border-white/10 pl-2">
                            {filteredEvents.length} EVENTS
                        </span>
                    </div>
                </div>
                
                <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-1 custom-scrollbar bg-black/50">
                    {filteredEvents.length === 0 ? (
                         <div className="h-full flex items-center justify-center text-zinc-700 italic">
                             {acousticFilter === 'ALL' ? '-- No acoustic anomalies detected --' : '-- No matching events --'}
                         </div>
                    ) : (
                        filteredEvents.map((event) => (
                            <div key={event.id} className="flex gap-4 items-center hover:bg-white/5 p-1 rounded transition-colors group">
                                <div className="text-zinc-600 min-w-[80px] flex items-center gap-1">
                                    <Clock size={10} />
                                    {formatTimestamp(event.timestamp)}
                                </div>
                                <div className="flex-1 text-pink-400 font-semibold tracking-wide flex items-center gap-3">
                                    <span>{event.description}</span>
                                    {event.audioSignature && event.audioSignature !== 'UNCATEGORIZED' && (
                                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-400 flex items-center gap-1">
                                            <BarChart3 size={8} />
                                            {event.audioSignature}
                                        </span>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                    <div ref={soundLogEndRef} />
                </div>
            </div>

        </div>
      </main>
    </div>
  );
}
