"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createOrbScene, type OrbSceneApi, type QualityTier } from "@/lib/orbScene";
import { HandTracker, type TrackerStatus } from "@/lib/handTracker";
import { AudioReactor } from "@/lib/audioReactor";
import { VoiceCommandListener, type VoiceCommand } from "@/lib/voiceCommands";

type CameraState = "off" | "starting" | "on" | "error";
type AudioState = "off" | "starting" | "on" | "error";
type VoiceState = "off" | "on" | "unsupported";

const MODE_LABEL: Record<TrackerStatus["mode"], string> = {
  idle: "STANDBY",
  spin: "SPIN",
  zoom: "ZOOM",
};

const QUALITY_LABEL: Record<QualityTier, string> = {
  high: "HIGH",
  medium: "MED",
  low: "LOW",
};

export default function JarvisOrb() {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<OrbSceneApi | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const audioReactorRef = useRef<AudioReactor | null>(null);
  const voiceListenerRef = useRef<VoiceCommandListener | null>(null);

  const [camera, setCamera] = useState<CameraState>("off");
  const [status, setStatus] = useState<TrackerStatus>({ hands: 0, mode: "idle" });
  const [error, setError] = useState<string | null>(null);

  const [audio, setAudio] = useState<AudioState>("off");
  const [audioLevel, setAudioLevel] = useState(0);
  const [voice, setVoice] = useState<VoiceState>("off");
  const [lastCommand, setLastCommand] = useState<string | null>(null);
  const [quality, setQuality] = useState<QualityTier>("high");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const scene = createOrbScene(container);
    sceneRef.current = scene;
    const unsubscribe = scene.onQualityChange(setQuality);
    return () => {
      unsubscribe();
      trackerRef.current?.stop();
      trackerRef.current = null;
      audioReactorRef.current?.stop();
      audioReactorRef.current = null;
      voiceListenerRef.current?.stop();
      voiceListenerRef.current = null;
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  // ——— GESTURES (camera + hand tracking) ———
  const stopGestures = useCallback(() => {
    trackerRef.current?.stop();
    trackerRef.current = null;
    setCamera("off");
    setStatus({ hands: 0, mode: "idle" });
  }, []);

  const startGestures = useCallback(async () => {
    const video = videoRef.current;
    const overlay = overlayRef.current;
    if (!video || !overlay || trackerRef.current) return;

    setCamera("starting");
    setError(null);

    const tracker = new HandTracker(video, overlay, {
      onRotate: (dt, dp) => sceneRef.current?.rotateBy(dt, dp),
      onZoom: (factor) => sceneRef.current?.zoomBy(factor),
      onStatus: setStatus,
      onGesture: (event) => {
        if (event === "reset") sceneRef.current?.resetView();
        else if (event === "pulse") sceneRef.current?.pulseBurst();
      },
    });
    trackerRef.current = tracker;

    try {
      await tracker.start();
      setCamera("on");
    } catch (err) {
      trackerRef.current = null;
      tracker.stop();
      setCamera("error");
      setError(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "CAMERA ACCESS DENIED"
          : "TRACKING INIT FAILED",
      );
    }
  }, []);

  const toggleGestures = useCallback(() => {
    if (trackerRef.current) stopGestures();
    else void startGestures();
  }, [startGestures, stopGestures]);

  // ——— AUDIO REACTIVITY (microphone) ———
  const stopAudio = useCallback(() => {
    audioReactorRef.current?.stop();
    audioReactorRef.current = null;
    setAudio("off");
    setAudioLevel(0);
    sceneRef.current?.setAudioLevels({ bass: 0, mid: 0, treble: 0 });
  }, []);

  const startAudio = useCallback(async () => {
    if (audioReactorRef.current) return;
    setAudio("starting");

    const reactor = new AudioReactor({
      onLevels: (levels) => {
        sceneRef.current?.setAudioLevels(levels);
        setAudioLevel(levels.bass);
      },
    });
    audioReactorRef.current = reactor;

    try {
      await reactor.start();
      setAudio("on");
    } catch {
      audioReactorRef.current = null;
      setAudio("error");
    }
  }, []);

  const toggleAudio = useCallback(() => {
    if (audioReactorRef.current) stopAudio();
    else void startAudio();
  }, [startAudio, stopAudio]);

  // ——— VOICE COMMANDS ———
  const handleVoiceCommand = useCallback(
    (command: VoiceCommand) => {
      setLastCommand(command);
      switch (command) {
        case "zoom-in":
          sceneRef.current?.zoomIn();
          break;
        case "zoom-out":
          sceneRef.current?.zoomOut();
          break;
        case "reset":
          sceneRef.current?.resetView();
          break;
        case "spin-left":
          sceneRef.current?.rotateBy(-0.6, 0);
          break;
        case "spin-right":
          sceneRef.current?.rotateBy(0.6, 0);
          break;
        case "pulse":
          sceneRef.current?.pulseBurst();
          break;
        case "gestures-on":
          if (!trackerRef.current) void startGestures();
          break;
        case "audio-on":
          if (!audioReactorRef.current) void startAudio();
          break;
      }
    },
    [startAudio, startGestures],
  );

  const stopVoice = useCallback(() => {
    voiceListenerRef.current?.stop();
    voiceListenerRef.current = null;
    setVoice("off");
  }, []);

  const startVoice = useCallback(() => {
    if (voiceListenerRef.current) return;
    if (!VoiceCommandListener.isSupported()) {
      setVoice("unsupported");
      return;
    }
    const listener = new VoiceCommandListener({
      onCommand: handleVoiceCommand,
      onUnsupported: () => setVoice("unsupported"),
    });
    voiceListenerRef.current = listener;
    listener.start();
    setVoice("on");
  }, [handleVoiceCommand]);

  const toggleVoice = useCallback(() => {
    if (voiceListenerRef.current) stopVoice();
    else startVoice();
  }, [startVoice, stopVoice]);

  // ——— KEYBOARD SHORTCUTS ———
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      switch (e.key) {
        case "+":
        case "=":
          sceneRef.current?.zoomIn();
          break;
        case "-":
        case "_":
          sceneRef.current?.zoomOut();
          break;
        case "r":
        case "R":
          sceneRef.current?.resetView();
          break;
        case "g":
        case "G":
          toggleGestures();
          break;
        case "a":
        case "A":
          toggleAudio();
          break;
        case "v":
        case "V":
          toggleVoice();
          break;
        case "p":
        case "P":
          sceneRef.current?.pulseBurst();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleGestures, toggleAudio, toggleVoice]);

  const cameraOn = camera === "on";
  const audioOn = audio === "on";
  const voiceOn = voice === "on";

  return (
    <>
      <div ref={containerRef} className="orb-root" />

      <div className="overlay-vignette" />
      <div className="overlay-grain" />
      <div className="overlay-scanlines" />

      <div className="hud hud-title">
        U.L.T.R.O.N.
        <span className="hud-quality" title="Render quality tier">
          Q:{QUALITY_LABEL[quality]}
        </span>
      </div>

      <div className="hud hud-hint">
        <div>
          <span className="key">DRAG</span> spin&nbsp;&nbsp;
          <span className="key">SCROLL</span> zoom
        </div>
        {cameraOn ? (
          <div>
            <span className="key">PINCH + MOVE</span> spin&nbsp;&nbsp;
            <span className="key">PINCH BOTH HANDS ± SPREAD</span> zoom&nbsp;&nbsp;
            <span className="key">OPEN PALM</span> reset&nbsp;&nbsp;
            <span className="key">FIST</span> pulse
          </div>
        ) : (
          <div>
            <span className="key">G</span> hand gestures&nbsp;&nbsp;
            <span className="key">A</span> mic audio&nbsp;&nbsp;
            <span className="key">V</span> voice commands&nbsp;&nbsp;
            <span className="key">R</span> reset&nbsp;&nbsp;
            <span className="key">P</span> pulse&nbsp;&nbsp;
            <span className="key">+/−</span> zoom
          </div>
        )}
        {voiceOn && (
          <div>
            SAY: <span className="key">ZOOM IN/OUT</span>{" "}
            <span className="key">RESET</span> <span className="key">SPIN LEFT/RIGHT</span>{" "}
            <span className="key">PULSE</span>
            {lastCommand && <> · heard &ldquo;{lastCommand}&rdquo;</>}
          </div>
        )}
      </div>

      <div className="hud hud-controls">
        <div className={`camera-panel${cameraOn ? " visible" : ""}`}>
          {/* Mirrored preview so it behaves like a mirror */}
          <video ref={videoRef} muted playsInline className="camera-video" />
          <canvas ref={overlayRef} width={208} height={156} className="camera-overlay" />
          <div className="camera-status">
            {status.hands > 0
              ? `${status.hands} HAND${status.hands > 1 ? "S" : ""} · ${MODE_LABEL[status.mode]}`
              : "SHOW HANDS"}
          </div>
        </div>

        {error && <div className="hud-error">{error}</div>}
        {voice === "unsupported" && <div className="hud-error">VOICE NOT SUPPORTED</div>}

        <div className="hud-row">
          <button
            type="button"
            className="hud-btn"
            aria-pressed={cameraOn}
            onClick={toggleGestures}
            disabled={camera === "starting"}
          >
            {camera === "starting" ? "INITIALIZING…" : cameraOn ? "GESTURES ON" : "GESTURES OFF"}
          </button>
        </div>

        <div className="hud-row">
          <button
            type="button"
            className="hud-btn"
            aria-pressed={audioOn}
            onClick={toggleAudio}
            disabled={audio === "starting"}
          >
            {audio === "starting" ? "LISTENING…" : audioOn ? "AUDIO ON" : "AUDIO OFF"}
          </button>
          <button
            type="button"
            className="hud-btn"
            aria-pressed={voiceOn}
            onClick={toggleVoice}
          >
            {voiceOn ? "VOICE ON" : "VOICE OFF"}
          </button>
        </div>

        {audioOn && (
          <div className="audio-meter" aria-hidden="true">
            <div className="audio-meter-fill" style={{ width: `${Math.min(100, audioLevel * 140)}%` }} />
          </div>
        )}

        <div className="hud-row">
          <button type="button" className="hud-btn" onClick={() => sceneRef.current?.zoomIn()} aria-label="Zoom in">
            +
          </button>
          <button type="button" className="hud-btn" onClick={() => sceneRef.current?.zoomOut()} aria-label="Zoom out">
            −
          </button>
          <button type="button" className="hud-btn" onClick={() => sceneRef.current?.resetView()}>
            RESET
          </button>
        </div>
        <div className="hud-row">
          <button type="button" className="hud-btn" onClick={() => sceneRef.current?.pulseBurst()}>
            PULSE
          </button>
        </div>
      </div>
    </>
  );
}
