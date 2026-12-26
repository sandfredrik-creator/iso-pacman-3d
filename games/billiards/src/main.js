// ISO BILLIARDS 3D — Main Game Controller, Pull-Back Cue Input, Spin Control & Cabinet Integration

import { initCabinetBridge, notifyMuteSync, returnToArcade } from '../../../shared/bridge/cabinetBridge.js';
import { GamepadPoller } from '../../../shared/input/gamepadAdapter.js';
import { BALL_SPECS, FOOT_SPOT_X, HEAD_SPOT_X } from './constants.js';
import { BilliardsPhysics } from './physics.js';
import { EightBallRules } from './rules.js';
import { BilliardsAudio } from './audio.js';
import { BilliardsRenderer } from './renderer.js';
import { computeAiShot } from './ai.js';

const HISCORE_KEY = 'iso_billiards_hiscore_v1';

function readHiScore() {
  try {
    const v = parseInt(localStorage.getItem(HISCORE_KEY) || '0', 10);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  } catch {
    return 0;
  }
}

function saveHiScore(val) {
  try {
    localStorage.setItem(HISCORE_KEY, String(Math.max(0, Math.floor(val))));
  } catch {
    // ignore storage errors
  }
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

class BilliardsGame {
  constructor() {
    const params = new URLSearchParams(window.location.search);
    this.isDemo = params.get('demo') === '1';
    const paramMode = params.get('mode');
    this.selectedMode = paramMode === '2p' ? '2p' : 'ai';

    this.canvas = document.getElementById('game-canvas');
    this.physics = new BilliardsPhysics();
    this.rules = new EightBallRules(this.selectedMode);
    this.audio = new BilliardsAudio();
    this.renderer = new BilliardsRenderer(this.canvas);
    this.gamepad = new GamepadPoller();

    // Cabinet bridge (handles CRT toggle, build stamp, portal messages)
    this.bridge = initCabinetBridge();

    // Detect touch / iPad capability (works even in iPadOS Safari Desktop mode!)
    this.isTouchMode = Boolean(
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
      window.matchMedia?.('(pointer: coarse)')?.matches ||
      window.matchMedia?.('(any-pointer: coarse)')?.matches
    );
    document.body.classList.toggle('touch-mode', this.isTouchMode);

    // High-level game state: 'title' | 'aim' | 'ball_in_hand' | 'simulating' | 'ai_thinking' | 'gameover' | 'paused'
    this.state = 'title';
    this.stateBeforePause = 'aim';
    this.hiScore = readHiScore();

    // Aiming & unified stroke power state
    this.cueAngle = 0; // radians in XZ plane (0 = +X toward rack)
    this.pullback = 0; // 0..1

    // PC Mouse / Keyboard / Gamepad hold-to-charge state (Option 1)
    this.mouseCharging = false;
    this.mouseChargePointerId = null;
    this.keys = new Set();
    this.keyCharging = false;
    this.chargeDir = 1;

    // Touch / iPad table aim & vertical cue power bar state (Option 2)
    this.touchAimPointerId = null;
    this.touchAimLastAngle = 0;
    this.touchAimStartScreen = null;
    this.touchAimStartTime = 0;
    this.touchAimMoved = false;

    this.sliderPulling = false;
    this.sliderPointerId = null;
    this.sliderStartY = 0;
    this.sliderTrackSpan = 170;

    // 3D Camera Orbit, Tilt, Pan & Multi-Touch Pinch state
    this.orbitMode = false;
    this.camDragPointerId = null;
    this.camDragLast = null;
    this.camDragMode = 'orbit'; // 'orbit' | 'pan'
    this.activeTouches = new Map();
    this.pinchActive = false;
    this.pinchPrevDist = 0;
    this.pinchPrevMid = null;

    // Spin widget state (normalized -1..1 inside unit circle)
    this.spinX = 0;
    this.spinY = 0;
    this.spinDragging = false;
    this.spinPointerId = null;

    // Ball-in-hand state
    this.bihValid = true;
    this.bihTouchPointerId = null;

    // AI choreographed shot animation state
    this.aiPlan = null;
    this.aiPhase = 'idle'; // 'align' | 'pull' | 'release'
    this.aiTimer = 0;

    // Toast / callout timer
    this.bannerTimer = 0;
    this.simSettleTimer = 0;
    this.demoResetTimer = 0;

    this._cacheDom();
    this._bindEvents();
    this._syncModeButtons();
    this._syncServiceButtons();
    this._updateSpinWidgetUi();
    this._updatePowerUi();
    this._syncHud();

    // If launched via portal idle attract demo, run live AI exhibition right away
    if (this.isDemo) {
      this._startMatch('ai', true);
    }

    this.lastTime = performance.now();
    this._tick = this._tick.bind(this);
    requestAnimationFrame(this._tick);
  }

  _setTouchMode(enabled) {
    const next = Boolean(enabled);
    if (this.isTouchMode === next) return;
    this.isTouchMode = next;
    document.body.classList.toggle('touch-mode', next);
    this._updateSpinWidgetUi();
    this._syncHud();
  }

  _setOrbitMode(enabled) {
    this.orbitMode = Boolean(enabled);
    document.body.classList.toggle('orbit-mode', this.orbitMode);
    if (!this.orbitMode) {
      document.body.classList.remove('orbit-dragging');
      if (this.camDragPointerId !== null) {
        this.camDragPointerId = null;
        this.camDragLast = null;
      }
    } else {
      this._cancelPull();
    }
    this._syncCameraUi();
  }

  _syncCameraUi() {
    if (this.el.btnCam) {
      this.el.btnCam.textContent = `CAM ${this.renderer.getCameraModeName()}`;
    }
    if (this.el.btnOrbit) {
      this.el.btnOrbit.classList.toggle('active', this.orbitMode);
    }
    if (this.el.btnCamReset) {
      this.el.btnCamReset.textContent = `${this.renderer.getZoomPercent()}%`;
    }
    if (this.el.btnOrbitDone) {
      const showPill = this.orbitMode && this.state !== 'title' && this.state !== 'gameover' && !this.isDemo;
      this.el.btnOrbitDone.classList.toggle('hidden', !showPill);
    }
  }

  _cacheDom() {
    this.el = {
      overlayTitle: document.getElementById('overlay-title'),
      overlayPause: document.getElementById('overlay-pause'),
      overlayOver: document.getElementById('overlay-gameover'),
      btnModeAi: document.getElementById('btn-mode-ai'),
      btnMode2p: document.getElementById('btn-mode-2p'),
      btnStart: document.getElementById('btn-start'),
      attractHint: document.getElementById('attract-hint'),
      btnResume: document.getElementById('btn-resume'),
      btnRestartPause: document.getElementById('btn-restart-pause'),
      btnPauseMenu: document.getElementById('btn-pause-menu'),
      btnPlayAgain: document.getElementById('btn-play-again'),
      btnGoMenu: document.getElementById('btn-go-menu'),
      btnArcade: document.getElementById('btn-arcade'),
      btnCam: document.getElementById('btn-cam'),
      btnOrbit: document.getElementById('btn-orbit'),
      btnZoomIn: document.getElementById('btn-zoom-in'),
      btnZoomOut: document.getElementById('btn-zoom-out'),
      btnCamReset: document.getElementById('btn-cam-reset'),
      btnOrbitDone: document.getElementById('btn-orbit-done'),
      btnMute: document.getElementById('btn-mute'),
      btnPause: document.getElementById('btn-pause'),
      gamepadBadge: document.getElementById('gamepad-badge'),

      p1Card: document.getElementById('hud-p1'),
      p2Card: document.getElementById('hud-p2'),
      p1Name: document.getElementById('p1-name'),
      p2Name: document.getElementById('p2-name'),
      p1Group: document.getElementById('p1-group'),
      p2Group: document.getElementById('p2-group'),
      p1Tray: document.getElementById('p1-tray'),
      p2Tray: document.getElementById('p2-tray'),
      hudStatus: document.getElementById('hud-status'),

      powerWrap: document.getElementById('power-gauge'),
      powerFill: document.getElementById('power-fill'),
      powerPct: document.getElementById('power-pct'),

      touchCueBar: document.getElementById('touch-cue-bar'),
      touchCueTrack: document.getElementById('touch-cue-track'),
      touchCueFill: document.getElementById('touch-cue-fill'),
      touchCueHandle: document.getElementById('touch-cue-handle'),
      touchCuePct: document.getElementById('touch-cue-pct'),
      touchCueFoot: document.getElementById('touch-cue-foot'),
      btnPlaceCue: document.getElementById('btn-place-cue'),

      spinPad: document.getElementById('spin-ball'),
      spinDot: document.getElementById('spin-dot'),
      spinLabel: document.getElementById('spin-label'),
      btnSpinReset: document.getElementById('btn-spin-reset'),

      tableBanner: document.getElementById('table-banner'),
      goTitle: document.getElementById('go-title'),
      goReason: document.getElementById('go-reason'),
      goScore: document.getElementById('go-score'),
      goHigh: document.getElementById('go-high'),
    };
  }

  _bindEvents() {
    window.addEventListener('resize', () => this.renderer.resize());

    // Mode toggles on Title overlay
    this.el.btnModeAi?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playChalk();
      this.selectedMode = 'ai';
      this._syncModeButtons();
    });
    this.el.btnMode2p?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playChalk();
      this.selectedMode = '2p';
      this._syncModeButtons();
    });
    this.el.btnStart?.addEventListener('click', () => {
      this.audio.unlock();
      this._startMatch(this.selectedMode, false);
    });

    // Pause & Game Over buttons
    this.el.btnResume?.addEventListener('click', () => this._togglePause(false));
    this.el.btnRestartPause?.addEventListener('click', () => this._startMatch(this.rules.mode, false));
    this.el.btnPauseMenu?.addEventListener('click', () => this._returnToTitle());
    this.el.btnPlayAgain?.addEventListener('click', () => this._startMatch(this.rules.mode, false));
    this.el.btnGoMenu?.addEventListener('click', () => this._returnToTitle());

    // Cabinet service strip & 3D Camera toolbar
    this.el.btnArcade?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      returnToArcade();
    });
    this.el.btnCam?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.renderer.cycleCamera();
      this._setOrbitMode(false);
      this._syncCameraUi();
    });
    this.el.btnOrbit?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this._setOrbitMode(!this.orbitMode);
    });
    this.el.btnOrbitDone?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      this._setOrbitMode(false);
    });
    this.el.btnZoomIn?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.renderer.zoomBy(1.22);
      this._syncCameraUi();
    });
    this.el.btnZoomOut?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.renderer.zoomBy(1 / 1.22);
      this._syncCameraUi();
    });
    this.el.btnCamReset?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      this.renderer.resetCamera();
      this._setOrbitMode(false);
      this._syncCameraUi();
    });
    this.el.btnMute?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      const muted = this.audio.toggleMute();
      notifyMuteSync(muted);
      this._syncServiceButtons();
    });
    this.el.btnPause?.addEventListener('click', (e) => {
      e.currentTarget.blur();
      if (this.state !== 'title' && this.state !== 'gameover') {
        this._togglePause();
      }
    });

    // Safe pointer capture helpers (Safari/iPadOS & synthetic events throw NotFoundError on inactive pointerIds)
    const safeCapture = (el, pointerId) => {
      try { el?.setPointerCapture?.(pointerId); } catch { /* ignore */ }
    };
    const safeRelease = (el, pointerId) => {
      try {
        if (el?.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
      } catch { /* ignore */ }
    };

    // === MOUSE WHEEL / TRACKPAD PINCH ZOOM ===
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.isDemo) return;
      const factor = Math.exp(-e.deltaY * 0.0014);
      this.renderer.zoomBy(factor);
      this._syncCameraUi();
    }, { passive: false });

    // === POINTER CONTROLS ON TABLE CANVAS ===
    // PC Mouse: move to aim, HOLD left click to charge & release to shoot; RIGHT/MIDDLE drag orbits 3D camera (Shift+drag pans)
    // Touch / iPad: 1-finger drag aims smoothly; 2-finger pinch zooms + drags 3D orbit/tilt; ORBIT button enables 1-finger orbit
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.mouseCharging || this.sliderPulling) {
        this._cancelPull();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlock();
      if (this.isDemo) {
        returnToArcade();
        return;
      }

      const isTouchPointer = e.pointerType === 'touch' || e.pointerType === 'pen';
      if (isTouchPointer) {
        this._setTouchMode(true);
        this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

        // 2-Finger Multi-Touch: immediately enter pinch-zoom + 3D orbit/tilt without disturbing aim!
        if (this.activeTouches.size >= 2) {
          this.touchAimPointerId = null;
          this.touchAimStartScreen = null;
          this.bihTouchPointerId = null;
          this.camDragPointerId = null;
          this.camDragLast = null;
          const pts = [...this.activeTouches.values()];
          this.pinchActive = true;
          this.pinchPrevDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          this.pinchPrevMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          return;
        }
      }

      // Right-click while charging cancels shot cleanly; otherwise Right/Middle drag orbits 3D camera!
      if (e.button === 2 && (this.mouseCharging || this.sliderPulling)) {
        this._cancelPull();
        return;
      }

      const startCamDrag =
        (!isTouchPointer && (e.button === 2 || e.button === 1)) ||
        (this.orbitMode && (isTouchPointer || e.button === 0));

      if (startCamDrag) {
        this.camDragPointerId = e.pointerId;
        this.camDragLast = { x: e.clientX, y: e.clientY };
        this.camDragMode = e.shiftKey ? 'pan' : 'orbit';
        document.body.classList.add('orbit-dragging');
        safeCapture(this.canvas, e.pointerId);
        return;
      }

      if (e.button !== 0 && !isTouchPointer) return;

      const world = this.renderer.screenToTable(e.clientX, e.clientY);
      if (!world) return;

      // BALL-IN-HAND PLACEMENT
      if (this.state === 'ball_in_hand' && !this.rules.isAiTurn()) {
        const spot = this.physics.findNearestValidCueSpot(world.x, world.z, this.rules.behindHeadString);
        this.physics.placeCueBall(spot.x, spot.z);
        this.bihValid = spot.valid;

        if (isTouchPointer) {
          // On iPad/touch: dragging positions cue ball smoothly; tap "SET CUE BALL" button to confirm
          this.bihTouchPointerId = e.pointerId;
          safeCapture(this.canvas, e.pointerId);
        } else if (spot.valid) {
          this._confirmBallInHand();
        }
        return;
      }

      if (this.state !== 'aim' || this.rules.isAiTurn()) return;

      if (isTouchPointer) {
        // Touch / iPad: drag anywhere on the felt to rotate aim smoothly without accidental shots
        const cue = this.physics.getCueBall();
        if (!cue || cue.pocketed) return;
        this.touchAimPointerId = e.pointerId;
        this.touchAimLastAngle = Math.atan2(world.z - cue.z, world.x - cue.x);
        this.touchAimStartScreen = { x: e.clientX, y: e.clientY };
        this.touchAimStartTime = performance.now();
        this.touchAimMoved = false;
        safeCapture(this.canvas, e.pointerId);
      } else {
        // PC Mouse: Hold Left Click to lock aim & smoothly charge shot power!
        this.mouseCharging = true;
        this.mouseChargePointerId = e.pointerId;
        this.chargeDir = 1;
        this.pullback = 0.05;
        safeCapture(this.canvas, e.pointerId);
        this._updatePowerUi();
      }
    });

    // === TOUCH / IPAD VERTICAL CUE POWER BAR (LEFT EDGE — OPTION 2) ===
    const cueBarTarget = this.el.touchCueBar;
    const updateSliderPower = (clientY) => {
      const pullPx = clientY - this.sliderStartY;
      this.pullback = Math.max(0, Math.min(1, pullPx / Math.max(90, this.sliderTrackSpan)));
      this._updatePowerUi();
    };

    cueBarTarget?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      if (this.isDemo || this.state !== 'aim' || this.rules.isAiTurn()) return;
      if (this.orbitMode) this._setOrbitMode(false);
      const rect = (this.el.touchCueTrack || cueBarTarget).getBoundingClientRect();
      this.sliderPulling = true;
      this.sliderPointerId = e.pointerId;
      // Anchor smoothly where thumb grabs the handle (clamped to upper 32% so pulling downward always reaches 100%)
      this.sliderStartY = Math.min(e.clientY, rect.top + rect.height * 0.32);
      this.sliderTrackSpan = Math.max(100, (rect.bottom - 12) - this.sliderStartY);
      safeCapture(cueBarTarget, e.pointerId);
      updateSliderPower(e.clientY);
    });

    // === BALL-IN-HAND CONFIRM BUTTON (TOUCH / IPAD) ===
    this.el.btnPlaceCue?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      if (this.state === 'ball_in_hand' && !this.rules.isAiTurn() && this.bihValid) {
        this._confirmBallInHand();
      }
    });

    // === INTERACTIVE CUE-BALL SPIN (ENGLISH / FOLLOW / DRAW) WIDGET ===
    const updateSpinFromPointer = (clientX, clientY, playTick = false) => {
      if (!this.el.spinPad) return;
      const rect = this.el.spinPad.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.36;
      let sx = (clientX - cx) / maxR;
      let sy = -(clientY - cy) / maxR; // up on screen = +topspin (follow)
      const mag = Math.hypot(sx, sy);
      if (mag > 1) {
        sx /= mag;
        sy /= mag;
      }
      if (mag < 0.09) {
        sx = 0;
        sy = 0;
      }
      this.spinX = sx;
      this.spinY = sy;
      this._updateSpinWidgetUi();
      if (playTick) this.audio.playChalk();
    };

    this.el.spinPad?.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      if (this.state !== 'aim' || this.rules.isAiTurn()) return;
      this.spinDragging = true;
      this.spinPointerId = e.pointerId;
      safeCapture(this.el.spinPad, e.pointerId);
      updateSpinFromPointer(e.clientX, e.clientY, true);
    });

    this.el.btnSpinReset?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur();
      this._resetSpin();
      this.audio.playChalk();
    });

    // === WINDOW-LEVEL POINTER TRACKING (Reliable release even when finger/cursor leaves element bounds!) ===
    window.addEventListener('pointermove', (e) => {
      if (this.isDemo) return;

      // Update active touch map & handle 2-finger pinch-zoom + 3D orbit/tilt
      if (this.activeTouches.has(e.pointerId)) {
        this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pinchActive && this.activeTouches.size >= 2) {
          const pts = [...this.activeTouches.values()];
          const curDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const curMid = { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 };
          if (this.pinchPrevDist > 12 && curDist > 12) {
            this.renderer.zoomBy(curDist / this.pinchPrevDist);
          }
          if (this.pinchPrevMid) {
            const dx = curMid.x - this.pinchPrevMid.x;
            const dy = curMid.y - this.pinchPrevMid.y;
            this.renderer.orbitBy(-dx * 0.0068, dy * 0.0058);
          }
          this.pinchPrevDist = curDist;
          this.pinchPrevMid = curMid;
          this._syncCameraUi();
          return;
        }
      }

      // Active 3D Camera Orbit / Pan drag (Right/Middle mouse drag or 1-finger ORBIT mode)
      if (this.camDragPointerId !== null && e.pointerId === this.camDragPointerId && this.camDragLast) {
        const dx = e.clientX - this.camDragLast.x;
        const dy = e.clientY - this.camDragLast.y;
        this.camDragLast = { x: e.clientX, y: e.clientY };
        if (this.camDragMode === 'pan' || e.shiftKey) {
          this.renderer.panByScreen(dx, dy);
        } else {
          this.renderer.orbitBy(-dx * 0.0068, dy * 0.0058);
        }
        this._syncCameraUi();
        return;
      }

      if (this.sliderPulling && e.pointerId === this.sliderPointerId) {
        updateSliderPower(e.clientY);
        return;
      }

      if (this.spinDragging && e.pointerId === this.spinPointerId) {
        updateSpinFromPointer(e.clientX, e.clientY, false);
        return;
      }

      const world = this.renderer.screenToTable(e.clientX, e.clientY);
      if (!world) return;

      if (this.state === 'ball_in_hand' && !this.rules.isAiTurn()) {
        if (e.pointerType === 'mouse' || e.pointerId === this.bihTouchPointerId) {
          const spot = this.physics.findNearestValidCueSpot(world.x, world.z, this.rules.behindHeadString);
          this.physics.placeCueBall(spot.x, spot.z);
          this.bihValid = spot.valid;
        }
        return;
      }

      if (this.state !== 'aim' || this.rules.isAiTurn()) return;

      if (e.pointerId === this.touchAimPointerId) {
        const cue = this.physics.getCueBall();
        if (!cue || cue.pocketed) return;
        if (this.touchAimStartScreen) {
          const movedPx = Math.hypot(e.clientX - this.touchAimStartScreen.x, e.clientY - this.touchAimStartScreen.y);
          if (movedPx > 8) this.touchAimMoved = true;
        }
        const curAngle = Math.atan2(world.z - cue.z, world.x - cue.x);
        const rawDelta = normalizeAngle(curAngle - this.touchAimLastAngle);
        this.touchAimLastAngle = curAngle;
        // Gentle automatic fine-aim damping during slow finger adjustments on iPad
        const damp = Math.abs(rawDelta) < 0.018 ? 0.56 : 1.0;
        this.cueAngle = normalizeAngle(this.cueAngle + rawDelta * damp);
      } else if (e.pointerType === 'mouse' && !this.mouseCharging && !this.sliderPulling && !this.orbitMode) {
        if (e.shiftKey) {
          const cue = this.physics.getCueBall();
          const targetAng = Math.atan2(world.z - cue.z, world.x - cue.x);
          const diff = normalizeAngle(targetAng - this.cueAngle);
          this.cueAngle = normalizeAngle(this.cueAngle + diff * 0.14);
        } else {
          this._aimTowardWorld(world.x, world.z);
        }
      }
    });

    const handleGlobalPointerUp = (e) => {
      if (this.activeTouches.has(e.pointerId)) {
        this.activeTouches.delete(e.pointerId);
        if (this.pinchActive && this.activeTouches.size < 2) {
          this.pinchActive = false;
          this.pinchPrevDist = 0;
          this.pinchPrevMid = null;
        }
      }

      if (this.camDragPointerId !== null && e.pointerId === this.camDragPointerId) {
        safeRelease(this.canvas, e.pointerId);
        this.camDragPointerId = null;
        this.camDragLast = null;
        document.body.classList.remove('orbit-dragging');
        return;
      }

      if (this.sliderPulling && e.pointerId === this.sliderPointerId) {
        safeRelease(cueBarTarget, e.pointerId);
        const power = this.pullback;
        this.sliderPulling = false;
        this.sliderPointerId = null;
        this.pullback = 0;
        this._updatePowerUi();

        // Sliding back into the top < 6% zone cancels cleanly without shooting
        if (power >= 0.06 && this.state === 'aim' && !this.rules.isAiTurn()) {
          this._executeShot(this.cueAngle, power, this.spinX, this.spinY);
        }
        return;
      }

      if (this.spinDragging && e.pointerId === this.spinPointerId) {
        safeRelease(this.el.spinPad, e.pointerId);
        this.spinDragging = false;
        this.spinPointerId = null;
        return;
      }

      if (e.pointerId === this.bihTouchPointerId) {
        safeRelease(this.canvas, e.pointerId);
        this.bihTouchPointerId = null;
        return;
      }

      if (e.pointerId === this.touchAimPointerId) {
        safeRelease(this.canvas, e.pointerId);
        const wasQuickTap = !this.touchAimMoved && (performance.now() - this.touchAimStartTime) < 260;
        this.touchAimPointerId = null;
        this.touchAimStartScreen = null;
        if (wasQuickTap && this.state === 'aim' && !this.rules.isAiTurn()) {
          const world = this.renderer.screenToTable(e.clientX, e.clientY);
          if (world) this._aimTowardWorld(world.x, world.z);
        }
        return;
      }

      if (this.mouseCharging && e.pointerId === this.mouseChargePointerId) {
        safeRelease(this.canvas, e.pointerId);
        const power = this.pullback;
        this.mouseCharging = false;
        this.mouseChargePointerId = null;
        this.pullback = 0;
        this._updatePowerUi();

        if (power >= 0.04 && this.state === 'aim' && !this.rules.isAiTurn()) {
          this._executeShot(this.cueAngle, power, this.spinX, this.spinY);
        }
      }
    };

    window.addEventListener('pointerup', handleGlobalPointerUp);
    window.addEventListener('pointercancel', (e) => {
      this.activeTouches.delete(e.pointerId);
      if (this.activeTouches.size < 2) {
        this.pinchActive = false;
        this.pinchPrevDist = 0;
        this.pinchPrevMid = null;
      }
      if (e.pointerId === this.camDragPointerId) {
        this.camDragPointerId = null;
        this.camDragLast = null;
        document.body.classList.remove('orbit-dragging');
      } else if (e.pointerId === this.spinPointerId) {
        this.spinDragging = false;
        this.spinPointerId = null;
      } else if (
        e.pointerId === this.sliderPointerId ||
        e.pointerId === this.mouseChargePointerId ||
        e.pointerId === this.touchAimPointerId ||
        e.pointerId === this.bihTouchPointerId
      ) {
        this._cancelPull();
      }
    });

    // === KEYBOARD CONTROLS ===
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (this.isDemo && !['g', 'm', 'n', 'c', 'v'].includes(k)) {
        returnToArcade();
        return;
      }

      this.keys.add(k);

      if (k === 'c' && !e.repeat) {
        this.renderer.cycleCamera();
        this._setOrbitMode(false);
        this._syncCameraUi();
        return;
      }
      if (k === 'v' && !e.repeat) {
        this.renderer.resetCamera();
        this._setOrbitMode(false);
        this._syncCameraUi();
        return;
      }
      if ((k === '=' || k === '+') && !e.repeat) {
        this.renderer.zoomBy(1.18);
        this._syncCameraUi();
        return;
      }
      if ((k === '-' || k === '_') && !e.repeat) {
        this.renderer.zoomBy(1 / 1.18);
        this._syncCameraUi();
        return;
      }
      if (k === 'n' && !e.repeat) {
        const muted = this.audio.toggleMute();
        notifyMuteSync(muted);
        this._syncServiceButtons();
        return;
      }
      if (k === 'r' && !e.repeat && this.state === 'aim') {
        this._resetSpin();
        this.audio.playChalk();
        return;
      }
      if (k === 'escape' && !e.repeat) {
        if (this.mouseCharging || this.sliderPulling || this.keyCharging) {
          e.preventDefault();
          this._cancelPull();
        } else if (this.orbitMode) {
          this._setOrbitMode(false);
        } else if (this.state === 'title') {
          returnToArcade();
        } else if (this.state !== 'gameover') {
          this._togglePause();
        }
        return;
      }
      if (k === 'p' && !e.repeat && this.state !== 'title' && this.state !== 'gameover') {
        this._togglePause();
        return;
      }

      if (this.state === 'title') {
        if ((k === 'arrowleft' || k === 'a' || k === 'arrowright' || k === 'd') && !e.repeat) {
          this.selectedMode = this.selectedMode === 'ai' ? '2p' : 'ai';
          this._syncModeButtons();
          this.audio.playChalk();
        } else if ((k === 'enter' || k === ' ') && !e.repeat) {
          e.preventDefault();
          this.audio.unlock();
          this._startMatch(this.selectedMode, false);
        }
        return;
      }

      if (this.state === 'gameover') {
        if ((k === 'enter' || k === ' ') && !e.repeat) {
          e.preventDefault();
          this._startMatch(this.rules.mode, false);
        }
        return;
      }

      if (this.state === 'ball_in_hand' && !this.rules.isAiTurn()) {
        if ((k === 'enter' || k === ' ') && !e.repeat) {
          e.preventDefault();
          if (this.bihValid) this._confirmBallInHand();
        }
        return;
      }

      if (this.state === 'aim' && !this.rules.isAiTurn() && k === ' ' && !e.repeat) {
        e.preventDefault();
        this.audio.unlock();
        this.keyCharging = true;
        this.chargeDir = 1;
        this.pullback = 0.05;
        this._updatePowerUi();
      }
    });

    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      this.keys.delete(k);

      if (k === ' ' && this.keyCharging) {
        const power = this.pullback;
        this.keyCharging = false;
        this.pullback = 0;
        this._updatePowerUi();
        if (power >= 0.04 && this.state === 'aim' && !this.rules.isAiTurn()) {
          this._executeShot(this.cueAngle, power, this.spinX, this.spinY);
        }
      }
    });
  }

  _confirmBallInHand() {
    this.rules.ballInHand = false;
    this.rules.behindHeadString = false;
    this.bihTouchPointerId = null;
    this.state = 'aim';
    this.audio.playChalk();
    this._autoFaceNearestLegalBall();
    this._syncHud();
  }

  _cancelPull() {
    this.mouseCharging = false;
    this.mouseChargePointerId = null;
    this.keyCharging = false;
    this.sliderPulling = false;
    this.sliderPointerId = null;
    this.touchAimPointerId = null;
    this.bihTouchPointerId = null;
    this.pullback = 0;
    this._updatePowerUi();
  }

  _resetSpin() {
    this.spinX = 0;
    this.spinY = 0;
    this._updateSpinWidgetUi();
  }

  _aimTowardWorld(wx, wz) {
    const cue = this.physics.getCueBall();
    if (!cue || cue.pocketed) return;
    const dx = wx - cue.x;
    const dz = wz - cue.z;
    if (Math.hypot(dx, dz) > 0.012) {
      this.cueAngle = Math.atan2(dz, dx);
    }
  }

  _autoFaceNearestLegalBall() {
    const cue = this.physics.getCueBall();
    if (!cue || cue.pocketed) return;
    if (this.rules.isBreakShot) {
      this.cueAngle = Math.atan2(-cue.z, FOOT_SPOT_X - cue.x);
      return;
    }
    const legalIds = new Set(this.rules.getLegalTargetIds(this.physics.balls));
    let bestD = Infinity;
    let target = null;
    for (const b of this.physics.balls) {
      if (!legalIds.has(b.id) || b.pocketed || b.dropping) continue;
      const d = Math.hypot(b.x - cue.x, b.z - cue.z);
      if (d < bestD) {
        bestD = d;
        target = b;
      }
    }
    if (target) {
      this.cueAngle = Math.atan2(target.z - cue.z, target.x - cue.x);
    }
  }

  _startMatch(mode, demo = false) {
    this.isDemo = demo;
    this.physics.resetRack();
    this.rules.resetMatch(mode);
    this._cancelPull();
    this._resetSpin();
    this.keyCharging = false;
    this.aiPlan = null;
    this.aiPhase = 'idle';

    this.el.overlayTitle?.classList.remove('active');
    this.el.overlayPause?.classList.remove('active');
    this.el.overlayOver?.classList.remove('active');

    this.state = 'aim';
    this._autoFaceNearestLegalBall();
    this._syncHud();
    this._showBanner(demo ? 'EXHIBITION DEMO' : 'BREAK SHOT — STRIKE THE RACK', 'info', 2.2);

    if (demo) {
      this._beginAiTurn();
    }
  }

  _returnToTitle() {
    this.isDemo = false;
    this._cancelPull();
    this._resetSpin();
    this.physics.resetRack();
    this.rules.resetMatch(this.selectedMode);
    this.state = 'title';
    this.el.overlayPause?.classList.remove('active');
    this.el.overlayOver?.classList.remove('active');
    this.el.overlayTitle?.classList.add('active');
    this._syncHud();
  }

  _togglePause(forceState = null) {
    const shouldPause = forceState !== null ? forceState : this.state !== 'paused';
    if (shouldPause && this.state !== 'paused') {
      this.stateBeforePause = this.state;
      this.state = 'paused';
      this._cancelPull();
      this.el.overlayPause?.classList.add('active');
    } else if (!shouldPause && this.state === 'paused') {
      this.state = this.stateBeforePause;
      this.el.overlayPause?.classList.remove('active');
    }
  }

  _executeShot(angle, power01, spinX, spinY) {
    const cue = this.physics.getCueBall();
    if (!cue || cue.pocketed) return;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);

    this.physics.strikeCueBall(dirX, dirZ, power01, spinX, spinY);
    this.renderer.triggerCueStrikeAnimation(cue.x, cue.z, dirX, dirZ, power01);
    this.audio.playCueStrike(power01, cue.x);

    this.state = 'simulating';
    this.simSettleTimer = 0;
    this.pullback = 0;
    this._resetSpin();
    this._updatePowerUi();
    this._syncHud();
  }

  _onShotFinished() {
    const res = this.rules.evaluateShot(this.physics.shotEvents, this.physics.balls);

    // Update arcade high score from P1 match score
    if (!this.isDemo && this.rules.score[0] > this.hiScore) {
      this.hiScore = this.rules.score[0];
      saveHiScore(this.hiScore);
    }

    if (res.eventType === 'foul') {
      this.audio.playFoul();
    } else if (res.eventType === 'win') {
      this.audio.playWin();
    }

    // Re-spot cue ball if scratched
    const cue = this.physics.getCueBall();
    if (cue.pocketed || cue.dropping) {
      const spot = this.physics.findNearestValidCueSpot(HEAD_SPOT_X, 0, res.behindHeadString);
      this.physics.placeCueBall(spot.x, spot.z);
      this.bihValid = spot.valid;
    }

    this._syncHud();
    this._showBanner(res.summary, res.eventType, res.winner !== null ? 3.2 : 2.3);

    if (res.winner !== null) {
      if (this.isDemo) {
        this.demoResetTimer = 2.6;
        this.state = 'gameover';
        return;
      }
      this.state = 'gameover';
      if (this.el.goTitle) {
        this.el.goTitle.textContent = `${this.rules.playerNames[res.winner]} WINS`;
      }
      if (this.el.goReason) {
        this.el.goReason.textContent = res.winReason;
      }
      if (this.el.goScore) {
        this.el.goScore.textContent = String(this.rules.score[0]).padStart(6, '0');
      }
      if (this.el.goHigh) {
        this.el.goHigh.textContent = String(this.hiScore).padStart(6, '0');
      }
      this.el.overlayOver?.classList.add('active');
      return;
    }

    // Next turn: AI or human (or exhibition demo where AI plays both sides)
    if (this.isDemo || this.rules.isAiTurn()) {
      this._beginAiTurn();
    } else if (this.rules.ballInHand) {
      this.state = 'ball_in_hand';
      const spot = this.physics.findNearestValidCueSpot(cue.x, cue.z, this.rules.behindHeadString);
      this.physics.placeCueBall(spot.x, spot.z);
      this.bihValid = spot.valid;
      this._syncHud();
    } else {
      this.state = 'aim';
      this._autoFaceNearestLegalBall();
      this._syncHud();
    }
  }

  _beginAiTurn() {
    this.state = 'ai_thinking';
    this.aiPlan = computeAiShot(this.physics, this.rules);
    if (this.rules.ballInHand && this.aiPlan.placePos) {
      this.physics.placeCueBall(this.aiPlan.placePos.x, this.aiPlan.placePos.z);
      this.rules.ballInHand = false;
      this.rules.behindHeadString = false;
    }
    this.aiPhase = 'align';
    this.aiTimer = 0.65;
    this.pullback = 0;
    this.spinX = this.aiPlan.spinX || 0;
    this.spinY = this.aiPlan.spinY || 0;
    this._updateSpinWidgetUi();
    this._syncHud();
  }

  _updateAi(dt) {
    if (!this.aiPlan) return;
    if (this.aiPhase === 'align') {
      const diff = normalizeAngle(this.aiPlan.angle - this.cueAngle);
      this.cueAngle = normalizeAngle(this.cueAngle + diff * Math.min(1, dt * 6.5));
      this.aiTimer -= dt;
      if (Math.abs(diff) < 0.01 && this.aiTimer <= 0) {
        this.cueAngle = this.aiPlan.angle;
        this.aiPhase = 'pull';
        this.aiTimer = 0.45;
      }
    } else if (this.aiPhase === 'pull') {
      const targetPull = this.aiPlan.power;
      this.pullback += (targetPull - this.pullback) * Math.min(1, dt * 6.0);
      this._updatePowerUi();
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) {
        const plan = this.aiPlan;
        this.aiPlan = null;
        this.aiPhase = 'idle';
        this._executeShot(plan.angle, plan.power, plan.spinX, plan.spinY);
      }
    }
  }

  _updateHumanKeyboardAndGamepad(dt) {
    const gp = this.gamepad.poll(1);
    if (this.el.gamepadBadge) {
      this.el.gamepadBadge.classList.toggle('hidden', gp.count === 0);
      if (gp.count > 0) this.el.gamepadBadge.textContent = gp.badgeText;
    }
    const pad = gp.pads[0];

    if (pad) {
      if (pad.just('select') || pad.just('y')) {
        this.renderer.cycleCamera();
        this._setOrbitMode(false);
        this._syncCameraUi();
      }
      if (this.state === 'title') {
        if (pad.justDir.left || pad.justDir.right) {
          this.selectedMode = this.selectedMode === 'ai' ? '2p' : 'ai';
          this._syncModeButtons();
          this.audio.playChalk();
        } else if (pad.just('a') || pad.just('start')) {
          this.audio.unlock();
          this._startMatch(this.selectedMode, false);
        }
        return;
      }
      if (this.state === 'gameover' && (pad.just('a') || pad.just('start'))) {
        this._startMatch(this.rules.mode, false);
        return;
      }
      if (pad.just('start') && this.state !== 'title' && this.state !== 'gameover') {
        this._togglePause();
        return;
      }
    }

    // Continuous 3D Camera Orbit & Tilt via keyboard (Q/E orbit, W/S tilt when not ball-in-hand)
    if (this.state !== 'title' && this.state !== 'gameover') {
      let camYawInput = 0;
      let camPitchInput = 0;
      if (this.keys.has('q')) camYawInput -= 1;
      if (this.keys.has('e')) camYawInput += 1;
      if (this.state !== 'ball_in_hand') {
        if (this.keys.has('w') || this.keys.has('arrowup')) camPitchInput += 1;
        if (this.keys.has('s') || this.keys.has('arrowdown')) camPitchInput -= 1;
      }
      if (camYawInput !== 0 || camPitchInput !== 0) {
        this.renderer.orbitBy(camYawInput * 1.45 * dt, camPitchInput * 1.05 * dt);
        this._syncCameraUi();
      }
    }

    if (this.rules.isAiTurn()) return;

    // Ball-in-hand keyboard/gamepad nudging
    if (this.state === 'ball_in_hand') {
      let mx = 0;
      let mz = 0;
      if (this.keys.has('arrowleft') || this.keys.has('a')) mx -= 1;
      if (this.keys.has('arrowright') || this.keys.has('d')) mx += 1;
      if (this.keys.has('arrowup') || this.keys.has('w')) mz -= 1;
      if (this.keys.has('arrowdown') || this.keys.has('s')) mz += 1;
      if (pad) {
        if (Math.abs(pad.axisX) > 0.18) mx += pad.axisX;
        if (Math.abs(pad.axisY) > 0.18) mz += pad.axisY;
        if (pad.just('a') && this.bihValid) {
          this._confirmBallInHand();
        }
      }
      if (mx !== 0 || mz !== 0) {
        const cue = this.physics.getCueBall();
        const speed = this.keys.has('shift') ? 0.35 : 0.95;
        const spot = this.physics.findNearestValidCueSpot(
          cue.x + mx * speed * dt,
          cue.z + mz * speed * dt,
          this.rules.behindHeadString
        );
        this.physics.placeCueBall(spot.x, spot.z);
        this.bihValid = spot.valid;
      }
      return;
    }

    if (this.state !== 'aim') return;

    // Fine keyboard / gamepad rotation
    const fine = this.keys.has('shift') || (pad && pad.held('l1'));
    const rotSpeed = fine ? 0.32 : 1.35;
    let rot = 0;
    if (this.keys.has('arrowleft') || this.keys.has('a')) rot -= 1;
    if (this.keys.has('arrowright') || this.keys.has('d')) rot += 1;
    if (pad && Math.abs(pad.axisX) > 0.16) rot += pad.axisX;

    if (rot !== 0 && !this.mouseCharging && !this.sliderPulling) {
      this.cueAngle = normalizeAngle(this.cueAngle + rot * rotSpeed * dt);
    }

    // Unified PC Hold-to-Charge oscillation (Mouse Left-Click Hold, Spacebar, or Gamepad A)
    const padHolding = Boolean(pad && pad.held('a'));
    if (this.mouseCharging || this.keyCharging || padHolding) {
      if (!this.keyCharging && !this.mouseCharging && padHolding) {
        this.keyCharging = true;
        this.chargeDir = 1;
        this.pullback = 0.05;
      }
      // Smooth controllable stroke speed (~1.15s to full break power; oscillates back gently past 100%)
      this.pullback += this.chargeDir * dt * 0.86;
      if (this.pullback >= 1) {
        this.pullback = 1;
        this.chargeDir = -1;
      } else if (this.pullback <= 0.05) {
        this.pullback = 0.05;
        this.chargeDir = 1;
      }
      this._updatePowerUi();
    } else if (this.keyCharging && !padHolding && !this.keys.has(' ')) {
      const p = this.pullback;
      this.keyCharging = false;
      this.pullback = 0;
      this._updatePowerUi();
      if (p >= 0.04) this._executeShot(this.cueAngle, p, this.spinX, this.spinY);
    }
  }

  _syncModeButtons() {
    this.el.btnModeAi?.classList.toggle('active', this.selectedMode === 'ai');
    this.el.btnMode2p?.classList.toggle('active', this.selectedMode === '2p');
  }

  _syncServiceButtons() {
    if (this.el.btnMute) {
      this.el.btnMute.textContent = this.audio.muted ? 'SFX OFF' : 'SFX ON';
      this.el.btnMute.classList.toggle('muted', this.audio.muted);
    }
    this._syncCameraUi();
  }

  _updatePowerUi() {
    const pct = Math.round(this.pullback * 100);

    // Desktop bottom-center stroke bar (active during mouse/keyboard/AI charge, hidden while dragging left touch bar)
    if (this.el.powerWrap && this.el.powerFill && this.el.powerPct) {
      const showDesktopGauge = this.pullback > 0.01 && !this.sliderPulling;
      this.el.powerWrap.classList.toggle('active', showDesktopGauge);
      this.el.powerFill.style.width = `${pct}%`;
      this.el.powerPct.textContent = `${pct}%`;
    }

    // Touch / iPad left-edge vertical cue power bar
    if (this.el.touchCueBar && this.el.touchCueFill && this.el.touchCueHandle && this.el.touchCuePct) {
      const trackH = this.el.touchCueTrack?.clientHeight || 200;
      const maxTravel = Math.max(40, trackH - 36);
      const offsetY = this.pullback * maxTravel;
      this.el.touchCueFill.style.height = `${pct}%`;
      this.el.touchCueHandle.style.transform = `translate(-50%, ${offsetY.toFixed(1)}px)`;

      const canceling = this.sliderPulling && this.pullback < 0.06;
      this.el.touchCueBar.classList.toggle('pulling', this.sliderPulling && !canceling);
      this.el.touchCueBar.classList.toggle('canceling', canceling);

      if (canceling) {
        this.el.touchCuePct.textContent = 'CANCEL';
      } else if (this.sliderPulling || this.pullback > 0.01) {
        this.el.touchCuePct.textContent = `${pct}%`;
      } else {
        this.el.touchCuePct.textContent = 'PULL';
      }
    }
  }

  _updateSpinWidgetUi() {
    if (!this.el.spinDot || !this.el.spinLabel) return;
    // Scale dot travel cleanly whether 60px desktop or 76px iPad touch widget
    const padSize = this.el.spinPad?.clientWidth || (this.isTouchMode ? 76 : 60);
    const maxPx = padSize * 0.32;
    const px = this.spinX * maxPx;
    const py = -this.spinY * maxPx;
    this.el.spinDot.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;

    const labels = [];
    if (this.spinY > 0.16) labels.push('FOLLOW');
    else if (this.spinY < -0.16) labels.push('DRAW');
    if (this.spinX > 0.16) labels.push('R-ENG');
    else if (this.spinX < -0.16) labels.push('L-ENG');
    this.el.spinLabel.textContent = labels.length ? labels.join(' · ') : 'CENTER';
  }

  _showBanner(text, type = 'info', duration = 2.2) {
    if (!this.el.tableBanner) return;
    this.el.tableBanner.textContent = text;
    this.el.tableBanner.className = `table-banner visible ${type}`;
    this.bannerTimer = duration;
  }

  _renderBallTray(container, group) {
    if (!container) return;
    container.innerHTML = '';
    if (!group) {
      const open = document.createElement('span');
      open.className = 'tray-open';
      open.textContent = 'OPEN TABLE';
      container.appendChild(open);
      return;
    }

    const startId = group === 'solids' ? 1 : 9;
    for (let id = startId; id < startId + 7; id++) {
      const b = this.physics.getBallById(id);
      const spec = BALL_SPECS[id];
      const dot = document.createElement('span');
      dot.className = `mini-ball${spec.stripe ? ' stripe' : ''}${b && b.pocketed ? ' pocketed' : ''}`;
      dot.style.setProperty('--ball-color', spec.color);
      dot.textContent = String(id);
      container.appendChild(dot);
    }
  }

  _syncHud() {
    const r = this.rules;
    if (this.el.p1Name) this.el.p1Name.textContent = r.playerNames[0];
    if (this.el.p2Name) this.el.p2Name.textContent = r.playerNames[1];

    const formatGroup = (idx) => {
      const g = r.groups[idx];
      if (!g) return 'OPEN';
      if (r.isShootingForEight(this.physics.balls, idx)) return 'ON 8-BALL';
      return g === 'solids' ? 'SOLIDS 1–7' : 'STRIPES 9–15';
    };

    if (this.el.p1Group) this.el.p1Group.textContent = formatGroup(0);
    if (this.el.p2Group) this.el.p2Group.textContent = formatGroup(1);

    const playing = this.state !== 'title' && this.state !== 'gameover';
    this.el.p1Card?.classList.toggle('active', playing && r.currentPlayer === 0);
    this.el.p2Card?.classList.toggle('active', playing && r.currentPlayer === 1);

    this._renderBallTray(this.el.p1Tray, r.groups[0]);
    this._renderBallTray(this.el.p2Tray, r.groups[1]);

    // Enable vertical touch cue bar only when human can shoot
    const canHumanShoot = this.state === 'aim' && !r.isAiTurn() && !this.isDemo;
    this.el.touchCueBar?.classList.toggle('disabled', !canHumanShoot);

    // Show confirm button during Ball-in-Hand on touch / iPad
    const showPlaceBtn = this.state === 'ball_in_hand' && !r.isAiTurn() && !this.isDemo && this.isTouchMode;
    this.el.btnPlaceCue?.classList.toggle('hidden', !showPlaceBtn);
    this._syncCameraUi();

    if (this.el.attractHint) {
      this.el.attractHint.textContent = this.isTouchMode
        ? '1-FINGER AIM · PULL LEFT CUE BAR · 2-FINGER PINCH ZOOM & 3D ORBIT · SPIN BOTTOM-RIGHT'
        : 'MOUSE AIM · HOLD CLICK / SPACE TO SHOOT · RIGHT-DRAG 3D ORBIT · SCROLL ZOOM · SPIN BOTTOM-RIGHT';
    }

    if (this.el.hudStatus) {
      if (this.state === 'ball_in_hand') {
        if (this.isTouchMode) {
          this.el.hudStatus.textContent = r.behindHeadString
            ? `${r.playerNames[r.currentPlayer]} · DRAG CUE IN KITCHEN & TAP SET`
            : `${r.playerNames[r.currentPlayer]} · DRAG CUE BALL & TAP SET`;
        } else {
          this.el.hudStatus.textContent = r.behindHeadString
            ? `${r.playerNames[r.currentPlayer]} · PLACE CUE IN KITCHEN`
            : `${r.playerNames[r.currentPlayer]} · BALL IN HAND — CLICK TO PLACE`;
        }
      } else if (this.state === 'ai_thinking') {
        this.el.hudStatus.textContent = 'HOUSE AI SIGHTING SHOT...';
      } else if (this.state === 'simulating') {
        this.el.hudStatus.textContent = 'SHOT IN MOTION';
      } else if (this.state === 'aim') {
        if (this.isTouchMode) {
          this.el.hudStatus.textContent = r.isBreakShot
            ? `${r.playerNames[r.currentPlayer]} · BREAK — PULL LEFT CUE BAR`
            : `${r.playerNames[r.currentPlayer]} · 1-FINGER AIM · 2-FINGER 3D CAM`;
        } else {
          this.el.hudStatus.textContent = r.isBreakShot
            ? `${r.playerNames[r.currentPlayer]} · BREAK — HOLD CLICK / SPACE TO SHOOT`
            : `${r.playerNames[r.currentPlayer]} · HOLD CLICK SHOOT · RIGHT-DRAG 3D CAM`;
        }
      } else {
        this.el.hudStatus.textContent = '8-BALL CHAMPIONSHIP · 9-FOOT TABLE';
      }
    }
  }

  _tick(now) {
    requestAnimationFrame(this._tick);
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    // Fade banner smoothly
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0 && this.el.tableBanner) {
        this.el.tableBanner.classList.remove('visible');
      }
    }

    if (this.state !== 'paused') {
      this._updateHumanKeyboardAndGamepad(dt);

      if (this.state === 'ai_thinking') {
        this._updateAi(dt);
      } else if (this.state === 'simulating') {
        const events = this.physics.step(dt);
        this.audio.handlePhysicsEvents(events);

        if (!this.physics.areBallsMoving()) {
          this.simSettleTimer += dt;
          if (this.simSettleTimer >= 0.22) {
            this._onShotFinished();
          }
        } else {
          this.simSettleTimer = 0;
        }
      } else if (this.state === 'gameover' && this.isDemo) {
        this.demoResetTimer -= dt;
        if (this.demoResetTimer <= 0) {
          this._startMatch('ai', true);
        }
      }
    }

    // Compute exact ghost-ball aim guide when aiming (never shown for AI opponent)
    let aimHit = null;
    let aimLegal = true;
    const showCue = (this.state === 'aim' || this.state === 'ai_thinking') && !this.rules.ballInHand;
    if (this.state === 'aim' && !this.rules.isAiTurn()) {
      const cue = this.physics.getCueBall();
      if (cue && !cue.pocketed && !cue.dropping) {
        aimHit = this.physics.castAimRay(cue.x, cue.z, Math.cos(this.cueAngle), Math.sin(this.cueAngle), 0);
        if (aimHit && aimHit.hitType === 'ball' && aimHit.hitBall) {
          const legalIds = new Set(this.rules.getLegalTargetIds(this.physics.balls));
          aimLegal = legalIds.has(aimHit.hitBall.id);
        }
      }
    }

    this.renderer.render(dt, {
      balls: this.physics.balls,
      showCue,
      cueAngle: this.cueAngle,
      pullback01: this.pullback,
      spinX: this.spinX,
      spinY: this.spinY,
      aimHit,
      aimLegal,
      ballInHand: this.state === 'ball_in_hand',
      behindHeadString: this.rules.behindHeadString,
      bihValid: this.bihValid,
    });
  }
}

new BilliardsGame();
