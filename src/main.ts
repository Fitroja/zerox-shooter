import './style.css';
import { GameEngine } from './game/GameEngine';
import { GameMode, GamePhase, MapScenario, MatchStats, PlayerHUDState, TimeOfDay, WeaponHUDState } from './types';

const viewport = document.getElementById('viewport')!;
const hudEl = document.getElementById('hud')!;
const menuScreen = document.getElementById('menu-screen')!;
const pauseScreen = document.getElementById('pause-screen')!;
const endScreen = document.getElementById('end-screen')!;

// HUD elements
const hudZone = document.getElementById('hud-zone')!;
const hudCompass = document.getElementById('hud-compass')!;
const hudWave = document.getElementById('hud-wave')!;
const hudContacts = document.getElementById('hud-contacts')!;
const hudKills = document.getElementById('hud-kills')!;
const hudTimestamp = document.getElementById('hud-timestamp')!;
const hudHr = document.getElementById('hud-hr')!;
const hudStance = document.getElementById('hud-stance')!;
const hudHpNum = document.getElementById('hud-hp-num')!;
const hudHpBar = document.getElementById('hud-hp-bar')!;
const hudArmorNum = document.getElementById('hud-armor-num')!;
const hudArmorBar = document.getElementById('hud-armor-bar')!;
const hudReloadBanner = document.getElementById('hud-reload-banner')!;
const hudWeaponName = document.getElementById('hud-weapon-name')!;
const hudWeaponCal = document.getElementById('hud-weapon-cal')!;
const hudAmmo = document.getElementById('hud-ammo')!;
const hudMagCap = document.getElementById('hud-mag-cap')!;
const hudFireMode = document.getElementById('hud-fire-mode')!;
const hudMags = document.getElementById('hud-mags')!;
const hudLight = document.getElementById('hud-light')!;
const hudNvg = document.getElementById('hud-nvg')!;
const hudFb = document.getElementById('hud-fb')!;
const hudSmoke = document.getElementById('hud-smoke')!;
const hudStealth = document.getElementById('hud-stealth')!;
const centerDot = document.getElementById('center-dot')!;
const hitMarker = document.getElementById('hit-marker')!;
const radioFeed = document.getElementById('radio-feed')!;

// End screen elements
const endBadge = document.getElementById('end-badge')!;
const endTitle = document.getElementById('end-title')!;
const endSub = document.getElementById('end-sub')!;
const statWave = document.getElementById('stat-wave')!;
const statKills = document.getElementById('stat-kills')!;
const statHs = document.getElementById('stat-hs')!;
const statAcc = document.getElementById('stat-acc')!;
const statTime = document.getElementById('stat-time')!;
const statGrade = document.getElementById('stat-grade')!;

// Settings inputs
const setSens = document.getElementById('set-sens') as HTMLInputElement;
const setAdsSens = document.getElementById('set-ads-sens') as HTMLInputElement;
const setFov = document.getElementById('set-fov') as HTMLInputElement;
const setFisheye = document.getElementById('set-fisheye') as HTMLInputElement;
const setGrain = document.getElementById('set-grain') as HTMLInputElement;
const setVol = document.getElementById('set-vol') as HTMLInputElement;
const setShadows = document.getElementById('set-shadows') as HTMLInputElement;
const setBloom = document.getElementById('set-bloom') as HTMLInputElement;
const setAdsToggle = document.getElementById('set-ads-toggle') as HTMLInputElement;
const setCrosshair = document.getElementById('set-crosshair') as HTMLInputElement;

const valSens = document.getElementById('val-sens')!;
const valAdsSens = document.getElementById('val-ads-sens')!;
const valFov = document.getElementById('val-fov')!;
const valFisheye = document.getElementById('val-fisheye')!;
const valGrain = document.getElementById('val-grain')!;
const valVol = document.getElementById('val-vol')!;

