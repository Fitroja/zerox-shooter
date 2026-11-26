import * as THREE from 'three';
import { SurfaceType } from '../types';

export type ReloadSoundStage =
  | 'mag_out'
  | 'mag_drop'
  | 'pouch_rustle'
  | 'mag_in'
  | 'bolt_pull'
  | 'bolt_release'
  | 'dry_fire'
  | 'fire_mode'
  | 'flashlight'
  | 'weapon_switch'
  | 'inspect';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain!: GainNode;
  private sfxGain!: GainNode;
  private dryGain!: GainNode;
  private indoorReverbGain!: GainNode;
  private outdoorReverbGain!: GainNode;
  private concussionFilter!: BiquadFilterNode;
  private micCompressor!: DynamicsCompressorNode;

  private noiseBuffer!: AudioBuffer;
  private indoorIR!: AudioBuffer;
  private outdoorIR!: AudioBuffer;

  private masterVolume = 0.85;
  private concussionLevel = 0;

  // Ambient & bodycam biometry nodes
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rainOutGain!: GainNode;
  private rainInGain!: GainNode;
  private humGain!: GainNode;
  private isExposedToRain = true;
  private rainTickTimer = 0;
  private sentinelTimer = 14;
  private lastFocusMs = 0;
  private heartbeatTimer = 0;
  private breathTimer = 0;
  private fireCrackleTimer = 0;
  private lastRustleMs = 0;

  // Listener tracking
  private listenerPos = new THREE.Vector3();

  public init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });

    this.noiseBuffer = this.createNoiseBuffer(2.5);
    this.indoorIR = this.createImpulseResponse(1.65, 3.2, true);
    this.outdoorIR = this.createImpulseResponse(1.15, 4.5, false);

    // Master chain: sfx -> concussionFilter -> micCompressor -> masterGain -> destination
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    // Aggressive electret bodycam mic preamp limiter (squashes/pumps rain & ambience around loud gunfire)
    this.micCompressor = this.ctx.createDynamicsCompressor();
    this.micCompressor.threshold.value = -19;
    this.micCompressor.knee.value = 4;
    this.micCompressor.ratio.value = 14.0;
    this.micCompressor.attack.value = 0.0008;
    this.micCompressor.release.value = 0.25;

    this.concussionFilter = this.ctx.createBiquadFilter();
    this.concussionFilter.type = 'lowpass';
    this.concussionFilter.frequency.value = 20000;
    this.concussionFilter.Q.value = 0.7;

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = 1.0;

    this.dryGain = this.ctx.createGain();
    this.dryGain.gain.value = 0.92;

    this.indoorReverbGain = this.ctx.createGain();
    this.indoorReverbGain.gain.value = 0.0;

    this.outdoorReverbGain = this.ctx.createGain();
    this.outdoorReverbGain.gain.value = 0.25;

    const indoorConv = this.ctx.createConvolver();
    indoorConv.buffer = this.indoorIR;

    const outdoorConv = this.ctx.createConvolver();
    outdoorConv.buffer = this.outdoorIR;

    this.dryGain.connect(this.sfxGain);
    indoorConv.connect(this.indoorReverbGain);
    outdoorConv.connect(this.outdoorReverbGain);
    this.indoorReverbGain.connect(this.sfxGain);
    this.outdoorReverbGain.connect(this.sfxGain);

    // Auxiliary send references
    this.indoorConvNode = indoorConv;
    this.outdoorConvNode = outdoorConv;

    this.sfxGain.connect(this.concussionFilter);
    this.concussionFilter.connect(this.micCompressor);
    this.micCompressor.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.setupAmbience();
  }

  private indoorConvNode!: ConvolverNode;
  private outdoorConvNode!: ConvolverNode;

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = THREE.MathUtils.clamp(vol, 0, 1);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  public setEnvironment(indoor: boolean, exposedToRain = !indoor): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.isExposedToRain = exposedToRain;
    this.indoorReverbGain.gain.setTargetAtTime(indoor ? 0.62 : 0.10, t, 0.12);
    this.outdoorReverbGain.gain.setTargetAtTime(indoor ? 0.08 : 0.32, t, 0.12);

    // Rainstorm ambience: crisp open-sky rainfall + lens spray outside vs heavy sheet-metal roof drum indoors
    if (this.windGain && this.rainOutGain && this.rainInGain && this.humGain) {
      this.windGain.gain.setTargetAtTime(exposedToRain ? 0.095 : 0.025, t, 0.25);
      this.windFilter.frequency.setTargetAtTime(indoor ? 260 : 520, t, 0.25);
      this.rainOutGain.gain.setTargetAtTime(exposedToRain ? 0.105 : 0.022, t, 0.22);
      this.rainInGain.gain.setTargetAtTime(indoor ? 0.14 : 0.02, t, 0.22);
      this.humGain.gain.setTargetAtTime(0.0, t, 0.25);
    }
  }

  public updateListener(pos: THREE.Vector3, forward: THREE.Vector3, up: THREE.Vector3): void {
    this.listenerPos.copy(pos);
    if (!this.ctx) return;
    const listener = this.ctx.listener;
    const t = this.ctx.currentTime;
    if (listener.positionX) {
      listener.positionX.setValueAtTime(pos.x, t);
      listener.positionY.setValueAtTime(pos.y, t);
      listener.positionZ.setValueAtTime(pos.z, t);
      listener.forwardX.setValueAtTime(forward.x, t);
      listener.forwardY.setValueAtTime(forward.y, t);
      listener.forwardZ.setValueAtTime(forward.z, t);
      listener.upX.setValueAtTime(up.x, t);
      listener.upY.setValueAtTime(up.y, t);
      listener.upZ.setValueAtTime(up.z, t);
    }
  }

  public update(dt: number, heartRate: number, firePositions?: THREE.Vector3[]): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;

    // Recover from flashbang concussion
    if (this.concussionLevel > 0) {
      this.concussionLevel = Math.max(0, this.concussionLevel - dt * 0.28);
      const cutoff = THREE.MathUtils.lerp(20000, 480, Math.pow(this.concussionLevel, 1.4));
      this.concussionFilter.frequency.setTargetAtTime(cutoff, t, 0.04);
    }

    // Dynamic heartbeat thump + audible chest-mic respiration when active (> 96 BPM) or winded
    if (heartRate > 116) {
      const interval = 60 / heartRate;
      this.heartbeatTimer += dt;
      if (this.heartbeatTimer >= interval) {
        this.heartbeatTimer -= interval;
        const intensity = THREE.MathUtils.clamp((heartRate - 116) / 68, 0, 1);
        this.playHeartbeat(intensity);
      }
    } else {
      this.heartbeatTimer = 0;
    }

    if (heartRate > 96) {
      this.breathTimer += dt;
      const breathInterval = THREE.MathUtils.lerp(1.9, 0.78, THREE.MathUtils.clamp((heartRate - 96) / 72, 0, 1));
      if (this.breathTimer >= breathInterval) {
        this.breathTimer = 0;
        this.playBreath(THREE.MathUtils.clamp((heartRate - 92) / 68, 0.22, 1.0));
      }
    } else {
      this.breathTimer = 0;
    }

    // Raindrops tapping directly against the plastic bodycam chassis & protective mic windscreen outdoors
    if (this.isExposedToRain) {
      this.rainTickTimer -= dt;
      if (this.rainTickTimer <= 0) {
        this.rainTickTimer = 0.055 + Math.random() * 0.14;
        this.playRainLensTick();
      }
    }

    // Periodic bodycam "REC active" status double-chirp telemetry
    this.sentinelTimer -= dt;
    if (this.sentinelTimer <= 0) {
      this.sentinelTimer = 20 + Math.random() * 10;
      this.playBodycamBeep('sentinel');
    }

    // Spatialized burning barrel fire crackles in pitch dark
    if (firePositions && firePositions.length > 0) {
      this.fireCrackleTimer -= dt;
      if (this.fireCrackleTimer <= 0) {
        this.fireCrackleTimer = 0.14 + Math.random() * 0.24;
        for (const fp of firePositions) {
          const d = this.listenerPos.distanceTo(fp);
          if (d < 16 && Math.random() < 0.72) {
            this.playFireCrackle(fp, d);
          }
        }
      }
    }
  }

  private createNoiseBuffer(durationSec: number): AudioBuffer {
    const sampleRate = this.ctx!.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const buffer = this.ctx!.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createImpulseResponse(duration: number, decay: number, indoor: boolean): AudioBuffer {
    const sampleRate = this.ctx!.sampleRate;
    const length = Math.floor(sampleRate * duration);
    const buffer = this.ctx!.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decay);
        let sample = (Math.random() * 2 - 1) * env;
        // Early discrete wall reflections for indoor warehouse slapback
        if (indoor) {
          if (i === Math.floor(sampleRate * 0.018) || i === Math.floor(sampleRate * 0.041) || i === Math.floor(sampleRate * 0.073)) {
            sample += (Math.random() * 2 - 1) * 0.65;
          }
          // Slightly darken late tail
          if (i > 4) {
            sample = sample * 0.55 + data[i - 1] * 0.45;
          }
        } else {
          // Outdoor urban building slap-echo around 110ms & 240ms
          const e1 = Math.floor(sampleRate * 0.11);
          const e2 = Math.floor(sampleRate * 0.24);
          if (Math.abs(i - e1) < 220) sample += (Math.random() * 2 - 1) * 0.28;
          if (Math.abs(i - e2) < 340) sample += (Math.random() * 2 - 1) * 0.14;
        }
        data[i] = sample;
      }
    }
    return buffer;
  }

  private createWaveshaper(amount: number): WaveShaperNode {
    const ws = this.ctx!.createWaveShaper();
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    ws.curve = curve;
    ws.oversample = '2x';
    return ws;
  }

  private setupAmbience(): void {
    const ctx = this.ctx!;

    // Wind draft noise routed through chest-mic AGC limiter
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 460;
    this.windFilter.Q.value = 1.25;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.085;

    src.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.micCompressor);
    src.start();

    // Outdoor continuous rainfall splash hiss (ducks & pumps organically on close gunshots via micCompressor!)
    const rainOutSrc = ctx.createBufferSource();
    rainOutSrc.buffer = this.noiseBuffer;
    rainOutSrc.loop = true;
    const rainOutHp = ctx.createBiquadFilter();
    rainOutHp.type = 'highpass';
    rainOutHp.frequency.value = 980;
    const rainOutLp = ctx.createBiquadFilter();
    rainOutLp.type = 'lowpass';
    rainOutLp.frequency.value = 8200;
    this.rainOutGain = ctx.createGain();
    this.rainOutGain.gain.value = 0.095;

    rainOutSrc.connect(rainOutHp);
    rainOutHp.connect(rainOutLp);
    rainOutLp.connect(this.rainOutGain);
    this.rainOutGain.connect(this.micCompressor);
    rainOutSrc.start(0, 0.35);

    // Warehouse metal-roof heavy rain drum resonance (heard when sheltered inside)
    const rainInSrc = ctx.createBufferSource();
    rainInSrc.buffer = this.noiseBuffer;
    rainInSrc.loop = true;
    const rainInBpf = ctx.createBiquadFilter();
    rainInBpf.type = 'bandpass';
    rainInBpf.frequency.value = 390;
    rainInBpf.Q.value = 0.78;
    this.rainInGain = ctx.createGain();
    this.rainInGain.gain.value = 0.02;

    rainInSrc.connect(rainInBpf);
    rainInBpf.connect(this.rainInGain);
    this.rainInGain.connect(this.micCompressor);
    rainInSrc.start(0, 1.15);

    // Faint 60Hz + 120Hz electrical indoor hum (kept silent in blackout)
    const humOsc1 = ctx.createOscillator();
    humOsc1.type = 'sawtooth';
    humOsc1.frequency.value = 60;
    const humFilter = ctx.createBiquadFilter();
    humFilter.type = 'lowpass';
    humFilter.frequency.value = 190;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0.0;

    humOsc1.connect(humFilter);
    humFilter.connect(this.humGain);
    this.humGain.connect(this.micCompressor);
    humOsc1.start();
  }

  private createPanner(pos: THREE.Vector3): PannerNode {
    const panner = this.ctx!.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3.5;
    panner.maxDistance = 95;
    panner.rolloffFactor = 1.15;
    const t = this.ctx!.currentTime;
    panner.positionX.setValueAtTime(pos.x, t);
    panner.positionY.setValueAtTime(pos.y, t);
    panner.positionZ.setValueAtTime(pos.z, t);
    return panner;
  }

  private connectToOutput(node: AudioNode, spatialPos?: THREE.Vector3, reverbSend = 1.0): void {
    if (spatialPos) {
      const panner = this.createPanner(spatialPos);
      node.connect(panner);
      panner.connect(this.dryGain);
      if (reverbSend > 0) {
        const send = this.ctx!.createGain();
        send.gain.value = reverbSend;
        panner.connect(send);
        send.connect(this.indoorConvNode);
        send.connect(this.outdoorConvNode);
      }
    } else {
      node.connect(this.dryGain);
      if (reverbSend > 0) {
        const send = this.ctx!.createGain();
        send.gain.value = reverbSend;
        node.connect(send);
        send.connect(this.indoorConvNode);
        send.connect(this.outdoorConvNode);
      }
    }
  }

  public playGunshot(kind: 'carbine' | 'suppressed' | 'sidearm' | 'enemy_ak', spatialPos?: THREE.Vector3, occluded = false): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pitchVar = 0.96 + Math.random() * 0.08;
    const isSuppressed = kind === 'suppressed';

    const bus = ctx.createGain();
    const shaper = this.createWaveshaper(isSuppressed ? 9 : kind === 'sidearm' ? 18 : 28);
    bus.connect(shaper);

    if (occluded || isSuppressed) {
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = isSuppressed ? 1650 : 880;
      shaper.connect(lpf);
      this.connectToOutput(lpf, spatialPos, isSuppressed ? 0.52 : 0.85);
    } else {
      this.connectToOutput(shaper, spatialPos, kind === 'enemy_ak' ? 0.95 : 1.05);
    }

    // 1. Sharp crack transient (or muted baffle "thwip" for suppressed MK18)
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.noiseBuffer;
    crackSrc.playbackRate.value = pitchVar;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = isSuppressed ? 'bandpass' : 'highpass';
    crackFilter.frequency.value = isSuppressed ? 1250 : kind === 'sidearm' ? 1400 : 1050;
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(isSuppressed ? 0.42 : kind === 'enemy_ak' ? 0.95 : 1.25, t);
    crackGain.gain.exponentialRampToValueAtTime(0.001, t + (isSuppressed ? 0.022 : kind === 'sidearm' ? 0.032 : 0.048));
    crackSrc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(bus);
    crackSrc.start(t, Math.random() * 0.5, 0.07);

    // 2. Chamber / Suppressor baffle blast body
    const blastSrc = ctx.createBufferSource();
    blastSrc.buffer = this.noiseBuffer;
    blastSrc.playbackRate.value = pitchVar;
    const blastFilter = ctx.createBiquadFilter();
    blastFilter.type = 'bandpass';
    blastFilter.Q.value = isSuppressed ? 1.6 : 0.95;
    const startFreq = isSuppressed ? 920 : kind === 'sidearm' ? 2300 : kind === 'enemy_ak' ? 1450 : 1950;
    const endFreq = isSuppressed ? 240 : kind === 'sidearm' ? 520 : kind === 'enemy_ak' ? 280 : 340;
    blastFilter.frequency.setValueAtTime(startFreq * pitchVar, t);
    blastFilter.frequency.exponentialRampToValueAtTime(endFreq, t + (isSuppressed ? 0.055 : 0.09));

    const blastGain = ctx.createGain();
    blastGain.gain.setValueAtTime(isSuppressed ? 0.56 : kind === 'sidearm' ? 0.9 : 1.35, t);
    blastGain.gain.exponentialRampToValueAtTime(0.001, t + (isSuppressed ? 0.068 : kind === 'sidearm' ? 0.095 : 0.145));
    blastSrc.connect(blastFilter);
    blastFilter.connect(blastGain);
    blastGain.connect(bus);
    blastSrc.start(t, Math.random() * 0.5, 0.18);

    // 3. Sub-bass buffer tube / gas thump
    const punchOsc = ctx.createOscillator();
    punchOsc.type = 'triangle';
    punchOsc.frequency.setValueAtTime((isSuppressed ? 140 : kind === 'sidearm' ? 185 : 155) * pitchVar, t);
    punchOsc.frequency.exponentialRampToValueAtTime(isSuppressed ? 48 : kind === 'sidearm' ? 52 : 34, t + (isSuppressed ? 0.045 : 0.075));
    const punchGain = ctx.createGain();
    punchGain.gain.setValueAtTime(isSuppressed ? 0.42 : kind === 'enemy_ak' ? 0.65 : 0.95, t);
    punchGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    punchOsc.connect(punchGain);
    punchGain.connect(bus);
    punchOsc.start(t);
    punchOsc.stop(t + 0.095);

    // 4. Mechanical BCG / Slide cycle clack & electret capsule overload crunch
    if (kind !== 'enemy_ak') {
      const boltTime = t + 0.022;
      const boltOsc = ctx.createOscillator();
      boltOsc.type = 'square';
      boltOsc.frequency.setValueAtTime((kind === 'sidearm' ? 3200 : 2650) * pitchVar, boltTime);
      boltOsc.frequency.exponentialRampToValueAtTime(1100, boltTime + 0.018);
      const boltBand = ctx.createBiquadFilter();
      boltBand.type = 'bandpass';
      boltBand.frequency.value = 3400;
      boltBand.Q.value = 2.5;
      const boltGain = ctx.createGain();
      boltGain.gain.setValueAtTime(isSuppressed ? 0.38 : 0.32, boltTime);
      boltGain.gain.exponentialRampToValueAtTime(0.001, boltTime + 0.026);
      boltOsc.connect(boltBand);
      boltBand.connect(boltGain);
      boltGain.connect(this.dryGain);
      boltOsc.start(boltTime);
      boltOsc.stop(boltTime + 0.032);

      // Authentic bodycam mic capsule peak clip / membrane thump
      this.playMicClipCrunch(isSuppressed ? 0.36 : kind === 'sidearm' ? 0.72 : 1.0);
    } else if (spatialPos && this.listenerPos.distanceTo(spatialPos) < 9.0) {
      const closeness = 1.0 - this.listenerPos.distanceTo(spatialPos) / 9.0;
      this.playMicClipCrunch(0.45 * closeness);
    }
  }

  public playMicClipCrunch(intensity = 0.8): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Brief 24ms electret diaphragm saturation snap + low chest-mount resonance thud
    const clipSrc = ctx.createBufferSource();
    clipSrc.buffer = this.noiseBuffer;
    const shaper = this.createWaveshaper(65);
    const clipBpf = ctx.createBiquadFilter();
    clipBpf.type = 'bandpass';
    clipBpf.frequency.value = 2400;
    clipBpf.Q.value = 0.75;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.28 * intensity, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.026);

    clipSrc.connect(clipBpf);
    clipBpf.connect(shaper);
    shaper.connect(cg);
    cg.connect(this.micCompressor);
    clipSrc.start(t, Math.random() * 0.4, 0.032);

    this.hollowThud(t, 128, 0.19 * intensity, 0.035);
  }

  public playShellClink(delaySec: number, surface: SurfaceType): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delaySec;

    const baseFreq = surface === 'metal' ? 5400 : surface === 'wood' ? 3600 : 4750;
    const bounces = [0, 0.095 + Math.random() * 0.04, 0.17 + Math.random() * 0.05];

    bounces.forEach((offset, idx) => {
      const bt = t + offset;
      const vol = (0.085 / (idx + 1)) * (0.85 + Math.random() * 0.3);
      const pitch = baseFreq * (0.9 + Math.random() * 0.22);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(pitch, bt);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(pitch * 1.49, bt);

      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, bt);
      g.gain.exponentialRampToValueAtTime(0.0005, bt + 0.028);

      osc1.connect(g);
      osc2.connect(g);
      this.connectToOutput(g, undefined, 0.22);
      osc1.start(bt);
      osc2.start(bt);
      osc1.stop(bt + 0.032);
      osc2.stop(bt + 0.032);
    });
  }

  public playReloadSound(stage: ReloadSoundStage): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    switch (stage) {
      case 'mag_out': {
        this.metallicClick(t, 3600, 0.25, 0.02);
        this.filteredSlide(t + 0.015, 1100, 480, 0.14, 0.16);
        break;
      }
      case 'mag_drop': {
        // Hollow polymer/metal magazine hitting the floor
        this.hollowThud(t, 240, 0.18, 0.055);
        this.metallicClick(t + 0.005, 1800, 0.14, 0.03);
        this.hollowThud(t + 0.085, 290, 0.09, 0.04);
        break;
      }
      case 'pouch_rustle': {
        this.filteredSlide(t, 2400, 1750, 0.18, 0.11);
        this.filteredSlide(t + 0.06, 1600, 2200, 0.11, 0.08);
        break;
      }
      case 'mag_in': {
        this.filteredSlide(t, 650, 1300, 0.11, 0.14);
        // Solid upward slap + positive lock click
        this.hollowThud(t + 0.075, 135, 0.38, 0.06);
        this.metallicClick(t + 0.085, 4200, 0.34, 0.028);
        break;
      }
      case 'bolt_pull': {
        this.metallicClick(t, 2900, 0.22, 0.022);
        this.filteredSlide(t + 0.01, 2200, 3400, 0.13, 0.16);
        this.metallicClick(t + 0.12, 3700, 0.24, 0.02);
        break;
      }
      case 'bolt_release': {
        // Heavy steel bolt slam + subtle buffer spring ring
        this.hollowThud(t, 195, 0.42, 0.05);
        this.metallicClick(t, 3550, 0.45, 0.035);
        this.metallicClick(t + 0.014, 5100, 0.25, 0.03);
        // Buffer spring twang
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(420, t + 0.008);
        osc.frequency.exponentialRampToValueAtTime(210, t + 0.085);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.08, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
        osc.connect(g);
        this.connectToOutput(g, undefined, 0.18);
        osc.start(t + 0.008);
        osc.stop(t + 0.095);
        break;
      }
      case 'dry_fire': {
        this.metallicClick(t, 4400, 0.32, 0.014);
        this.metallicClick(t + 0.005, 1950, 0.18, 0.012);
        break;
      }
      case 'fire_mode': {
        this.metallicClick(t, 4800, 0.22, 0.012);
        break;
      }
      case 'flashlight': {
        this.metallicClick(t, 5200, 0.24, 0.01);
        break;
      }
      case 'weapon_switch': {
        this.filteredSlide(t, 1400, 900, 0.16, 0.12);
        this.metallicClick(t + 0.09, 2400, 0.14, 0.02);
        break;
      }
      case 'inspect': {
        this.filteredSlide(t, 1700, 1200, 0.14, 0.07);
        break;
      }
    }
  }

  private metallicClick(time: number, freq: number, gainVal: number, dur: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * (0.95 + Math.random() * 0.1), time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.45, time + dur);

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = freq;
    bpf.Q.value = 3.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);

    osc.connect(g);
    src.connect(bpf);
    bpf.connect(g);
    this.connectToOutput(g, undefined, 0.22);

    osc.start(time);
    osc.stop(time + dur + 0.005);
    src.start(time, Math.random() * 0.3, dur + 0.01);
  }

  private hollowThud(time: number, freq: number, gainVal: number, dur: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.35, time + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);
    osc.connect(g);
    this.connectToOutput(g, undefined, 0.2);
    osc.start(time);
    osc.stop(time + dur + 0.01);
  }

  private filteredSlide(time: number, fStart: number, fEnd: number, dur: number, gainVal: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.Q.value = 2.0;
    bpf.frequency.setValueAtTime(fStart, time);
    bpf.frequency.exponentialRampToValueAtTime(Math.max(80, fEnd), time + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + dur * 0.2);
    g.gain.exponentialRampToValueAtTime(0.0008, time + dur);

    src.connect(bpf);
    bpf.connect(g);
    this.connectToOutput(g, undefined, 0.14);
    src.start(time, Math.random() * 0.4, dur + 0.02);
  }

  public playFootstep(surface: SurfaceType, sprinting: boolean, crouching: boolean, spatialPos?: THREE.Vector3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const mult = spatialPos ? 0.72 : crouching ? 0.34 : sprinting ? 1.0 : 0.62;
    const pitch = 0.88 + Math.random() * 0.24;

    // Boot heel thud
    const thud = ctx.createOscillator();
    thud.type = 'sine';
    const base = surface === 'metal' ? 145 : surface === 'wood' ? 130 : 96;
    thud.frequency.setValueAtTime(base * pitch, t);
    thud.frequency.exponentialRampToValueAtTime(34, t + 0.075);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.28 * mult, t);
    thudGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    thud.connect(thudGain);
    this.connectToOutput(thudGain, spatialPos, 0.35);
    thud.start(t);
    thud.stop(t + 0.09);

    // Surface grit / metal plate resonance
    if (surface === 'metal') {
      const m1 = ctx.createOscillator();
      m1.type = 'triangle';
      m1.frequency.setValueAtTime(280 * pitch, t);
      const m2 = ctx.createOscillator();
      m2.type = 'sine';
      m2.frequency.setValueAtTime(515 * pitch, t);
      const mg = ctx.createGain();
      mg.gain.setValueAtTime(0.14 * mult, t);
      mg.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      m1.connect(mg);
      m2.connect(mg);
      this.connectToOutput(mg, spatialPos, 0.45);
      m1.start(t);
      m2.start(t);
      m1.stop(t + 0.14);
      m2.stop(t + 0.14);
    } else {
      const gritSrc = ctx.createBufferSource();
      gritSrc.buffer = this.noiseBuffer;
      const gritFilter = ctx.createBiquadFilter();
      gritFilter.type = 'bandpass';
      gritFilter.frequency.value = (surface === 'asphalt' ? 2100 : 1450) * pitch;
      gritFilter.Q.value = 1.4;
      const gritGain = ctx.createGain();
      gritGain.gain.setValueAtTime(0.14 * mult, t);
      gritGain.gain.exponentialRampToValueAtTime(0.001, t + 0.065);
      gritSrc.connect(gritFilter);
      gritFilter.connect(gritGain);
      this.connectToOutput(gritGain, spatialPos, 0.25);
      gritSrc.start(t, Math.random() * 0.6, 0.08);

      // Rain-soaked asphalt puddle splash layer outdoors
      if (surface === 'asphalt') {
        const splashSrc = ctx.createBufferSource();
        splashSrc.buffer = this.noiseBuffer;
        const splashBpf = ctx.createBiquadFilter();
        splashBpf.type = 'bandpass';
        splashBpf.frequency.setValueAtTime(2400 * pitch, t);
        splashBpf.frequency.exponentialRampToValueAtTime(980, t + 0.095);
        splashBpf.Q.value = 1.1;
        const splashGain = ctx.createGain();
        splashGain.gain.setValueAtTime(0.18 * mult, t);
        splashGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
        splashSrc.connect(splashBpf);
        splashBpf.connect(splashGain);
        this.connectToOutput(splashGain, spatialPos, 0.22);
        splashSrc.start(t, Math.random() * 0.6, 0.125);
      }
    }

    // Promiment tactical Cordura harness rub & bodycam mount micro-creak against chest mic
    if (!spatialPos) {
      const vestGain = crouching ? 0.032 : sprinting ? 0.11 : 0.055;
      this.filteredSlide(t + 0.01, 2600, 1450, 0.075, vestGain);
      if (!crouching && Math.random() < (sprinting ? 0.85 : 0.45)) {
        this.metallicClick(t + 0.025, 1950 + Math.random() * 650, sprinting ? 0.05 : 0.024, 0.007);
      }
    }
  }

  public playImpact(pos: THREE.Vector3, surface: SurfaceType | 'flesh' | 'armor'): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pitch = 0.85 + Math.random() * 0.3;

    if (surface === 'metal') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(3200 * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(1700 * pitch, t + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(g);
      this.connectToOutput(g, pos, 0.5);
      osc.start(t);
      osc.stop(t + 0.19);
    } else if (surface === 'glass') {
      for (let i = 0; i < 4; i++) {
        const gt = t + i * 0.022;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime((4200 + Math.random() * 3800), gt);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14, gt);
        g.gain.exponentialRampToValueAtTime(0.001, gt + 0.09);
        osc.connect(g);
        this.connectToOutput(g, pos, 0.6);
        osc.start(gt);
        osc.stop(gt + 0.1);
      }
    } else if (surface === 'flesh' || surface === 'armor') {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(surface === 'armor' ? 280 : 160, t);
      osc.frequency.exponentialRampToValueAtTime(45, t + 0.075);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.36, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      osc.connect(g);
      this.connectToOutput(g, pos, 0.25);
      osc.start(t);
      osc.stop(t + 0.09);
    } else {
      // Concrete / wood / asphalt bullet chip
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bpf = ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = (surface === 'wood' ? 950 : 1850) * pitch;
      bpf.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      src.connect(bpf);
      bpf.connect(g);
      this.connectToOutput(g, pos, 0.45);
      src.start(t, Math.random() * 0.5, 0.09);
    }
  }

  public playBulletWhiz(pos: THREE.Vector3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.Q.value = 4.2;
    bpf.frequency.setValueAtTime(4400, t);
    bpf.frequency.exponentialRampToValueAtTime(680, t + 0.09);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.36, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.095);

    src.connect(bpf);
    bpf.connect(g);
    this.connectToOutput(g, pos, 0.25);
    src.start(t, Math.random() * 0.4, 0.11);
  }

  public playPlayerHit(armorHit: boolean): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(armorHit ? 190 : 120, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.65, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g);
    g.connect(this.dryGain);
    osc.start(t);
    osc.stop(t + 0.15);

    this.filteredSlide(t, 2800, 750, 0.11, 0.32);
  }

  public playFlashbang(pos: THREE.Vector3, distance: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Massive concussive blast
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(5200, t);
    lpf.frequency.exponentialRampToValueAtTime(220, t + 0.45);
    const g = ctx.createGain();
    g.gain.setValueAtTime(1.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.52);
    src.connect(lpf);
    lpf.connect(g);
    this.connectToOutput(g, pos, 1.2);
    src.start(t, 0, 0.55);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.28);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(1.1, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    sub.connect(sg);
    this.connectToOutput(sg, pos, 0.8);
    sub.start(t);
    sub.stop(t + 0.32);

    // Ear ringing & concussion if player is close
    if (distance < 15) {
      const intensity = THREE.MathUtils.clamp(1 - distance / 15, 0.15, 1);
      this.concussionLevel = Math.max(this.concussionLevel, intensity);

      const ring = ctx.createOscillator();
      ring.type = 'sine';
      ring.frequency.value = 4650;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.08 * intensity, t);
      rg.gain.exponentialRampToValueAtTime(0.0003, t + 3.2 * intensity);
      ring.connect(rg);
      rg.connect(this.masterGain);
      ring.start(t);
      ring.stop(t + 3.3 * intensity);
    }
  }

  public playDoorBreach(pos: THREE.Vector3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Heavy steel roll-up / breach gate metallic rattle + thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(115, t);
    thud.frequency.exponentialRampToValueAtTime(38, t + 0.22);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.55, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    thud.connect(tg);
    this.connectToOutput(tg, pos, 0.8);
    thud.start(t);
    thud.stop(t + 0.27);

    // Metallic clatter burst
    for (let i = 0; i < 3; i++) {
      const ct = t + i * 0.065;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = 260 + i * 95;
      const bpf = ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = 780;
      bpf.Q.value = 3;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.22, ct);
      cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.09);
      osc.connect(bpf);
      bpf.connect(cg);
      this.connectToOutput(cg, pos, 0.8);
      osc.start(ct);
      osc.stop(ct + 0.1);
    }
  }

  public playEnemyDeathThud(pos: THREE.Vector3, headshot: boolean): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (headshot) {
      // Crisp helmet/skull crack
      this.metallicClick(t, 2400, 0.32, 0.022);
    }

    // Body collapse thud 280ms after hit
    const dt = t + 0.28;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(105, dt);
    osc.frequency.exponentialRampToValueAtTime(32, dt + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.45, dt);
    g.gain.exponentialRampToValueAtTime(0.001, dt + 0.16);
    osc.connect(g);
    this.connectToOutput(g, pos, 0.5);
    osc.start(dt);
    osc.stop(dt + 0.18);
  }

  public playRadioChirp(kind: 'friendly' | 'enemy', pos?: THREE.Vector3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (kind === 'friendly') {
      // Tactical Motorola PTT double-chirp + crisp radio static squelch tail through chest mic
      this.metallicClick(t, 2800, 0.14, 0.01);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1320, t);
      osc.frequency.setValueAtTime(1760, t + 0.045);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.135, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.105);
      osc.connect(g);
      g.connect(this.micCompressor);
      osc.start(t);
      osc.stop(t + 0.115);

      this.filteredSlide(t + 0.075, 3100, 2100, 0.075, 0.085);
    } else if (pos) {
      // Distant enemy walkie squelch chirp
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(980, t);
      const bpf = ctx.createBiquadFilter();
      bpf.type = 'bandpass';
      bpf.frequency.value = 1400;
      bpf.Q.value = 4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      osc.connect(bpf);
      bpf.connect(g);
      this.connectToOutput(g, pos, 0.65);
      osc.start(t);
      osc.stop(t + 0.09);
    }
  }

  private playHeartbeat(intensity: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const beat = (time: number, freq: number, vol: number) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, time);
      osc.frequency.exponentialRampToValueAtTime(28, time + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(vol, time);
      g.gain.exponentialRampToValueAtTime(0.0008, time + 0.1);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(time);
      osc.stop(time + 0.11);
    };

    const baseVol = 0.14 * intensity;
    beat(t, 64, baseVol);
    beat(t + 0.15, 56, baseVol * 0.7);
  }

  public playExplosion(pos: THREE.Vector3, distance: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Massive chest-rattling low boom
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115, t);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.55);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(1.6, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.68);
    sub.connect(sg);
    this.connectToOutput(sg, pos, 1.3);
    sub.start(t);
    sub.stop(t + 0.7);

    // Wide roaring fireball blast
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(3800, t);
    lpf.frequency.exponentialRampToValueAtTime(140, t + 1.15);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(1.5, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 1.25);
    src.connect(lpf);
    lpf.connect(bg);
    this.connectToOutput(bg, pos, 1.4);
    src.start(t, 0, 1.3);

    // Flying metallic shrapnel clatter
    for (let i = 0; i < 4; i++) {
      const st = t + 0.12 + i * 0.09;
      this.metallicClick(st, 2100 + Math.random() * 1800, 0.2, 0.04);
    }

    if (distance < 12) {
      this.concussionLevel = Math.max(this.concussionLevel, THREE.MathUtils.clamp(1 - distance / 12, 0.2, 0.9));
    }
  }

  public playSmokeHiss(pos: THREE.Vector3): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Ignition pop
    this.hollowThud(t, 280, 0.4, 0.06);

    // Sustained pressurized smoke hiss (2.3s)
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 3400;
    bpf.Q.value = 0.85;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.14);
    g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    src.connect(bpf);
    bpf.connect(g);
    this.connectToOutput(g, pos, 0.45);
    src.start(t, 0, 2.45);
  }

  /**
   * Authentic Axon-style bodycam piezo activation tones & tactile chest switch clicks
   */
  public playBodycamBeep(kind: 'start' | 'click' | 'sentinel' | 'alert'): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (kind === 'start') {
      // Classic loud Axon-style two-tone REC activation double-beep + mechanical housing latch snap
      this.metallicClick(t, 3600, 0.24, 0.015);
      this.hollowThud(t + 0.01, 160, 0.14, 0.03);
      for (let i = 0; i < 2; i++) {
        const bt = t + 0.04 + i * 0.095;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(i === 0 ? 2350 : 2840, bt);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.15, bt);
        g.gain.exponentialRampToValueAtTime(0.0005, bt + 0.065);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(bt);
        osc.stop(bt + 0.07);
      }
    } else if (kind === 'sentinel') {
      // Subtle active bodycam buffer-save double micro-chirp
      for (let i = 0; i < 2; i++) {
        const bt = t + i * 0.085;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(i === 0 ? 2480 : 2920, bt);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.065, bt);
        g.gain.exponentialRampToValueAtTime(0.0005, bt + 0.04);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(bt);
        osc.stop(bt + 0.045);
      }
    } else if (kind === 'alert') {
      this.metallicClick(t, 3400, 0.18, 0.012);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1920, t + 0.02);
      osc.frequency.setValueAtTime(2460, t + 0.07);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.095, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.13);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + 0.02);
      osc.stop(t + 0.14);
    } else {
      // Tactile housing button / lens bezel detent click right against chest mic
      this.metallicClick(t, 3150, 0.19, 0.011);
    }
  }

  /**
   * Optical autofocus stepper whir + iris aperture click right on bodycam housing
   */
  public playCameraAutoFocus(): void {
    if (!this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFocusMs < 90) return;
    this.lastFocusMs = nowMs;

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1820 + Math.random() * 240, t);
    osc.frequency.exponentialRampToValueAtTime(780, t + 0.032);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.082, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.036);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.04);

    // Subtle iris aperture micro-detent tick
    this.metallicClick(t + 0.014, 3850 + Math.random() * 400, 0.055, 0.006);
  }

  /**
   * Heavy Cordura chest-rig rub, strap squeak & bodycam mount rattle right over microphone
   */
  public playGearRustle(intensity = 0.5): void {
    if (!this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastRustleMs < 130) return;
    this.lastRustleMs = nowMs;

    const ctx = this.ctx;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.2, 1.4);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(1120 + Math.random() * 380, t);
    bpf.frequency.exponentialRampToValueAtTime(480, t + 0.14);
    bpf.Q.value = 1.15;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.145 * amp, t + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.16);

    src.connect(bpf);
    bpf.connect(g);
    g.connect(this.micCompressor);
    src.start(t, Math.random() * 0.8, 0.18);

    // Occasional plastic harness latch / MOLLE buckle click beside the chest mount
    if (amp >= 0.45 && Math.random() < 0.72) {
      this.metallicClick(t + 0.018, 2150 + Math.random() * 650, 0.065 * amp, 0.008);
    }
  }

  /**
   * Physical bump/jolt against the chest-mounted bodycam housing (landing, crouch slam, impact)
   */
  public playChestMountBump(strength = 0.65): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const amp = THREE.MathUtils.clamp(strength, 0.2, 1.3);
    this.hollowThud(t, 118, 0.24 * amp, 0.055);
    this.metallicClick(t + 0.008, 1780 + Math.random() * 420, 0.085 * amp, 0.01);
    this.filteredSlide(t + 0.012, 1900, 950, 0.09, 0.09 * amp);
  }

  /**
   * Single microscopic raindrop striking the plastic Axon bodycam housing outdoors
   */
  private playRainLensTick(): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const f = 3200 + Math.random() * 2600;
    osc.frequency.setValueAtTime(f, t);
    osc.frequency.exponentialRampToValueAtTime(f * 0.42, t + 0.009);

    const g = ctx.createGain();
    const vol = 0.018 + Math.random() * 0.026;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.011);

    osc.connect(g);
    g.connect(this.micCompressor);
    osc.start(t);
    osc.stop(t + 0.013);
  }

  /**
   * Deep rolling atmospheric storm thunder crack & sub-bass cloud rumble
   */
  public playThunder(intensity = 0.85): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const amp = THREE.MathUtils.clamp(intensity, 0.3, 1.2);

    // Distant initial sky bolt crack
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const cBpf = ctx.createBiquadFilter();
    cBpf.type = 'bandpass';
    cBpf.frequency.setValueAtTime(620, t);
    cBpf.frequency.exponentialRampToValueAtTime(140, t + 0.9);
    cBpf.Q.value = 0.85;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.001, t);
    cg.gain.linearRampToValueAtTime(0.24 * amp, t + 0.08);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 1.45);
    crack.connect(cBpf);
    cBpf.connect(cg);
    cg.connect(this.micCompressor);
    crack.start(t, Math.random() * 0.5, 1.6);

    // Long rolling sub-bass cloud-to-ground rumble tail
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    const rLpf = ctx.createBiquadFilter();
    rLpf.type = 'lowpass';
    rLpf.frequency.setValueAtTime(145, t + 0.15);
    rLpf.frequency.linearRampToValueAtTime(52, t + 2.4);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.001, t);
    rg.gain.linearRampToValueAtTime(0.32 * amp, t + 0.35);
    rg.gain.setValueAtTime(0.22 * amp, t + 1.15);
    rg.gain.exponentialRampToValueAtTime(0.0008, t + 3.4);
    rumble.connect(rLpf);
    rLpf.connect(rg);
    rg.connect(this.micCompressor);
    rumble.start(t, Math.random() * 0.4, 2.4);
  }

  /**
   * Crisp steel-on-steel pistol slide rack & recoil-spring release clack
   */
  public playPistolSlide(stage: 'pull' | 'release'): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    if (stage === 'pull') {
      this.metallicClick(t, 3400, 0.2, 0.015);
      this.filteredSlide(t + 0.01, 2500, 4600, 0.12, 0.15);
      this.metallicClick(t + 0.095, 4200, 0.18, 0.014);
    } else {
      // Heavy machined slide battery lockup SLAM!
      this.hollowThud(t, 240, 0.36, 0.04);
      this.metallicClick(t, 4100, 0.42, 0.028);
      this.metallicClick(t + 0.016, 5600, 0.24, 0.022);
    }
  }

  private playFireCrackle(pos: THREE.Vector3, distance: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const atten = THREE.MathUtils.clamp(1 - distance / 16, 0.05, 1);

    // Sharp hot wood ember snap + low flame rumble
    const snap = ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'bandpass';
    hpf.frequency.value = 2600 + Math.random() * 2400;
    hpf.Q.value = 3.5;

    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.18 * atten, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.028);
    snap.connect(hpf);
    hpf.connect(sg);
    this.connectToOutput(sg, pos, 0.3);
    snap.start(t, Math.random() * 0.5, 0.035);
  }

  private playBreath(intensity: number): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.setValueAtTime(660, t);
    bpf.frequency.linearRampToValueAtTime(380, t + 0.34);
    bpf.Q.value = 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(0.088 * intensity, t + 0.11);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.38);

    src.connect(bpf);
    bpf.connect(g);
    g.connect(this.micCompressor);
    src.start(t, Math.random() * 0.6, 0.42);
  }

  /**
   * Tactical PVS-31 helmet night-vision flip detent + image-intensifier tube capacitor whine
   */
  public playNvgToggle(on: boolean): void {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    // Mechanical helmet-shroud detent click & bump
    this.metallicClick(t, on ? 2600 : 1900, 0.32, 0.022);
    this.hollowThud(t + 0.015, 190, 0.2, 0.035);

    // High-voltage phosphor tube power-up whine / power-down discharge
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    if (on) {
      osc.frequency.setValueAtTime(1650, t + 0.02);
      osc.frequency.exponentialRampToValueAtTime(5400, t + 0.26);
      osc.frequency.linearRampToValueAtTime(5150, t + 0.78);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.055, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.85);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + 0.02);
      osc.stop(t + 0.88);
    } else {
      osc.frequency.setValueAtTime(4200, t + 0.01);
      osc.frequency.exponentialRampToValueAtTime(720, t + 0.22);
      g.gain.setValueAtTime(0.04, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.24);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t + 0.01);
      osc.stop(t + 0.26);
    }
  }
}
