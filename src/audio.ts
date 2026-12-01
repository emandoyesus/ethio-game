// Recognizable Ethiopian Classics & GTA San Andreas FM Radio Synthesizer (music-only, SFX disabled)

export type RadioStationId = 'SHEGER' | 'BISRAT' | 'FANA' | 'GTASA' | 'OFF';

export interface RadioStation {
  id: RadioStationId;
  name: string;
  nameAmharic: string;
  freq: string;
  genre: string;
  tempo: number; // ms per 16th/8th step
}

export const RADIO_STATIONS: RadioStation[] = [
  { id: 'SHEGER', name: 'Mulatu - Yekermo Sew', nameAmharic: 'ሙላቱ አስታጥቄ (Yekermo Sew)', freq: '102.1', genre: 'Ethio-Jazz Classic', tempo: 175 },
  { id: 'GTASA', name: 'GTA San Andreas Theme', nameAmharic: 'ጂቲኤ ሳን አንድሪያስ (GTA SA)', freq: '95.3', genre: 'West Coast G-Funk', tempo: 155 },
  { id: 'BISRAT', name: 'Classic Tizita', nameAmharic: 'ትዝታ (Classic Tizita)', freq: '101.1', genre: 'Tizita Soul Ballad', tempo: 220 },
  { id: 'FANA', name: 'Addis Eskista Drive', nameAmharic: 'አዲስ እስክስታ (Eskista)', freq: '98.1', genre: 'Upbeat Kirar Groove', tempo: 135 },
  { id: 'OFF', name: 'Radio Muted', nameAmharic: 'ሬዲዮ ጠፍቷል', freq: 'OFF', genre: 'Silent', tempo: 0 }
];

// Note frequencies (Hz)
const N: Record<string, number> = {
  _: 0,
  E2: 82.41, F2: 87.31, G2: 98.0, A2: 110.0, Bb2: 116.54, B2: 123.47,
  C3: 130.81, D3: 146.83, Eb3: 155.56, E3: 164.81, F3: 174.61, Fs3: 185.0, G3: 196.0, Ab3: 207.65, A3: 220.0, Bb3: 233.08, B3: 246.94,
  C4: 261.63, Cs4: 277.18, D4: 293.66, Eb4: 311.13, E4: 329.63, F4: 349.23, Fs4: 369.99, G4: 392.0, Ab4: 415.3, A4: 440.0, Bb4: 466.16, B4: 493.88,
  C5: 523.25, Cs5: 554.37, D5: 587.33, Eb5: 622.25, E5: 659.25, F5: 698.46, Fs5: 739.99, G5: 783.99, Ab5: 830.61, A5: 880.0, Bb5: 932.33, B5: 987.77
};

interface TrackPattern {
  lead: number[];
  bass: number[];
  leadWave: OscillatorType;
  bassWave: OscillatorType;
  groove: 'jazz' | 'gfunk' | 'ballad' | 'eskista';
}

