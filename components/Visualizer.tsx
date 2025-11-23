
import React, { useEffect, useRef } from 'react';

interface VisualizerProps {
  analyser: AnalyserNode | null;
  isActive: boolean;
  color?: string; // Hex color for the active speaker
}

const Visualizer: React.FC<VisualizerProps> = ({ analyser, isActive, color = '#3b82f6' }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number>(0);

  // Helper to convert hex to rgb for alpha manipulation
  const hexToRgb = (hex: string) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
      r: parseInt(result[1], 16),
      g: parseInt(result[2], 16),
      b: parseInt(result[3], 16)
    } : { r: 59, g: 130, b: 246 };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Set canvas size with high DPI support
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);

    const rgb = hexToRgb(color);

    const draw = () => {
      const time = Date.now() / 1000;

      if (!analyser || !isActive) {
        // Idle Animation: A slow, gentle sine wave
        ctx.clearRect(0, 0, rect.width, rect.height);
        
        // Subtle pulsing opacity for idle state
        const alpha = 0.3 + Math.sin(time * 2) * 0.15;
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
        ctx.lineWidth = 2;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        
        ctx.beginPath();
        for (let x = 0; x < rect.width; x += 5) {
             const y = rect.height / 2 + Math.sin(x * 0.01 + time) * 10;
             if (x === 0) ctx.moveTo(x, y);
             else ctx.lineTo(x, y);
        }
        ctx.stroke();
        
        animationRef.current = requestAnimationFrame(draw);
        return;
      }

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);
      analyser.getByteTimeDomainData(dataArray);

      // 1. Calculate Volume (RMS)
      let sumSquares = 0;
      for (let i = 0; i < bufferLength; i++) {
          const normalized = (dataArray[i] - 128) / 128.0;
          sumSquares += normalized * normalized;
      }
      const rms = Math.sqrt(sumSquares / bufferLength);
      // Apply gain to sensitivity so visualizer reacts to normal speech levels
      const volume = Math.min(1, rms * 8); 

      ctx.clearRect(0, 0, rect.width, rect.height);
      
      // 2. Dynamic Gradient based on volume and speaker color
      const gradient = ctx.createLinearGradient(0, 0, rect.width, 0);
      
      if (volume > 0.3) {
          // Loud: Speaker Color -> White -> Speaker Color
          gradient.addColorStop(0, color);
          gradient.addColorStop(0.5, '#ffffff'); 
          gradient.addColorStop(1, color);
      } else {
          // Quiet: Darker version of speaker color -> Normal -> Darker
          gradient.addColorStop(0, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.5)`);
          gradient.addColorStop(0.5, color);
          gradient.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.5)`);
      }

      ctx.strokeStyle = gradient;
      // 3. Dynamic Line Width
      ctx.lineWidth = 2 + (volume * 5); 
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      ctx.beginPath();

      const sliceWidth = rect.width * 1.0 / bufferLength;
      let x = 0;

      for (let i = 0; i < bufferLength; i++) {
        const v = dataArray[i] / 128.0;
        // Amplify the wave deviation based on volume for more dramatic effect
        const deviation = (v - 1) * (1 + volume * 1.5);
        const y = (1 + deviation) * (rect.height / 2);

        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }

        x += sliceWidth;
      }

      ctx.lineTo(canvas.width, rect.height / 2);
      ctx.stroke();
      
      // 4. Dynamic Glow/Pulse Effect
      // We draw the path again with a blur filter behind the main line
      ctx.save();
      ctx.globalCompositeOperation = 'screen'; // Additive blending
      ctx.filter = `blur(${4 + volume * 15}px)`; // Blur radius increases with volume
      ctx.globalAlpha = 0.3 + (volume * 0.5); // Opacity increases with volume
      ctx.strokeStyle = volume > 0.3 ? '#ffffff' : color; // Glow white when loud
      ctx.lineWidth = 4 + (volume * 8);
      ctx.stroke();
      ctx.restore();

      animationRef.current = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [analyser, isActive, color]);

  return (
    <canvas 
      ref={canvasRef} 
      className="w-full h-48 bg-black/40 rounded-xl border border-white/10 shadow-inner backdrop-blur-sm transition-all duration-300"
    />
  );
};

export default Visualizer;
