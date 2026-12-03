import { useEffect, useRef, useState } from "react";
import {
  Scissors,
  Trash2,
  Plus,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX,
  Film,
  Music,
  Type,
} from "lucide-react";

const MIN_CLIP_DUR = 0.3;

export default function Timeline({
  project,
  videoClips,
  setVideoClips,
  audioClips,
  setAudioClips,
  segments,
  setSegments,
  playhead,
  setPlayhead,
  totalDuration,
  selected,
  setSelected,
  onSplitAtPlayhead,
  onDeleteSelected,
  onAddCaption,
  onUploadAudio,
  audioBusy,
  formatTime,
}) {
  const [zoom, setZoom] = useState(45); // pixels per second
  const scrollRef = useRef(null);
  const audioInputRef = useRef(null);
  const dragRef = useRef(null);

  const timelineSeconds = Math.max(totalDuration + 4, 15);
  const trackWidth = Math.max(700, Math.ceil(timelineSeconds * zoom));

  // Global pointer move / up for smooth dragging, trimming, and playhead scrubbing
  useEffect(() => {
    const onMove = (e) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dt = dx / d.zoom;

      if (d.kind === "scrub") {
        const rect = d.rulerEl.getBoundingClientRect();
        const x = Math.max(0, e.clientX - rect.left + d.scrollLeft);
        setPlayhead(Math.min(timelineSeconds, Math.max(0, x / d.zoom)));
        return;
      }

      if (d.track === "video" || d.track === "audio") {
        const setter = d.track === "video" ? setVideoClips : setAudioClips;
        setter((clips) =>
          clips.map((c) => {
            if (c.id !== d.id) return c;
            if (d.mode === "move") {
              const nextStart = Math.max(0, +(d.orig.timelineStart + dt).toFixed(2));
              return { ...c, timelineStart: nextStart };
            }
            if (d.mode === "trim-left") {
              const maxDelta = d.orig.duration - MIN_CLIP_DUR;
              const minDelta = -Math.min(d.orig.sourceStart, d.orig.timelineStart);
              const clamped = Math.max(minDelta, Math.min(maxDelta, dt));
              return {
                ...c,
                timelineStart: +(d.orig.timelineStart + clamped).toFixed(2),
                sourceStart: +(d.orig.sourceStart + clamped).toFixed(2),
                duration: +(d.orig.duration - clamped).toFixed(2),
              };
            }
            if (d.mode === "trim-right") {
              const maxDur =
                (d.orig.maxSourceDuration || totalDuration) - d.orig.sourceStart;
              const nextDur = Math.max(
                MIN_CLIP_DUR,
                Math.min(maxDur, d.orig.duration + dt)
              );
              return { ...c, duration: +nextDur.toFixed(2) };
            }
            return c;
          })
        );
      } else if (d.track === "caption") {
        setSegments((segs) =>
          segs.map((s) => {
            if (s.id !== d.id) return s;
            const origDur = d.orig.end - d.orig.start;
            if (d.mode === "move") {
              const nextStart = Math.max(0, +(d.orig.start + dt).toFixed(2));
              return {
                ...s,
                start: nextStart,
                end: +(nextStart + origDur).toFixed(2),
              };
            }
            if (d.mode === "trim-left") {
              const nextStart = Math.max(
                0,
                Math.min(d.orig.end - MIN_CLIP_DUR, +(d.orig.start + dt).toFixed(2))
              );
              return { ...s, start: nextStart };
            }
            if (d.mode === "trim-right") {
              const nextEnd = Math.max(
                d.orig.start + MIN_CLIP_DUR,
                +(d.orig.end + dt).toFixed(2)
              );
              return { ...s, end: nextEnd };
            }
            return s;
          })
        );
      }
    };

    const onUp = () => {
      dragRef.current = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [
    setPlayhead,
    setVideoClips,
    setAudioClips,
    setSegments,
    timelineSeconds,
    totalDuration,
  ]);

  const startClipDrag = (e, track, clip, mode) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected({ track, id: clip.id });
    dragRef.current = {
      kind: "clip",
      track,
      id: clip.id,
      mode,
      startX: e.clientX,
      zoom,
      orig: { ...clip },
    };
  };

  const startRulerScrub = (e) => {
    const rulerEl = e.currentTarget;
    const rect = rulerEl.getBoundingClientRect();
    const scrollLeft = scrollRef.current ? scrollRef.current.scrollLeft : 0;
    const x = Math.max(0, e.clientX - rect.left);
    setPlayhead(Math.min(timelineSeconds, Math.max(0, x / zoom)));
    dragRef.current = {
      kind: "scrub",
      rulerEl,
      scrollLeft: 0,
      zoom,
    };
  };

  // Ruler tick interval based on zoom
  const tickStep = zoom >= 70 ? 1 : zoom >= 35 ? 2 : 5;
  const ticks = [];
  for (let t = 0; t <= timelineSeconds; t += tickStep) {
    ticks.push(t);
  }

  // Master audio state (for A1 track header mute/volume)
  const mainAudio = audioClips.find((c) => c.source === "video") || audioClips[0];

  const toggleTrackMute = () => {
    if (!audioClips.length) return;
    const allMuted = audioClips.every((c) => c.muted);
    setAudioClips((clips) => clips.map((c) => ({ ...c, muted: !allMuted })));
  };

  const setTrackVolume = (vol) => {
    setAudioClips((clips) => clips.map((c) => ({ ...c, volume: vol })));
  };

  return (
    <section className="card p-3 mt-3 timeline-card">
      {/* Toolbar */}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-2 border-bottom border-secondary-subtle">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <b>Multi-track timeline</b>
          <button
            className="btn btn-sm btn-outline-light d-flex align-items-center gap-1"
            disabled={!project}
            onClick={onSplitAtPlayhead}
            title="Split selected or active clip at playhead"
          >
            <Scissors size={14} />
            <span>Split</span>
          </button>
          <button
            className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1"
            disabled={!selected}
            onClick={onDeleteSelected}
            title="Delete selected clip"
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
          <button
            className="btn btn-sm btn-outline-light d-flex align-items-center gap-1"
            disabled={!project}
            onClick={onAddCaption}
            title="Add caption at playhead"
          >
            <Plus size={14} />
            <span>Caption</span>
          </button>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            className="d-none"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadAudio(f);
              e.target.value = "";
            }}
          />
          <button
            className="btn btn-sm btn-outline-light d-flex align-items-center gap-1"
            disabled={!project || audioBusy}
            onClick={() => audioInputRef.current?.click()}
            title="Add background audio track"
          >
            <Music size={14} />
            <span>{audioBusy ? "Adding audio…" : "+ Audio"}</span>
          </button>
        </div>

        <div className="d-flex align-items-center gap-2">
          <button
            className="btn btn-sm btn-outline-secondary"
            onClick={() => setZoom((z) => Math.max(15, z - 10))}
            title="Zoom out"
          >
            <ZoomOut size={14} />
          </button>
          <input
            type="range"
            min="15"
            max="120"
            value={zoom}
            onChange={(e) => setZoom(+e.target.value)}
            className="form-range timeline-zoom-range"
            title="Timeline zoom"
          />
          <button
            className="btn btn-sm btn-outline-secondary"
            onClick={() => setZoom((z) => Math.min(120, z + 10))}
            title="Zoom in"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      {/* Tracks Layout: Fixed Left Headers + Scrollable Right Lanes */}
      <div className="timeline-body mt-2">
        <div className="timeline-headers">
          <div className="timeline-header-corner">Time</div>
          <div className="timeline-track-label">
            <Film size={14} className="text-purple-icon" />
            <span>V1 · Video</span>
          </div>
          <div className="timeline-track-label flex-column align-items-start justify-content-center gap-1">
            <div className="d-flex align-items-center justify-content-between w-100">
              <span className="d-flex align-items-center gap-1">
                <Music size={14} className="text-info" />
                <span>A1 · Audio</span>
              </span>
              <button
                className="btn btn-xs btn-link p-0 text-light"
                onClick={toggleTrackMute}
                disabled={!audioClips.length}
                title="Mute / Unmute audio"
              >
                {mainAudio?.muted ? (
                  <VolumeX size={14} className="text-danger" />
                ) : (
                  <Volume2 size={14} />
                )}
              </button>
            </div>
            {mainAudio && (
              <input
                type="range"
                min="0"
                max="150"
                value={mainAudio.volume ?? 100}
                onChange={(e) => setTrackVolume(+e.target.value)}
                className="form-range audio-vol-slider"
                title={`Volume: ${mainAudio.volume ?? 100}%`}
              />
            )}
          </div>
          <div className="timeline-track-label">
            <Type size={14} className="text-warning" />
            <span>C1 · Captions</span>
          </div>
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-canvas" style={{ width: `${trackWidth}px` }}>
            {/* Time Ruler */}
            <div className="timeline-ruler" onPointerDown={startRulerScrub}>
              {ticks.map((t) => (
                <div
                  key={t}
                  className="timeline-tick"
                  style={{ left: `${t * zoom}px` }}
                >
                  <span>{formatTime(t)}</span>
                </div>
              ))}
            </div>

            {/* V1 Video Track */}
            <div className="timeline-lane">
              {videoClips.map((clip) => {
                const isSel =
                  selected?.track === "video" && selected?.id === clip.id;
                return (
                  <div
                    key={clip.id}
                    className={`tl-clip tl-clip-video ${isSel ? "selected" : ""}`}
                    style={{
                      left: `${clip.timelineStart * zoom}px`,
                      width: `${Math.max(16, clip.duration * zoom)}px`,
                    }}
                    onPointerDown={(e) => startClipDrag(e, "video", clip, "move")}
                  >
                    <div
                      className="tl-handle tl-handle-left"
                      onPointerDown={(e) =>
                        startClipDrag(e, "video", clip, "trim-left")
                      }
                    />
                    <span className="tl-clip-label">
                      {clip.label || "Video"} ({clip.duration.toFixed(1)}s)
                    </span>
                    <div
                      className="tl-handle tl-handle-right"
                      onPointerDown={(e) =>
                        startClipDrag(e, "video", clip, "trim-right")
                      }
                    />
                  </div>
                );
              })}
            </div>

            {/* A1 Audio Track */}
            <div className="timeline-lane">
              {audioClips.map((clip) => {
                const isSel =
                  selected?.track === "audio" && selected?.id === clip.id;
                return (
                  <div
                    key={clip.id}
                    className={`tl-clip tl-clip-audio ${isSel ? "selected" : ""} ${
                      clip.muted ? "muted-clip" : ""
                    }`}
                    style={{
                      left: `${clip.timelineStart * zoom}px`,
                      width: `${Math.max(16, clip.duration * zoom)}px`,
                    }}
                    onPointerDown={(e) => startClipDrag(e, "audio", clip, "move")}
                  >
                    <div
                      className="tl-handle tl-handle-left"
                      onPointerDown={(e) =>
                        startClipDrag(e, "audio", clip, "trim-left")
                      }
                    />
                    <div className="tl-waveform" />
                    <span className="tl-clip-label">
                      {clip.label || "Audio"} · {clip.muted ? "Muted" : `${clip.volume ?? 100}%`}
                    </span>
                    <div
                      className="tl-handle tl-handle-right"
                      onPointerDown={(e) =>
                        startClipDrag(e, "audio", clip, "trim-right")
                      }
                    />
                  </div>
                );
              })}
            </div>

            {/* C1 Captions Track */}
            <div className="timeline-lane">
              {segments.map((seg) => {
                const dur = Math.max(MIN_CLIP_DUR, seg.end - seg.start);
                const isSel =
                  selected?.track === "caption" && selected?.id === seg.id;
                return (
                  <div
                    key={seg.id}
                    className={`tl-clip tl-clip-caption ${isSel ? "selected" : ""}`}
                    style={{
                      left: `${seg.start * zoom}px`,
                      width: `${Math.max(16, dur * zoom)}px`,
                    }}
                    onPointerDown={(e) =>
                      startClipDrag(e, "caption", seg, "move")
                    }
                  >
                    <div
                      className="tl-handle tl-handle-left"
                      onPointerDown={(e) =>
                        startClipDrag(e, "caption", seg, "trim-left")
                      }
                    />
                    <span className="tl-clip-label" dir="auto">
                      {seg.text || "(empty)"}
                    </span>
                    <div
                      className="tl-handle tl-handle-right"
                      onPointerDown={(e) =>
                        startClipDrag(e, "caption", seg, "trim-right")
                      }
                    />
                  </div>
                );
              })}
            </div>

            {/* Playhead */}
            <div
              className="timeline-playhead"
              style={{ left: `${playhead * zoom}px` }}
            >
              <div className="timeline-playhead-head" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