const TRACKS: Record<Exclude<RadioStationId, 'OFF'>, TrackPattern> = {
  // 1. Mulatu Astatke - "Yekermo Sew" style Ethio-Jazz (32-step minor modal groove)
  SHEGER: {
    leadWave: 'sine',
    bassWave: 'triangle',
    groove: 'jazz',
    lead: [
      N.F4, N._, N.Ab4, N.Bb4, N.C5, N._, N.Bb4, N.Ab4,
      N.F4, N._, N.Eb4, N.F4, N._, N._, N._, N._,
      N.C5, N._, N.Db5 || N.Cs5, N.C5, N.Bb4, N._, N.Ab4, N.F4,
      N.G4, N._, N.F4, N.Eb4, N.F4, N._, N._, N._
    ],
    bass: [
      N.F2, N._, N._, N.C3, N.F2, N._, N.Ab2 || N.G2, N._,
      N.Bb2, N._, N._, N.F2, N.C3, N._, N.Bb2, N._,
      N.F2, N._, N._, N.C3, N.Eb3, N._, N.C3, N._,
      N.Bb2, N._, N.C3, N._, N.F2, N._, N._, N._
    ]
  },

  // 2. GTA San Andreas Theme (Iconic G-Funk whistle lead + deep West Coast bass)
  GTASA: {
    leadWave: 'sine',
    bassWave: 'sawtooth',
    groove: 'gfunk',
    lead: [
      N.B4, N._, N.E5, N._, N.G5, N._, N.Fs5, N._,
      N.E5, N._, N._, N.B4, N.A4, N._, N.G4, N._,
      N.Fs4, N._, N.E4, N._, N.G4, N._, N.B4, N._,
      N.A4, N._, N.G4, N.Fs4, N.E4, N._, N._, N._
    ],
    bass: [
      N.E2, N._, N.E2, N._, N.E2, N._, N.G2, N.A2,
      N.B2, N._, N.B2, N._, N.A2, N._, N.G2, N._,
      N.E2, N._, N.E2, N._, N.G2, N._, N.B2, N._,
      N.C3, N._, N.B2, N.A2, N.E2, N._, N._, N._
    ]
  },

  // 3. Classic Tizita (Soulful Ethiopian pentatonic ballad)
  BISRAT: {
    leadWave: 'triangle',
    bassWave: 'sine',
    groove: 'ballad',
    lead: [
      N.E4, N._, N.G4, N.A4, N.C5, N._, N.A4, N._,
      N.G4, N._, N.E4, N.D4, N.C4, N._, N._, N._,
      N.D4, N._, N.E4, N.G4, N.A4, N._, N.C5, N.D5,
      N.E5, N._, N.C5, N.A4, N.G4, N._, N._, N._
    ],
    bass: [
      N.C3, N._, N._, N.G2, N.A2, N._, N._, N.E2,
      N.G2, N._, N._, N.D3, N.C3, N._, N._, N._,
      N.F2, N._, N._, N.C3, N.A2, N._, N._, N.E2,
      N.G2, N._, N._, N.D3, N.C3, N._, N._, N._
    ]
  },

  // 4. Addis Eskista Drive (Upbeat 6/8 kirar & kebero dance groove)
  FANA: {
    leadWave: 'triangle',
    bassWave: 'sawtooth',
    groove: 'eskista',
    lead: [
      N.A4, N.C5, N.D5, N.E5, N._, N.D5, N.C5, N.A4,
      N.G4, N.A4, N.C5, N.A4, N._, N._, N.G4, N._,
      N.A4, N.C5, N.E5, N.G5, N._, N.E5, N.D5, N.C5,
      N.D5, N.C5, N.A4, N.G4, N.A4, N._, N._, N._
    ],
    bass: [
      N.A2, N._, N.A2, N.E3, N._, N.D3, N.C3, N._,
      N.G2, N._, N.G2, N.D3, N._, N.C3, N.A2, N._,
      N.A2, N._, N.E3, N.G3, N._, N.E3, N.D3, N._,
      N.G2, N._, N.A2, N._, N.A2, N._, N._, N._
    ]
  }
};

class SoundManager {
  private ctx: AudioContext | null = null;
  public isMuted: boolean = false;
  private currentStationIndex: number = 0;
  private musicInterval: number | null = null;
  private musicStep: number = 0;

