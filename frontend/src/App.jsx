import { useMemo, useState } from "react";
import VideoPreview from "./components/VideoPreview";
import Timeline from "./components/Timeline";
import { DEFAULT_CAPTION_STYLES, FONT_FAMILIES } from "./captionStyles";

const API = "http://127.0.0.1:8000/api";
const MEDIA = "http://127.0.0.1:8000";

const uid = () => Math.random().toString(36).slice(2, 10);

export default function App() {
  const [file, setFile] = useState(null);
  const [project, setProject] = useState(null);
  const [videoClips, setVideoClips] = useState([]);
  const [audioClips, setAudioClips] = useState([]);
  const [segments, setSegments] = useState([]);

  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [selected, setSelected] = useState(null); // { track, id }

  const [busy, setBusy] = useState("");
  const [audioBusy, setAudioBusy] = useState(false);
  const [bgImage, setBgImage] = useState(null);
  const [bgColor, setBgColor] = useState("#0d0e14");
  const [bgApplied, setBgApplied] = useState(false);
  const [error, setError] = useState("");
  const [download, setDownload] = useState("");

  const [resolution, setResolution] = useState("1080");
  const [customStyles, setCustomStyles] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("qadeer_caption_styles") || "[]");
    } catch {
      return [];
    }
  });
  const allCaptionStyles = useMemo(
    () => [...DEFAULT_CAPTION_STYLES, ...customStyles],
    [customStyles]
  );

  const [captionStyle, setCaptionStyle] = useState({
    styleId: "white-yellow",
    baseColor: "#ffffff",
    activeColor: "#ffe600",
    fontFamily: "Noto Naskh Arabic",
    fontSize: 46,
    position: "bottom",
    bgBox: true,
    bgOpacity: 0.6,
    outline: true,
    bold: true,
  });

  function applyStylePreset(id) {
    const found = allCaptionStyles.find((s) => s.id === id);
    if (!found) return;
    setCaptionStyle((s) => ({
      ...s,
      styleId: found.id,
      baseColor: found.baseColor,
      activeColor: found.activeColor,
    }));
  }

  function saveCustomStyle() {
    const label = window.prompt(
      "Style name (e.g. Purple + Gold):",
      `Custom ${customStyles.length + 1}`
    );
    if (!label || !label.trim()) return;
    const newPreset = {
      id: "custom-" + uid(),
      label: label.trim(),
      baseColor: captionStyle.baseColor,
      activeColor: captionStyle.activeColor,
    };
    const next = [...customStyles, newPreset];
    setCustomStyles(next);
    try {
      localStorage.setItem("qadeer_caption_styles", JSON.stringify(next));
    } catch {}
    setCaptionStyle((s) => ({ ...s, styleId: newPreset.id }));
  }

  const totalDuration = useMemo(() => {
    const vMax = videoClips.reduce(
      (m, c) => Math.max(m, c.timelineStart + c.duration),
      0
    );
    const aMax = audioClips.reduce(
      (m, c) => Math.max(m, c.timelineStart + c.duration),
      0
    );
    const sMax = segments.reduce((m, s) => Math.max(m, s.end || 0), 0);
    return Math.max(vMax, aMax, sMax, project?.duration || 0);
  }, [videoClips, audioClips, segments, project]);

  async function api(url, opts = {}) {
    const r = await fetch(url, opts);
    const d = await r.json();
    if (!r.ok) throw Error(d.error || "Request failed");
    return d;
  }

  async function upload() {
    if (!file) return;
    setBusy("upload");
    setError("");
    setDownload("");
    try {
      const f = new FormData();
      f.append("video", file);
      const d = await api(API + "/upload/", { method: "POST", body: f });
      const dur = Math.max(1, Number(d.duration) || 10);
      setProject(d);
      setVideoClips([
        {
          id: uid(),
          label: d.name,
          timelineStart: 0,
          sourceStart: 0,
          duration: dur,
          maxSourceDuration: dur,
        },
      ]);
      setAudioClips([
        {
          id: uid(),
          label: "Original Audio",
          source: "video",
          timelineStart: 0,
          sourceStart: 0,
          duration: dur,
          maxSourceDuration: dur,
          volume: 100,
          muted: false,
        },
      ]);
      setSegments([]);
      setPlayhead(0);
      setIsPlaying(false);
      setSelected(null);
      setBgApplied(false);
      setBgImage(null);
      setBusy("");
      await transcribe(d.project_id);
      return;
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  }

  async function uploadAudio(audioFile) {
    if (!project || !audioFile) return;
    setAudioBusy(true);
    setError("");
    try {
      const f = new FormData();
      f.append("project_id", project.project_id);
      f.append("audio", audioFile);
      const d = await api(API + "/upload-audio/", { method: "POST", body: f });
      const dur = Math.max(1, Number(d.duration) || 10);
      const newClip = {
        id: uid(),
        label: d.name,
        source: "extra",
        audioUrl: d.audio_url,
        timelineStart: +playhead.toFixed(2),
        sourceStart: 0,
        duration: dur,
        maxSourceDuration: dur,
        volume: 80,
        muted: false,
      };
      setAudioClips((clips) => [...clips, newClip]);
      setSelected({ track: "audio", id: newClip.id });
    } catch (e) {
      setError(e.message);
    }
    setAudioBusy(false);
  }

  async function poll(id, done) {
    const timer = setInterval(async () => {
      try {
        const d = await api(API + "/jobs/" + id + "/");
        if (d.status === "completed") {
          clearInterval(timer);
          setBusy("");
          done(d.result);
        }
        if (d.status === "failed") {
          clearInterval(timer);
          setBusy("");
          setError(d.error);
        }
      } catch (e) {
        clearInterval(timer);
        setBusy("");
        setError(e.message);
      }
    }, 1500);
  }

  async function transcribe(targetProjectId) {
    const pid = targetProjectId || project?.project_id;
    if (!pid) return;
    setBusy("transcribe");
    setError("");
    try {
      const d = await api(API + "/transcribe/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ project_id: pid }),
      });
      poll(d.job_id, (r) =>
        setSegments((r.segments || []).map((s) => ({ ...s, id: uid() })))
      );
    } catch (e) {
      setBusy("");
      setError(e.message);
    }
  }

  async function removeBg() {
    if (!project) return;
    setBusy("remove-bg");
    setError("");
    try {
      const f = new FormData();
      f.append("project_id", project.project_id);
      f.append("bg_color", bgColor);
      if (bgImage) f.append("bg_image", bgImage);
      const d = await api(API + "/remove-bg/", { method: "POST", body: f });
      poll(d.job_id, (r) => {
        setProject((p) => (p ? { ...p, video_url: r.video_url } : p));
        setBgApplied(true);
      });
    } catch (e) {
      setBusy("");
      setError(e.message);
    }
  }

  async function restoreBg() {
    if (!project) return;
    setError("");
    try {
      const f = new FormData();
      f.append("project_id", project.project_id);
      f.append("restore", "true");
      const d = await api(API + "/remove-bg/", { method: "POST", body: f });
      setProject((p) => (p ? { ...p, video_url: d.video_url } : p));
      setBgApplied(false);
    } catch (e) {
      setError(e.message);
    }
  }

  async function render() {
    setBusy("render");
    setError("");
    setDownload("");
    try {
      const d = await api(API + "/render/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          project_id: project.project_id,
          video_clips: videoClips,
          audio_clips: audioClips,
          segments,
          resolution,
          font_size: captionStyle.fontSize,
          font_family: captionStyle.fontFamily,
          base_color: captionStyle.baseColor,
          active_color: captionStyle.activeColor,
          position: captionStyle.position,
          bg_box: captionStyle.bgBox,
          outline: captionStyle.outline,
          bold: captionStyle.bold,
        }),
      });
      poll(d.job_id, (r) => setDownload(MEDIA + r.download_url + "?t=" + Date.now()));
    } catch (e) {
      setBusy("");
      setError(e.message);
    }
  }

  function splitClipList(clips, targetId, atTime) {
    const out = [];
    for (const c of clips) {
      const match = targetId
        ? c.id === targetId
        : atTime > c.timelineStart + 0.3 &&
          atTime < c.timelineStart + c.duration - 0.3;
      if (
        match &&
        atTime > c.timelineStart + 0.3 &&
        atTime < c.timelineStart + c.duration - 0.3
      ) {
        const leftDur = +(atTime - c.timelineStart).toFixed(2);
        const rightDur = +(c.duration - leftDur).toFixed(2);
        out.push({ ...c, duration: leftDur });
        out.push({
          ...c,
          id: uid(),
          timelineStart: +atTime.toFixed(2),
          sourceStart: +(c.sourceStart + leftDur).toFixed(2),
          duration: rightDur,
        });
      } else {
        out.push(c);
      }
    }
    return out;
  }

  function handleSplitAtPlayhead() {
    if (!project) return;
    if (selected?.track === "caption") {
      setSegments((segs) => {
        const out = [];
        for (const s of segs) {
          if (
            s.id === selected.id &&
            playhead > s.start + 0.3 &&
            playhead < s.end - 0.3
          ) {
            out.push({ ...s, end: +playhead.toFixed(2) });
            out.push({
              ...s,
              id: uid(),
              start: +playhead.toFixed(2),
            });
          } else {
            out.push(s);
          }
        }
        return out;
      });
      return;
    }

    if (selected?.track === "audio") {
      setAudioClips((clips) => splitClipList(clips, selected.id, playhead));
      return;
    }

    // Default: split video clip at playhead (and matching video-audio clip if unsplit)
    const targetId = selected?.track === "video" ? selected.id : null;
    setVideoClips((clips) => splitClipList(clips, targetId, playhead));
    if (!targetId) {
      setAudioClips((clips) =>
        clips.some(
          (c) =>
            c.source === "video" &&
            playhead > c.timelineStart + 0.3 &&
            playhead < c.timelineStart + c.duration - 0.3
        )
          ? splitClipList(clips, null, playhead)
          : clips
      );
    }
  }

  function handleDeleteSelected() {
    if (!selected) return;
    if (selected.track === "video") {
      setVideoClips((clips) => clips.filter((c) => c.id !== selected.id));
    } else if (selected.track === "audio") {
      setAudioClips((clips) => clips.filter((c) => c.id !== selected.id));
    } else if (selected.track === "caption") {
      setSegments((segs) => segs.filter((s) => s.id !== selected.id));
    }
    setSelected(null);
  }

  function handleAddCaption() {
    const start = +playhead.toFixed(2);
    const end = +(start + 2.5).toFixed(2);
    const newSeg = { id: uid(), start, end, text: "New caption" };
    setSegments((segs) =>
      [...segs, newSeg].sort((a, b) => a.start - b.start)
    );
    setSelected({ track: "caption", id: newSeg.id });
  }

  const formatTime = (n) => {
    const v = Math.max(0, Number(n) || 0);
    return `${Math.floor(v / 60)
      .toString()
      .padStart(2, "0")}:${(v % 60).toFixed(1).padStart(4, "0")}`;
  };

  const selectedAudioClip =
    selected?.track === "audio"
      ? audioClips.find((c) => c.id === selected.id)
      : null;

  const selectedCaption =
    selected?.track === "caption"
      ? segments.find((s) => s.id === selected.id)
      : null;

  return (
    <main className="container py-4">
      <header className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <small className="text-purple">LOCAL AI VIDEO WORKSPACE</small>
          <h2>✦ Qadeer AI Studio</h2>
          <p className="muted mb-0">
            Multi-track video editor with Urdu AI captions
          </p>
        </div>
        <span className="badge text-bg-success">FREE · LOCAL AI</span>
      </header>

      <div className="row g-3">
        <section className="col-lg-8">
          <VideoPreview
            project={project}
            MEDIA={MEDIA}
            videoClips={videoClips}
            audioClips={audioClips}
            segments={segments}
            playhead={playhead}
            setPlayhead={setPlayhead}
            isPlaying={isPlaying}
            setIsPlaying={setIsPlaying}
            playbackRate={playbackRate}
            setPlaybackRate={setPlaybackRate}
            totalDuration={totalDuration}
            captionStyle={captionStyle}
            onSplitAtPlayhead={handleSplitAtPlayhead}
            formatTime={formatTime}
          />
        </section>

        <aside className="col-lg-4">
          <div className="card p-3 h-100">
            <b>Import media</b>
            <p className="muted small mt-1 mb-2">
              MP4, MOV, WebM, MKV · maximum 1 GB
            </p>
            <input
              className="form-control mb-2"
              type="file"
              accept="video/*"
              onChange={(e) => setFile(e.target.files[0])}
            />
            <button
              className="btn btn-purple w-100"
              disabled={!file || !!busy}
              onClick={upload}
            >
              {busy === "upload" ? "Uploading…" : "Upload video"}
            </button>

            <hr />
            <b>AI tools</b>
            <p className="muted small mt-1 mb-2">
              Whisper speech recognition runs on your computer.
            </p>
            <button
              className="btn btn-outline-light w-100"
              disabled={!project || !!busy}
              onClick={() => transcribe()}
            >
              ✧ Generate Urdu captions
            </button>

            <hr />
            <b>AI Background Remover</b>
            <p className="muted small mt-1 mb-2">
              Remove video background & replace with your photo or color.
            </p>
            <label className="small d-block mb-2">
              Background photo (optional)
              <input
                className="form-control form-control-sm mt-1"
                type="file"
                accept="image/*"
                onChange={(e) => setBgImage(e.target.files[0] || null)}
              />
            </label>
            {!bgImage && (
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="small muted">Or solid color:</span>
                <input
                  type="color"
                  className="form-control form-control-color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  title="Background color"
                />
              </div>
            )}
            <div className="d-flex gap-2">
              <button
                className="btn btn-sm btn-purple flex-grow-1"
                disabled={!project || !!busy}
                onClick={removeBg}
              >
                {busy === "remove-bg"
                  ? "Removing BG…"
                  : bgImage
                  ? "✦ Remove BG & Apply Photo"
                  : "✦ Remove Background"}
              </button>
              {bgApplied && (
                <button
                  className="btn btn-sm btn-outline-secondary"
                  disabled={!!busy}
                  onClick={restoreBg}
                  title="Restore original video"
                >
                  ↺
                </button>
              )}
            </div>

            {/* Selected clip inspector */}
            {selectedAudioClip && (
              <>
                <hr />
                <b>Audio clip: {selectedAudioClip.label}</b>
                <label className="small mt-2 d-block">
                  Volume: {selectedAudioClip.volume ?? 100}%
                  <input
                    type="range"
                    min="0"
                    max="150"
                    value={selectedAudioClip.volume ?? 100}
                    onChange={(e) =>
                      setAudioClips((clips) =>
                        clips.map((c) =>
                          c.id === selectedAudioClip.id
                            ? { ...c, volume: +e.target.value }
                            : c
                        )
                      )
                    }
                    className="form-range mt-1"
                  />
                </label>
                <div className="form-check form-switch mt-1">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    checked={!!selectedAudioClip.muted}
                    onChange={(e) =>
                      setAudioClips((clips) =>
                        clips.map((c) =>
                          c.id === selectedAudioClip.id
                            ? { ...c, muted: e.target.checked }
                            : c
                        )
                      )
                    }
                    id="muteClipSwitch"
                  />
                  <label className="form-check-label small" htmlFor="muteClipSwitch">
                    Mute this clip
                  </label>
                </div>
              </>
            )}

            {selectedCaption && (
              <>
                <hr />
                <b>Selected caption</b>
                <textarea
                  dir="auto"
                  rows={2}
                  className="form-control mt-2"
                  value={selectedCaption.text}
                  onChange={(e) =>
                    setSegments((segs) =>
                      segs.map((s) =>
                        s.id === selectedCaption.id
                          ? { ...s, text: e.target.value }
                          : s
                      )
                    )
                  }
                />
                <small className="muted mt-1">
                  {formatTime(selectedCaption.start)} – {formatTime(selectedCaption.end)}
                </small>
              </>
            )}
          </div>
        </aside>
      </div>

      {/* Multi-track timeline */}
      <Timeline
        project={project}
        videoClips={videoClips}
        setVideoClips={setVideoClips}
        audioClips={audioClips}
        setAudioClips={setAudioClips}
        segments={segments}
        setSegments={setSegments}
        playhead={playhead}
        setPlayhead={setPlayhead}
        totalDuration={totalDuration}
        selected={selected}
        setSelected={setSelected}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onDeleteSelected={handleDeleteSelected}
        onAddCaption={handleAddCaption}
        onUploadAudio={uploadAudio}
        audioBusy={audioBusy}
        formatTime={formatTime}
      />

      {/* Real-time caption styling + Export */}
      <section className="card p-3 mt-3">
        <div className="d-flex justify-content-between align-items-center">
          <b>Real-time caption styling & Export</b>
          <small className="muted">Changes preview live on video</small>
        </div>
        <div className="row g-3 mt-1 align-items-end">
          <label className="col-md-3 col-6 small">
            Font family
            <select
              className="form-select mt-1"
              value={captionStyle.fontFamily}
              onChange={(e) =>
                setCaptionStyle((s) => ({ ...s, fontFamily: e.target.value }))
              }
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label className="col-md-3 col-6 small">
            Caption style preset
            <select
              className="form-select mt-1"
              value={captionStyle.styleId}
              onChange={(e) => applyStylePreset(e.target.value)}
            >
              {allCaptionStyles.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </label>
          <div className="col-md-3 col-6 small">
            <span className="d-block">Colors (Base / Active word)</span>
            <div className="d-flex align-items-center gap-2 mt-1">
              <input
                type="color"
                className="form-control form-control-color"
                value={captionStyle.baseColor}
                onChange={(e) =>
                  setCaptionStyle((s) => ({
                    ...s,
                    styleId: "custom",
                    baseColor: e.target.value,
                  }))
                }
                title="Base sentence color"
              />
              <input
                type="color"
                className="form-control form-control-color"
                value={captionStyle.activeColor || captionStyle.baseColor}
                disabled={!captionStyle.activeColor}
                onChange={(e) =>
                  setCaptionStyle((s) => ({
                    ...s,
                    styleId: "custom",
                    activeColor: e.target.value,
                  }))
                }
                title="Active spoken word color"
              />
              <label className="form-check small mb-0">
                <input
                  type="checkbox"
                  className="form-check-input"
                  checked={!!captionStyle.activeColor}
                  onChange={(e) =>
                    setCaptionStyle((s) => ({
                      ...s,
                      styleId: "custom",
                      activeColor: e.target.checked ? "#ffe600" : null,
                    }))
                  }
                />
                <span className="ms-1">Duo</span>
              </label>
              <button
                type="button"
                className="btn btn-sm btn-outline-light"
                onClick={saveCustomStyle}
                title="Save this color combo as a reusable preset"
              >
                + Save
              </button>
            </div>
          </div>
          <label className="col-md-3 col-6 small">
            Resolution
            <select
              className="form-select mt-1"
              value={resolution}
              onChange={(e) => setResolution(e.target.value)}
            >
              <option value="720">720p</option>
              <option value="1080">1080p</option>
            </select>
          </label>
          <label className="col-md-3 col-6 small">
            Font size ({captionStyle.fontSize}px)
            <input
              className="form-range mt-2"
              type="range"
              min="24"
              max="72"
              value={captionStyle.fontSize}
              onChange={(e) =>
                setCaptionStyle((s) => ({ ...s, fontSize: +e.target.value }))
              }
            />
          </label>
          <label className="col-md-3 col-6 small">
            Position
            <select
              className="form-select mt-1"
              value={captionStyle.position}
              onChange={(e) =>
                setCaptionStyle((s) => ({ ...s, position: e.target.value }))
              }
            >
              <option value="bottom">Bottom</option>
              <option value="middle">Middle</option>
              <option value="top">Top</option>
            </select>
          </label>
          <div className="col-md-6 d-flex flex-wrap gap-3 pb-1">
            <label className="form-check small">
              <input
                type="checkbox"
                className="form-check-input"
                checked={captionStyle.bgBox}
                onChange={(e) =>
                  setCaptionStyle((s) => ({ ...s, bgBox: e.target.checked }))
                }
              />
              <span className="ms-1">Bg box</span>
            </label>
            <label className="form-check small">
              <input
                type="checkbox"
                className="form-check-input"
                checked={captionStyle.outline}
                onChange={(e) =>
                  setCaptionStyle((s) => ({ ...s, outline: e.target.checked }))
                }
              />
              <span className="ms-1">Outline</span>
            </label>
            <label className="form-check small">
              <input
                type="checkbox"
                className="form-check-input"
                checked={captionStyle.bold}
                onChange={(e) =>
                  setCaptionStyle((s) => ({ ...s, bold: e.target.checked }))
                }
              />
              <span className="ms-1">Bold</span>
            </label>
          </div>
        </div>

        <button
          className="btn btn-purple mt-3"
          disabled={!project || !videoClips.length || !!busy}
          onClick={render}
        >
          {busy === "render" ? "Rendering…" : "Render final MP4"}
        </button>

        {download && (
          <div className="alert alert-success mt-3 mb-0">
            Video ready ·{" "}
            <a href={download} download="qadeer-ai-studio.mp4">
              Download MP4
            </a>
          </div>
        )}
      </section>

      {/* Transcript quick-edit list */}
      <section className="card p-3 mt-3">
        <div className="d-flex justify-content-between">
          <b>Caption transcript</b>
          <small className="muted">{segments.length} segments</small>
        </div>
        {segments.length ? (
          segments.map((s, i) => (
            <div className="caption-row" key={s.id || i}>
              <button
                type="button"
                className="btn btn-sm btn-link text-start p-0 muted text-decoration-none"
                onClick={() => setPlayhead(s.start)}
                title="Jump playhead here"
              >
                {formatTime(s.start)} – {formatTime(s.end)}
              </button>
              <input
                dir="auto"
                className="form-control"
                value={s.text}
                onChange={(e) =>
                  setSegments((a) =>
                    a.map((x, j) =>
                      i === j ? { ...x, text: e.target.value } : x
                    )
                  )
                }
              />
              <button
                className="btn btn-sm btn-outline-danger"
                onClick={() =>
                  setSegments((a) => a.filter((x, j) => j !== i))
                }
              >
                ×
              </button>
            </div>
          ))
        ) : (
          <p className="muted small mt-3 mb-0">
            Generate captions or click "+ Caption" on the timeline to edit text here.
          </p>
        )}
      </section>

      {busy && (
        <div className="alert alert-info mt-3">
          Processing: {busy}. Whisper / FFmpeg may take several minutes. Keep
          this tab open.
        </div>
      )}
      {error && <div className="alert alert-danger mt-3">{error}</div>}
      <footer className="text-center muted small mt-4">
        Qadeer AI Studio · Your media stays local
      </footer>
    </main>
  );
}
