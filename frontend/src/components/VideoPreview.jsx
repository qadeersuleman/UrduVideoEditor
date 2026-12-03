import { useEffect, useRef } from "react";
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Scissors,
  Volume2,
  VolumeX,
  Loader2,
  Film,
} from "lucide-react";
import { FONT_FAMILIES } from "../captionStyles";

const BUSY_LABELS = {
  upload: "Uploading video…",
  transcribe: "Generating Urdu AI captions…",
  "remove-bg": "Removing video background with AI…",
  render: "Rendering final MP4…",
};

export default function VideoPreview({
  project,
  MEDIA,
  videoClips,
  audioClips,
  segments,
  playhead,
  setPlayhead,
  isPlaying,
  setIsPlaying,
  playbackRate,
  setPlaybackRate,
  totalDuration,
  captionStyle,
  onSplitAtPlayhead,
  formatTime,
  busy,
}) {
  const videoRef = useRef(null);
  const bgAudioRefs = useRef({});
  const lastSyncRef = useRef(0);

  // Find active video clip at current playhead
  const activeVideoClip =
    videoClips.find(
      (c) => playhead >= c.timelineStart && playhead < c.timelineStart + c.duration
    ) || null;

  // Find active main-video audio clip (source === "video")
  const activeMainAudio = audioClips.find(
    (c) =>
      c.source === "video" &&
      playhead >= c.timelineStart &&
      playhead < c.timelineStart + c.duration
  );

  // Active captions at playhead
  const activeCaptions = segments.filter(
    (s) => playhead >= s.start && playhead <= s.end && s.text?.trim()
  );

  // Sync <video> element to playhead when paused or jumping between clips
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    vid.playbackRate = playbackRate;

    if (!activeVideoClip) {
      if (!vid.paused) vid.pause();
      return;
    }

    const targetSrcTime =
      activeVideoClip.sourceStart + (playhead - activeVideoClip.timelineStart);
    if (Math.abs(vid.currentTime - targetSrcTime) > 0.25) {
      vid.currentTime = Math.max(0, targetSrcTime);
    }

    // Apply main audio volume/mute
    if (activeMainAudio) {
      vid.muted = !!activeMainAudio.muted;
      vid.volume = Math.min(1, Math.max(0, (activeMainAudio.volume ?? 100) / 100));
    } else {
      vid.muted = true;
    }
  }, [playhead, activeVideoClip, activeMainAudio, playbackRate, project]);

  // Play / Pause control
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !project) return;
    if (isPlaying) {
      if (activeVideoClip) {
        vid.play().catch(() => {});
      }
    } else {
      if (!vid.paused) vid.pause();
    }
  }, [isPlaying, activeVideoClip, project]);

  // Timer loop for smooth timeline playhead progression (handles gaps & multi-clip transitions)
  useEffect(() => {
    if (!isPlaying || !project) return;
    let rafId;
    lastSyncRef.current = performance.now();

    const tick = (now) => {
      const dt = ((now - lastSyncRef.current) / 1000) * playbackRate;
      lastSyncRef.current = now;

      setPlayhead((prev) => {
        const next = prev + dt;
        if (next >= totalDuration && totalDuration > 0) {
          setIsPlaying(false);
          return totalDuration;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playbackRate, totalDuration, project, setPlayhead, setIsPlaying]);

  // Sync extra uploaded audio clips
  useEffect(() => {
    const extraAudios = audioClips.filter((c) => c.source === "extra" && c.audioUrl);
    extraAudios.forEach((clip) => {
      const el = bgAudioRefs.current[clip.id];
      if (!el) return;
      const inRange =
        playhead >= clip.timelineStart &&
        playhead < clip.timelineStart + clip.duration;
      el.muted = !!clip.muted;
      el.volume = Math.min(1, Math.max(0, (clip.volume ?? 100) / 100));
      el.playbackRate = playbackRate;
      if (isPlaying && inRange) {
        const target = clip.sourceStart + (playhead - clip.timelineStart);
        if (Math.abs(el.currentTime - target) > 0.3) {
          el.currentTime = Math.max(0, target);
        }
        if (el.paused) el.play().catch(() => {});
      } else {
        if (!el.paused) el.pause();
      }
    });
  }, [audioClips, playhead, isPlaying, playbackRate]);

  const baseColor = captionStyle.baseColor || "#ffffff";
  const activeColor = captionStyle.activeColor || null;
  const isKaraoke = !!activeColor;
  const fontCss =
    FONT_FAMILIES.find((f) => f.id === captionStyle.fontFamily)?.css ||
    captionStyle.fontFamily ||
    "sans-serif";
  const previewFontSize = Math.max(12, Math.round(captionStyle.fontSize * 0.42));

  const getWordItems = (cap) => {
    const rawText = (cap.text || "").trim();
    if (!rawText) return [];
    const words = cap.words || [];
    const joined = words.map((w) => (w.word || "").trim()).filter(Boolean).join(" ");
    if (words.length && joined === rawText) {
      return words;
    }
    const tokens = rawText.split(/\s+/);
    const dur = Math.max(0.1, (cap.end || 0) - (cap.start || 0));
    const step = dur / Math.max(1, tokens.length);
    return tokens.map((tok, i) => ({
      word: tok,
      start: cap.start + i * step,
      end: cap.start + (i + 1) * step,
    }));
  };

  const positionClass =
    captionStyle.position === "top"
      ? "caption-overlay-top"
      : captionStyle.position === "middle"
      ? "caption-overlay-middle"
      : "caption-overlay-bottom";

  return (
    <div className="card p-3">
      <div className="d-flex justify-content-between align-items-center">
        <b className="d-flex align-items-center gap-2">
          <Film size={16} className="text-purple-icon" />
          <span>Video preview</span>
        </b>
        <small className="muted">{project?.name || "No video loaded"}</small>
      </div>

      <div
        className={`preview mt-3 position-relative ${
          project?.transparent ? "preview-transparent" : ""
        }`}
      >
        {busy && (
          <div className="processing-overlay">
            <div className="processing-ring">
              <Loader2 size={24} className="spin" />
            </div>
            <div>
              <div className="fw-semibold">
                {BUSY_LABELS[busy] || "Processing…"}
              </div>
              <small className="muted">
                Running locally on your machine — please wait
              </small>
            </div>
            <div className="processing-bar">
              <div className="processing-bar-fill" />
            </div>
          </div>
        )}
        {project ? (
          <>
            <video
              ref={videoRef}
              src={MEDIA + project.video_url}
              playsInline
              style={{ opacity: activeVideoClip ? 1 : 0.15 }}
              onClick={() => setIsPlaying((p) => !p)}
            />
            {!activeVideoClip && (
              <div className="position-absolute text-center muted small pe-none">
                Gap on timeline ({formatTime(playhead)})
              </div>
            )}
            {activeCaptions.length > 0 && (
              <div className={`caption-overlay ${positionClass}`}>
                {activeCaptions.map((cap, idx) => {
                  const wordItems = isKaraoke ? getWordItems(cap) : null;
                  return (
                    <div
                      key={cap.id || idx}
                      dir="auto"
                      className="caption-overlay-text"
                      style={{
                        color: baseColor,
                        fontFamily: fontCss,
                        fontSize: `${previewFontSize}px`,
                        backgroundColor: captionStyle.bgBox
                          ? `rgba(0, 0, 0, ${captionStyle.bgOpacity ?? 0.65})`
                          : "transparent",
                        textShadow: captionStyle.outline
                          ? "0 2px 6px rgba(0,0,0,0.95), 0 0 2px #000"
                          : "none",
                        fontWeight: captionStyle.bold ? 700 : 500,
                      }}
                    >
                      {wordItems
                        ? wordItems.map((w, wi) => {
                            const nextStart =
                              wi + 1 < wordItems.length
                                ? wordItems[wi + 1].start
                                : cap.end + 0.05;
                            const isActive =
                              playhead >= w.start && playhead < nextStart;
                            return (
                              <span
                                key={wi}
                                style={{
                                  color: isActive ? activeColor : baseColor,
                                }}
                              >
                                {w.word}
                                {wi < wordItems.length - 1 ? " " : ""}
                              </span>
                            );
                          })
                        : cap.text}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="muted">Upload a video to preview it here</div>
        )}
      </div>

      {/* Hidden audio elements for extra uploaded audio tracks */}
      {audioClips
        .filter((c) => c.source === "extra" && c.audioUrl)
        .map((clip) => (
          <audio
            key={clip.id}
            ref={(el) => {
              if (el) bgAudioRefs.current[clip.id] = el;
              else delete bgAudioRefs.current[clip.id];
            }}
            src={MEDIA + clip.audioUrl}
          />
        ))}

      {/* Transport bar */}
      <div className="transport-bar mt-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex align-items-center gap-2">
          <button
            className="btn btn-sm btn-outline-light"
            disabled={!project}
            onClick={() => setPlayhead((p) => Math.max(0, p - 5))}
            title="Back 5s"
          >
            <SkipBack size={15} />
          </button>
          <button
            className="btn btn-sm btn-purple px-3"
            disabled={!project}
            onClick={() => {
              if (!isPlaying && playhead >= totalDuration) setPlayhead(0);
              setIsPlaying((p) => !p);
            }}
            title={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button
            className="btn btn-sm btn-outline-light"
            disabled={!project}
            onClick={() => setPlayhead((p) => Math.min(totalDuration, p + 5))}
            title="Forward 5s"
          >
            <SkipForward size={15} />
          </button>
          <span className="timecode ms-2">
            {formatTime(playhead)} / {formatTime(totalDuration)}
          </span>
        </div>

        <div className="d-flex align-items-center gap-2">
          <button
            className="btn btn-sm btn-outline-light d-flex align-items-center gap-1"
            disabled={!project}
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead"
          >
            <Scissors size={14} />
            <span>Split</span>
          </button>

          <select
            className="form-select form-select-sm w-auto"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            disabled={!project}
            title="Playback speed"
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={1.5}>1.5x</option>
            <option value={2}>2x</option>
          </select>

          {activeMainAudio && (
            <span className="muted small d-flex align-items-center">
              {activeMainAudio.muted ? (
                <VolumeX size={15} className="text-danger" />
              ) : (
                <Volume2 size={15} />
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