  public init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (this.isMuted) {
      this.stopMusic();
    } else {
      this.init();
      this.startMusic();
    }
    return this.isMuted;
  }

  public getCurrentStation(): RadioStation {
    return RADIO_STATIONS[this.currentStationIndex];
  }

  public nextRadioStation(): RadioStation {
    this.init();
    this.currentStationIndex = (this.currentStationIndex + 1) % RADIO_STATIONS.length;
    this.musicStep = 0;
    const station = RADIO_STATIONS[this.currentStationIndex];
    this.stopMusic();
    if (station.tempo > 0 && !this.isMuted) {
      this.startMusic();
    }
    return station;
  }

  public startMusic() {
    if (this.musicInterval || this.isMuted) return;
    const station = this.getCurrentStation();
    if (station.tempo <= 0) return;

    this.musicInterval = window.setInterval(() => {
      if (this.isMuted || !this.ctx || this.ctx.state !== 'running') return;
      this.playMusicStep();
    }, station.tempo);
  }

  public stopMusic() {
    if (this.musicInterval) {
      clearInterval(this.musicInterval);
      this.musicInterval = null;
    }
  }

  private playMusicStep() {
    if (!this.ctx || this.isMuted) return;
    const station = this.getCurrentStation();
    if (station.id === 'OFF') return;
    const track = TRACKS[station.id];

    const t = this.ctx.currentTime;
    const step = this.musicStep % track.lead.length;
    this.musicStep++;
    const stepDur = station.tempo / 1000;

    // 1. Drums tailored to each track's groove
    const isKick =
      track.groove === 'gfunk' ? (step % 8 === 0 || step % 8 === 3) :
      track.groove === 'eskista' ? (step % 4 === 0 || step % 8 === 6) :
      (step % 8 === 0 || step % 8 === 5);

    const isSnare =
      track.groove === 'gfunk' ? (step % 8 === 4) :
      track.groove === 'eskista' ? (step % 4 === 2) :
      (step % 8 === 4);

    if (isKick) {
      const kickOsc = this.ctx.createOscillator();
      const kickGain = this.ctx.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(track.groove === 'gfunk' ? 125 : 140, t);
      kickOsc.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      kickGain.gain.setValueAtTime(0.18, t);
      kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      kickOsc.connect(kickGain);
      kickGain.connect(this.ctx.destination);
      kickOsc.start(t);
      kickOsc.stop(t + 0.17);
    }

    if (isSnare) {
      const rimOsc = this.ctx.createOscillator();
      const rimGain = this.ctx.createGain();
      rimOsc.type = 'triangle';
      rimOsc.frequency.setValueAtTime(track.groove === 'gfunk' ? 280 : 340, t);
      rimOsc.frequency.exponentialRampToValueAtTime(95, t + 0.08);
      rimGain.gain.setValueAtTime(0.09, t);
      rimGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      rimOsc.connect(rimGain);
      rimGain.connect(this.ctx.destination);
      rimOsc.start(t);
      rimOsc.stop(t + 0.1);
    }

    // 2. Bassline
    const bassFreq = track.bass[step];
    if (bassFreq > 0) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = track.bassWave;
      osc.frequency.setValueAtTime(bassFreq, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(track.groove === 'gfunk' ? 360 : 480, t);
      gain.gain.setValueAtTime(0.09, t);
      gain.gain.exponentialRampToValueAtTime(0.004, t + stepDur * 1.4);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + stepDur * 1.45);
    }

    // 3. Lead Melody (with slight vibrato/portamento feel for G-Funk & Ethio-Jazz)
    const leadFreq = track.lead[step];
    if (leadFreq > 0) {
      const leadOsc = this.ctx.createOscillator();
      const leadGain = this.ctx.createGain();
      leadOsc.type = track.leadWave;
      leadOsc.frequency.setValueAtTime(leadFreq, t);
      leadGain.gain.setValueAtTime(0.002, t);
      leadGain.gain.linearRampToValueAtTime(0.065, t + 0.015);
      leadGain.gain.exponentialRampToValueAtTime(0.002, t + stepDur * 1.7);
      leadOsc.connect(leadGain);
      leadGain.connect(this.ctx.destination);
      leadOsc.start(t);
      leadOsc.stop(t + stepDur * 1.75);
    }
  }

  // SFX remain disabled
  public stopEngine() {}
  public updateEngineRealistic(_rpm: number, _gear: number, _isBoosting: boolean) {}
  public startTireScreech() {}
  public stopTireScreech() {}
  public startRainAudio(_intensity: number) {}
  public stopRainAudio() {}
  public playClick() {}
  public playCoin() {}
  public playHorn() {}
  public playTurnSignalClick() {}
  public playCrash() {}
  public playSuspensionThud() {}
  public playPothole() {}
  public playNearMiss() {}
  public playOncomingWhoosh() {}
  public playNitroSpool() {}
  public playWastegateFlutter() {}
  public playBunnaBoost() {}
  public playPassengerPickup() {}
  public playPoliceSiren() {}
  public playPoliceWhistle() {}
  public playThunder() {}
  public playCowMoo() {}
  public playGoatBleat() {}
  public speakWeyala(_type: string) {}
}

export const sound = new SoundManager();
