// Silent Audio Manager (sound disabled)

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
  { id: 'OFF', name: 'Radio Muted', nameAmharic: 'ሬዲዮ ጠፍቷል', freq: 'OFF', genre: 'Silent', tempo: 0 }
];

class SoundManager {
  public isMuted: boolean = true;
  private stationIdx: number = 0;

  public init() {}
  public toggleMute(): boolean {
    this.isMuted = true;
    return true;
  }
  public getCurrentStation(): RadioStation {
    return RADIO_STATIONS[this.stationIdx];
  }
  public nextRadioStation(): RadioStation {
    return RADIO_STATIONS[this.stationIdx];
  }
  public startMusic() {}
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