const btnResume = document.getElementById('btn-resume')!;
const btnRestart = document.getElementById('btn-restart')!;
const btnQuit = document.getElementById('btn-quit')!;
const btnEnvCorridor = document.getElementById('btn-env-corridor')!;
const btnEnvNight = document.getElementById('btn-env-night')!;
const btnEnvDay = document.getElementById('btn-env-day')!;

let currentMode: GameMode = 'raid';
let currentScenario: MapScenario = 'corridor';
let currentTimeOfDay: TimeOfDay = 'night';

function selectEnvironment(scenario: MapScenario, tod: TimeOfDay): void {
  currentScenario = scenario;
  currentTimeOfDay = tod;
  btnEnvCorridor.classList.toggle('active', scenario === 'corridor');
  btnEnvNight.classList.toggle('active', scenario === 'compound' && tod === 'night');
  btnEnvDay.classList.toggle('active', scenario === 'compound' && tod === 'day');
  engine.setScenarioAndTime(scenario, tod);
}
let latestStats: MatchStats = {
  wave: 1,
  enemiesRemaining: 0,
  enemiesKilled: 0,
  headshots: 0,
  shotsFired: 0,
  shotsHit: 0,
  elapsedSeconds: 0,
};
let settingsOpenedFromMenu = false;

const hudCache: Record<string, string> = {};
function setTextCached(key: string, el: HTMLElement, value: string): void {
  if (hudCache[key] !== value) {
    hudCache[key] = value;
    el.textContent = value;
  }
}
function setClassCached(key: string, el: HTMLElement, value: string): void {
  if (hudCache[key] !== value) {
    hudCache[key] = value;
    el.className = value;
  }
}
function setWidthCached(key: string, el: HTMLElement, value: string): void {
  if (hudCache[key] !== value) {
    hudCache[key] = value;
    el.style.width = value;
  }
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatLiveTimestamp(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = currentTimeOfDay === 'day' ? '13' : '01';
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
}

function pushRadioMessage(text: string): void {
  const msg = document.createElement('div');
  msg.className = 'radio-msg';
  msg.textContent = text;
  radioFeed.appendChild(msg);
  while (radioFeed.children.length > 3) {
    radioFeed.removeChild(radioFeed.firstChild!);
  }
  setTimeout(() => {
    msg.remove();
  }, 6200);
}

const engine = new GameEngine(viewport, {
  onPhaseChange: (phase: GamePhase) => {
    menuScreen.classList.toggle('hidden', phase !== 'menu');
    hudEl.classList.toggle('hidden', phase !== 'playing');
    pauseScreen.classList.toggle('hidden', phase !== 'paused');
    endScreen.classList.toggle('hidden', phase !== 'kia' && phase !== 'victory');

    if (phase === 'playing') {
      settingsOpenedFromMenu = false;
      btnRestart.classList.remove('hidden');
      btnQuit.classList.remove('hidden');
      btnResume.textContent = 'RESUME OPERATION';
    }

    if (phase === 'kia' || phase === 'victory') {
      const isWin = phase === 'victory';
      endBadge.textContent = isWin ? 'SECTOR SECURED' : 'SIGNAL LOST';
      endBadge.classList.toggle('win', isWin);
      endTitle.textContent = isWin ? 'OPERATION COMPLETE // ALL CLEAR' : 'OPERATOR DOWN // FEED TERMINATED';
      endSub.textContent = isWin
        ? 'Hostile presence neutralized across logistics depot. Bodycam telemetry archived.'
        : 'Operator vitals critical. Automated bodycam telemetry uploaded to tactical command.';

      const acc = latestStats.shotsFired > 0 ? Math.round((latestStats.shotsHit / latestStats.shotsFired) * 100) : 0;
      const hsRatio = latestStats.enemiesKilled > 0 ? latestStats.headshots / latestStats.enemiesKilled : 0;

      statWave.textContent = String(latestStats.wave);
      statKills.textContent = String(latestStats.enemiesKilled);
      statHs.textContent = String(latestStats.headshots);
      statAcc.textContent = `${acc}%`;
      statTime.textContent = formatClock(latestStats.elapsedSeconds);

      let grade = 'C';
      if (isWin) {
        if (acc >= 45 && latestStats.elapsedSeconds < 140 && hsRatio >= 0.35) grade = 'S';
        else if (acc >= 30 && latestStats.elapsedSeconds < 210) grade = 'A';
        else grade = 'B';
      } else {
        if (latestStats.enemiesKilled >= 15) grade = 'A';
        else if (latestStats.enemiesKilled >= 7) grade = 'B';
      }
      statGrade.textContent = grade;
    }
  },
  onHUDUpdate: (player: PlayerHUDState, weapon: WeaponHUDState, stats: MatchStats, hitType) => {
    latestStats = stats;

    setTextCached('zone', hudZone, player.zoneName);
    setTextCached('compass', hudCompass, `${player.bearingDir} ${String(player.bearingDeg).padStart(3, '0')}°`);
    setTextCached('wave', hudWave, `WAVE ${String(stats.wave).padStart(2, '0')}`);
    setTextCached('contacts', hudContacts, `CONTACTS: ${String(stats.enemiesRemaining).padStart(2, '0')}`);
    setTextCached('kills', hudKills, `KIA: ${String(stats.enemiesKilled).padStart(2, '0')}`);
    setTextCached('ts', hudTimestamp, formatLiveTimestamp());

    setTextCached('hr', hudHr, `${player.heartRate} BPM`);
    setClassCached('hrC', hudHr, player.heartRate >= 135 ? 'hr-val high' : 'hr-val');
    setTextCached('stance', hudStance, `${player.stance} // ${player.lean === 'CTR' ? 'CTR' : 'LEAN-' + player.lean}`);

    setTextCached('hpN', hudHpNum, `${player.health}%`);
    setWidthCached('hpW', hudHpBar, `${player.health}%`);
    setClassCached('hpC', hudHpBar, player.health <= 35 ? 'bar-fill hp low' : 'bar-fill hp');

    setTextCached('armN', hudArmorNum, `${player.armor}%`);
    setWidthCached('armW', hudArmorBar, `${player.armor}%`);

    setTextCached('wName', hudWeaponName, weapon.name);
    setTextCached('wCal', hudWeaponCal, weapon.caliber);
    setTextCached('ammo', hudAmmo, String(weapon.ammoInMag).padStart(2, '0'));
    setClassCached('ammoC', hudAmmo, weapon.ammoInMag <= Math.ceil(weapon.magSize * 0.25) ? 'ammo-count low' : 'ammo-count');
    setTextCached('magCap', hudMagCap, `/ ${weapon.magSize}`);
    setTextCached('fireMode', hudFireMode, weapon.fireMode);
    setTextCached('mags', hudMags, `MAGS [${weapon.reserveMags}]`);

    setTextCached('light', hudLight, `[F] LIGHT ${weapon.flashlightOn ? 'ON' : 'OFF'}`);
    setClassCached('lightC', hudLight, weapon.flashlightOn ? 'gear-pill on' : 'gear-pill');
    setTextCached('nvg', hudNvg, `[N] NVG ${player.nvgOn ? 'ON' : 'OFF'}`);
    setClassCached('nvgC', hudNvg, player.nvgOn ? 'gear-pill nvg-on' : 'gear-pill');
    setTextCached('fb', hudFb, `[G] STUN x${weapon.flashbangs}`);
    setClassCached('fbC', hudFb, weapon.flashbangs > 0 ? 'gear-pill on' : 'gear-pill');
    setTextCached('smoke', hudSmoke, `[X] SMOKE x${weapon.smokeGrenades}`);
    setClassCached('smokeC', hudSmoke, weapon.smokeGrenades > 0 ? 'gear-pill on' : 'gear-pill');

    setTextCached('stealth', hudStealth, `STEALTH // ${player.stealthStatus}`);
    setClassCached('stealthC', hudStealth, `stealth-pill ${player.stealthStatus.toLowerCase()}-mode`);

    if (weapon.reloading) {
      setClassCached('relC', hudReloadBanner, 'reload-banner');
      setTextCached('rel', hudReloadBanner, `RELOAD // ${weapon.reloadStage}`);
    } else if (weapon.boltLocked) {
      setClassCached('relC', hudReloadBanner, 'reload-banner');
      setTextCached('rel', hudReloadBanner, 'BOLT LOCKED // PRESS [R]');
    } else {
      setClassCached('relC', hudReloadBanner, 'reload-banner hidden');
    }

    setClassCached('hitC', hitMarker, hitType !== 'none' ? `hit-marker active-${hitType}` : 'hit-marker');
  },
  onRadioFeed: (text: string) => {
    pushRadioMessage(text);
  },
});

function syncSettingsFromUI(): void {
  const next = {
    sensitivity: parseFloat(setSens.value),
    adsSensitivity: parseFloat(setAdsSens.value),
    fov: parseFloat(setFov.value),
    fisheye: parseFloat(setFisheye.value),
    grain: parseFloat(setGrain.value),
    masterVolume: parseFloat(setVol.value),
    shadows: setShadows.checked,
    bloom: setBloom.checked,
    adsToggle: setAdsToggle.checked,
    showCrosshairHint: setCrosshair.checked,
  };

  valSens.textContent = next.sensitivity.toFixed(2);
  valAdsSens.textContent = next.adsSensitivity.toFixed(2);
  valFov.textContent = `${Math.round(next.fov)}°`;
  valFisheye.textContent = next.fisheye.toFixed(2);
  valGrain.textContent = next.grain.toFixed(3);
  valVol.textContent = `${Math.round(next.masterVolume * 100)}%`;

  centerDot.classList.toggle('hidden', !next.showCrosshairHint);
  engine.applySettings(next);
}

[setSens, setAdsSens, setFov, setFisheye, setGrain, setVol, setShadows, setBloom, setAdsToggle, setCrosshair].forEach((el) => {
  el.addEventListener('input', syncSettingsFromUI);
  el.addEventListener('change', syncSettingsFromUI);
});

btnEnvCorridor.addEventListener('click', () => selectEnvironment('corridor', 'night'));
btnEnvNight.addEventListener('click', () => selectEnvironment('compound', 'night'));
btnEnvDay.addEventListener('click', () => selectEnvironment('compound', 'day'));

document.getElementById('btn-play-raid')!.addEventListener('click', () => {
  currentMode = 'raid';
  radioFeed.innerHTML = '';
  engine.startGame('raid', currentTimeOfDay, currentScenario);
});

document.getElementById('btn-play-sweep')!.addEventListener('click', () => {
  currentMode = 'sweep';
  radioFeed.innerHTML = '';
  engine.startGame('sweep', currentTimeOfDay, currentScenario);
});

document.getElementById('btn-open-settings-menu')!.addEventListener('click', () => {
  settingsOpenedFromMenu = true;
  menuScreen.classList.add('hidden');
  pauseScreen.classList.remove('hidden');
  btnRestart.classList.add('hidden');
  btnQuit.classList.add('hidden');
  btnResume.textContent = 'BACK TO TERMINAL';
});

btnResume.addEventListener('click', () => {
  if (settingsOpenedFromMenu) {
    settingsOpenedFromMenu = false;
    pauseScreen.classList.add('hidden');
    menuScreen.classList.remove('hidden');
  } else {
    engine.resumeGame();
  }
});

btnRestart.addEventListener('click', () => {
  radioFeed.innerHTML = '';
  engine.startGame(currentMode, currentTimeOfDay, currentScenario);
});

btnQuit.addEventListener('click', () => {
  radioFeed.innerHTML = '';
  engine.returnToMenu();
});

document.getElementById('btn-end-retry')!.addEventListener('click', () => {
  radioFeed.innerHTML = '';
  engine.startGame(currentMode, currentTimeOfDay, currentScenario);
});

document.getElementById('btn-end-menu')!.addEventListener('click', () => {
  radioFeed.innerHTML = '';
  engine.returnToMenu();
});

syncSettingsFromUI();
