/**
 * Procedural Web Audio API sound engine for Hookline 3D:
 * - Continuous dynamic truck engine hum (speed & throttle modulated)
 * - Filtered noise tire screech on hard braking / high-speed cornering
 * - One-shot SFX: tow winch clank, unhook clank, phone ringtone, notification chime,
 *   cash register payout, footsteps, cab door open/close, UI clicks, QTE cues, upgrades.
 * - Unlocks cleanly on first pointer/key gesture and suspends on iOS app backgrounding.
 */
class GameSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous engine & tire screech nodes
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private screechSource: AudioBufferSourceNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;

  private muted = false;
  private volume = 0.75;
  private unlocked = false;
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      const unlock = () => this.unlock();
      window.addEventListener('pointerdown', unlock, { passive: true, once: true });
      window.addEventListener('keydown', unlock, { passive: true, once: true });
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) {
          this.silenceContinuous();
          if (this.ctx.state === 'running') {
            void this.ctx.suspend().catch(() => undefined);
          }
        } else if (this.unlocked && this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => undefined);
        }
      });
    }
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const l of this.listeners) l();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMasterGain();
    this.notify();
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.75));
    this.syncMasterGain();
    this.notify();
  }

  private syncMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const target = this.muted ? 0.0001 : Math.max(0.0001, this.volume);
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.025);
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0.0001 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.setupContinuousLoops(this.ctx, this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    this.unlocked = true;
    this.syncMasterGain();
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Softly shaped pink-ish noise
      last = (last + 0.06 * white) / 1.06;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  private setupContinuousLoops(ctx: AudioContext, dest: GainNode): void {
    // 1. Tow truck diesel engine hum (sawtooth + sub triangle through warm lowpass)
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 180;
    engineFilter.Q.value = 2.2;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.0001;

    const oscMain = ctx.createOscillator();
    oscMain.type = 'sawtooth';
    oscMain.frequency.value = 54;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 27;

    oscMain.connect(engineFilter);
    oscSub.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(dest);

    oscMain.start();
    oscSub.start();

    this.engineOscMain = oscMain;
    this.engineOscSub = oscSub;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;

    // 2. Tire screech loop (bandpass filtered noise)
    if (this.noiseBuffer) {
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = this.noiseBuffer;
      screechSrc.loop = true;

      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1480;
      screechFilter.Q.value = 5.5;

      const screechGain = ctx.createGain();
      screechGain.gain.value = 0.0001;

      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(dest);
      screechSrc.start();

      this.screechSource = screechSrc;
      this.screechFilter = screechFilter;
      this.screechGain = screechGain;
    }
  }

  public silenceContinuous(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.06);
    this.screechGain?.gain.setTargetAtTime(0.0001, now, 0.05);
  }

  /**
   * Smoothly updates continuous tow truck engine hum and tire screech.
   * Called each frame in GameWorldEngine with zero heap allocations.
   */
  public updateVehicleAudio(
    active: boolean,
    speedNorm: number,
    throttleMag: number,
    screechIntensity: number,
  ): void {
    if (!this.ctx || !this.unlocked || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    if (!active || this.muted) {
      this.engineGain?.gain.setTargetAtTime(0.0001, now, 0.08);
      this.screechGain?.gain.setTargetAtTime(0.0001, now, 0.05);
      return;
    }

    const clampedSpeed = Math.max(0, Math.min(1.4, speedNorm));
    const rpmHz = 46 + clampedSpeed * 64 + throttleMag * 22;
    this.engineOscMain?.frequency.setTargetAtTime(rpmHz, now, 0.07);
    this.engineOscSub?.frequency.setTargetAtTime(rpmHz * 0.5, now, 0.07);
    this.engineFilter?.frequency.setTargetAtTime(150 + clampedSpeed * 260 + throttleMag * 140, now, 0.07);
    this.engineGain?.gain.setTargetAtTime(0.042 + throttleMag * 0.032 + clampedSpeed * 0.025, now, 0.08);

    const clampedScreech = Math.max(0, Math.min(1, screechIntensity));
    this.screechFilter?.frequency.setTargetAtTime(1280 + clampedSpeed * 520, now, 0.06);
    this.screechGain?.gain.setTargetAtTime(
      clampedScreech > 0.05 ? clampedScreech * 0.095 : 0.0001,
      now,
      0.04,
    );
  }

  private playTone(
    freq: number,
    startOffsetSec: number,
    durationSec: number,
    volume: number,
    type: OscillatorType = 'sine',
    endFreq?: number,
  ): void {
    if (this.muted || !this.unlocked || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return;
    }
    const now = this.ctx.currentTime + startOffsetSec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.025);
  }

  private playNoiseBurst(
    startOffsetSec: number,
    durationSec: number,
    volume: number,
    filterFreq: number,
    filterType: BiquadFilterType = 'bandpass',
  ): void {
    if (
      this.muted ||
      !this.unlocked ||
      !this.ctx ||
      !this.masterGain ||
      !this.noiseBuffer ||
      this.ctx.state !== 'running'
    ) {
      return;
    }
    const now = this.ctx.currentTime + startOffsetSec;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + durationSec + 0.02);
  }

  /** Subtle crisp tactile UI tap */
  public playUiClick(): void {
    this.playTone(720, 0, 0.045, 0.055, 'triangle', 520);
  }

  /** Soft rhythmic sneaker footstep */
  public playFootstep(alternate: boolean): void {
    this.playNoiseBurst(0, 0.065, 0.08, alternate ? 340 : 290, 'lowpass');
    this.playTone(alternate ? 105 : 92, 0, 0.055, 0.045, 'sine', 52);
  }

  /** Heavy cab door open & close clunks */
  public playDoorOpen(): void {
    this.playTone(260, 0.0, 0.06, 0.08, 'triangle', 420);
    this.playNoiseBurst(0.03, 0.08, 0.09, 680, 'bandpass');
    this.playTone(130, 0.07, 0.11, 0.09, 'sine', 64);
  }

  public playDoorClose(): void {
    this.playNoiseBurst(0.0, 0.07, 0.11, 520, 'lowpass');
    this.playTone(148, 0.0, 0.13, 0.12, 'triangle', 56);
    this.playTone(340, 0.05, 0.05, 0.06, 'sine', 240);
  }

  /** Metallic tow winch ratchet & hook clank */
  public playHookLatch(): void {
    this.playNoiseBurst(0.0, 0.09, 0.14, 1150, 'bandpass');
    this.playTone(195, 0.0, 0.11, 0.13, 'sawtooth', 98);
    this.playTone(540, 0.07, 0.09, 0.08, 'square', 380);
    this.playTone(460, 0.15, 0.14, 0.07, 'triangle', 620);
  }

  public playUnhookClank(): void {
    this.playNoiseBurst(0.0, 0.08, 0.11, 900, 'bandpass');
    this.playTone(260, 0.0, 0.12, 0.1, 'triangle', 120);
  }

  /** Subtle marimba dispatch phone ringtone */
  public playPhoneRing(): void {
    this.playTone(659.25, 0.0, 0.14, 0.095, 'triangle');
    this.playTone(880.0, 0.12, 0.18, 0.095, 'triangle');
    this.playTone(659.25, 0.34, 0.14, 0.08, 'triangle');
    this.playTone(987.77, 0.46, 0.24, 0.09, 'triangle');
  }

  /** Gentle notification chime */
  public playNotificationChime(): void {
    this.playTone(783.99, 0.0, 0.12, 0.075, 'sine');
    this.playTone(1174.66, 0.08, 0.2, 0.07, 'sine');
  }

  /** GPS lock ascending confirmation */
  public playGpsLocked(): void {
    this.playTone(587.33, 0.0, 0.11, 0.085, 'sine');
    this.playTone(880.0, 0.09, 0.18, 0.085, 'sine');
  }

  /** Crisp cash register drawer & coin sparkle */
  public playCashRegister(): void {
    this.playNoiseBurst(0.0, 0.07, 0.08, 2600, 'highpass');
    this.playTone(1318.5, 0.03, 0.18, 0.09, 'triangle'); // E6 bell
    this.playTone(1760.0, 0.09, 0.28, 0.1, 'sine'); // A6 ring
    this.playTone(2093.0, 0.16, 0.32, 0.085, 'sine'); // C7 sparkle
  }

  /** Alias preserved for drop-off deposits */
  public playImpoundPayout(): void {
    this.playCashRegister();
  }

  public playNpcBell(): void {
    this.playTone(1174.66, 0.0, 0.22, 0.085, 'sine');
    this.playTone(1567.98, 0.06, 0.28, 0.065, 'sine');
  }

  public playQteCue(): void {
    this.playTone(440, 0.0, 0.1, 0.095, 'triangle', 540);
  }

  public playQteSuccess(): void {
    this.playTone(698.46, 0.0, 0.1, 0.095, 'triangle');
    this.playTone(1046.5, 0.08, 0.16, 0.095, 'sine');
  }

  public playQteMiss(): void {
    this.playNoiseBurst(0.0, 0.12, 0.13, 420, 'lowpass');
    this.playTone(190, 0.0, 0.18, 0.12, 'sawtooth', 95);
  }

  public playUpgradeSuccess(): void {
    this.playTone(440, 0.0, 0.1, 0.085, 'triangle');
    this.playTone(554.37, 0.08, 0.1, 0.085, 'triangle');
    this.playTone(659.25, 0.16, 0.12, 0.085, 'triangle');
    this.playTone(880, 0.24, 0.28, 0.1, 'sine');
  }

  /** Heavy rubber/steel bumper thud on solid world impacts */
  public playCollisionThud(intensity = 0.7): void {
    const v = Math.max(0.18, Math.min(1.0, intensity));
    this.playNoiseBurst(0.0, 0.14, 0.14 * v, 340, 'lowpass');
    this.playTone(118, 0.0, 0.16, 0.16 * v, 'triangle', 42);
  }

  /** Brief dual-tone car horn when AI traffic is blocked by the player */
  public playTrafficHorn(): void {
    this.playTone(392.0, 0.0, 0.16, 0.05, 'sawtooth');
    this.playTone(493.88, 0.0, 0.16, 0.045, 'sawtooth');
    this.playTone(392.0, 0.22, 0.2, 0.045, 'sawtooth');
    this.playTone(493.88, 0.22, 0.2, 0.04, 'sawtooth');
  }

  /** Crisp brass lock tumbler click-clack and deadbolt slide for Impound Office staff door */
  public playKeyTurn(unlocking: boolean): void {
    // Brass pin clicks
    this.playNoiseBurst(0.0, 0.045, 0.1, 2400, 'bandpass');
    this.playTone(unlocking ? 980 : 860, 0.02, 0.05, 0.08, 'triangle', unlocking ? 1240 : 680);
    // Heavy deadbolt clack
    this.playNoiseBurst(0.11, 0.065, 0.13, 1450, 'bandpass');
    this.playTone(unlocking ? 420 : 320, 0.11, 0.09, 0.12, 'square', unlocking ? 580 : 210);
    this.playTone(unlocking ? 180 : 145, 0.16, 0.1, 0.11, 'triangle', 85);
  }

  public dispose(): void {
    this.silenceContinuous();
    try {
      this.engineOscMain?.stop();
      this.engineOscSub?.stop();
      this.screechSource?.stop();
    } catch {
      // ignore if already stopped
    }
  }
}

export const soundEngine = new GameSoundEngine();
