// Ethiopian FM Radio Music Synthesizer (music-only, SFX disabled)

export type RadioStationId = 'SHEGER' | 'BISRAT' | 'FANA' | 'OFF';

export interface RadioStation {
  id: RadioStationId;
  name: string;
  nameAmharic: string;
  freq: string;
  genre: string;
  tempo: number;
}

export const RADIO_STATIONS: RadioStation[] = [
  { id: 'SHEGER', name: 'Sheger FM', nameAmharic: 'ሸገር ኤፍ ኤም', freq: '102.1', genre: 'Eskista Kirar Groove', tempo: 140 },
  { id: 'BISRAT', name: 'Bisrat FM', nameAmharic: 'ብስራት ኤፍ ኤም', freq: '101.1', genre: 'Tizita Soul Jazz', tempo: 210 },
  { id: 'FANA', name: 'Fana FM', nameAmharic: 'ፋና ብሮድካስት', freq: '98.1', genre: 'Chic-Chic Fast Drive', tempo: 120 },
  { id: 'OFF', name: 'Radio Muted', nameAmharic: 'ሬዲዮ ጠፍቷል', freq: 'OFF', genre: 'Silent', tempo: 0 }
];

class SoundManager {
  private ctx: AudioContext | null = null;
  public isMuted: boolean = false;
  private currentStationIndex: number = 0;
  private musicInterval: number | null = null;
  private musicStep: number = 0;

  // Ethiopian pentatonic scales (Tizita / Bati / Anchihoye feel)
  private stationScales: Record<RadioStationId, { notes: number[]; bass: number[] }> = {
    SHEGER: {
      notes: [220, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25],
      bass: [110, 110, 146.83, 130.81, 164.81, 146.83, 110, 98]
    },
    BISRAT: {
      notes: [196, 233.08, 261.63, 293.66, 349.23, 392.0, 466.16, 523.25, 587.33],
      bass: [98, 98, 130.81, 116.54, 146.83, 130.81, 98, 87.31]
    },
    FANA: {
      notes: [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99],
      bass: [130.81, 130.81, 164.81, 146.83, 196.0, 164.81, 130.81, 110]
    },
    OFF: { notes: [], bass: [] }
  };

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
    const scale = this.stationScales[station.id];
    if (!scale.notes.length) return;

    const t = this.ctx.currentTime;
    const step = this.musicStep % 16;
    this.musicStep++;

    // Kebero / Kick & Rim percussion
    if (step === 0 || step === 6 || step === 10) {
      const kickOsc = this.ctx.createOscillator();
      const kickGain = this.ctx.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(140, t);
      kickOsc.frequency.exponentialRampToValueAtTime(48, t + 0.14);
      kickGain.gain.setValueAtTime(0.16, t);
      kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      kickOsc.connect(kickGain);
      kickGain.connect(this.ctx.destination);
      kickOsc.start(t);
      kickOsc.stop(t + 0.17);
    } else if (step === 4 || step === 12) {
      const rimOsc = this.ctx.createOscillator();
      const rimGain = this.ctx.createGain();
      rimOsc.type = 'triangle';
      rimOsc.frequency.setValueAtTime(320, t);
      rimOsc.frequency.exponentialRampToValueAtTime(90, t + 0.08);
      rimGain.gain.setValueAtTime(0.09, t);
      rimGain.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      rimOsc.connect(rimGain);
      rimGain.connect(this.ctx.destination);
      rimOsc.start(t);
      rimOsc.stop(t + 0.1);
    }

    // Warm Bassline
    if (step % 2 === 0 || step === 7 || step === 11) {
      const bassNote = scale.bass[Math.floor(step / 2) % scale.bass.length];
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(bassNote, t);
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(420, t);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.005, t + 0.14);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.15);
    }

    // Kirar / Masinko Pentatonic Lead
    const notePattern = [0, 2, 4, 6, 5, 4, 2, 1, 0, 4, 6, 8, 7, 5, 2, 0];
    const freq = scale.notes[notePattern[step] % scale.notes.length];
    const leadOsc = this.ctx.createOscillator();
    const leadGain = this.ctx.createGain();
    leadOsc.type = 'triangle';
    leadOsc.frequency.setValueAtTime(freq, t);
    leadGain.gain.setValueAtTime(0.042, t);
    leadGain.gain.exponentialRampToValueAtTime(0.002, t + 0.13);
    leadOsc.connect(leadGain);
    leadGain.connect(this.ctx.destination);
    leadOsc.start(t);
    leadOsc.stop(t + 0.14);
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
