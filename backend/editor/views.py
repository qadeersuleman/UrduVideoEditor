import json, subprocess, threading, uuid
import numpy as np
from pathlib import Path
from django.conf import settings
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

PROJECTS = {}
JOBS = {}
ROOT = Path(settings.MEDIA_ROOT)
ROOT.mkdir(parents=True, exist_ok=True)


def background(job_id, fn):
    JOBS[job_id] = {"status": "processing", "error": None}
    try:
        JOBS[job_id] = {"status": "completed", "result": fn(), "error": None}
    except Exception as e:
        JOBS[job_id] = {"status": "failed", "error": str(e)}


def get_project(pid):
    if pid not in PROJECTS:
        raise ValueError("Project not found. Upload a video first.")
    return PROJECTS[pid]


def probe_duration(path):
    p = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
    )
    return float(p.stdout.strip()) if p.returncode == 0 and p.stdout.strip() else 0.0


def has_audio_stream(path):
    p = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=index",
            "-of",
            "csv=p=0",
            str(path),
        ],
        capture_output=True,
        text=True,
    )
    return p.returncode == 0 and bool(p.stdout.strip())


@csrf_exempt
@require_POST
def upload_video(request):
    f = request.FILES.get("video")
    if not f:
        return JsonResponse({"error": "Choose a video file."}, status=400)
    ext = Path(f.name).suffix.lower()
    if ext not in [".mp4", ".mov", ".webm", ".mkv"]:
        return JsonResponse({"error": "Use MP4, MOV, WebM or MKV."}, status=400)
    if f.size > 1024 * 1024 * 1024:
        return JsonResponse({"error": "Maximum upload size is 1 GB."}, status=400)
    pid = uuid.uuid4().hex[:12]
    folder = ROOT / pid
    folder.mkdir(parents=True)
    path = folder / ("source" + ext)
    with path.open("wb") as out:
        for chunk in f.chunks():
            out.write(chunk)
    duration = probe_duration(path)
    PROJECTS[pid] = {
        "path": str(path),
        "orig_path": str(path),
        "folder": str(folder),
        "name": f.name,
        "duration": duration,
        "segments": [],
        "audio_files": {},
    }
    return JsonResponse(
        {
            "project_id": pid,
            "name": f.name,
            "duration": duration,
            "video_url": f"/media/{pid}/{path.name}",
        }
    )


@csrf_exempt
@require_POST
def upload_audio(request):
    try:
        p = get_project(request.POST.get("project_id"))
    except Exception as e:
        return JsonResponse({"error": str(e)}, status=400)
    f = request.FILES.get("audio")
    if not f:
        return JsonResponse({"error": "Choose an audio file."}, status=400)
    ext = Path(f.name).suffix.lower()
    if ext not in [".mp3", ".wav", ".aac", ".m4a", ".ogg", ".flac"]:
        return JsonResponse(
            {"error": "Use MP3, WAV, AAC, M4A, OGG, or FLAC."}, status=400
        )
    folder = Path(p["folder"])
    aid = uuid.uuid4().hex[:8]
    filename = f"audio_{aid}{ext}"
    path = folder / filename
    with path.open("wb") as out:
        for chunk in f.chunks():
            out.write(chunk)
    duration = probe_duration(path)
    audio_url = f"/media/{folder.name}/{filename}"
    p.setdefault("audio_files", {})[audio_url] = str(path)
    return JsonResponse({"name": f.name, "duration": duration, "audio_url": audio_url})


@csrf_exempt
@require_POST
def transcribe(request):
    try:
        p = get_project(json.loads(request.body).get("project_id"))
    except Exception as e:
        return JsonResponse({"error": str(e)}, status=400)
    jid = uuid.uuid4().hex

    def work():
        from faster_whisper import WhisperModel

        raw = subprocess.check_output(
            [
                "ffmpeg",
                "-v",
                "error",
                "-i",
                p["path"],
                "-vn",
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "s16le",
                "-",
            ]
        )
        audio = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
        model = WhisperModel(
            settings.WHISPER_MODEL,
            device=settings.WHISPER_DEVICE,
            compute_type=settings.WHISPER_COMPUTE_TYPE,
        )
        segs, info = model.transcribe(
            audio,
            language="ur",
            task="transcribe",
            vad_filter=True,
            beam_size=5,
            word_timestamps=True,
        )
        result = []
        for s in segs:
            words = [
                {
                    "word": w.word.strip(),
                    "start": round(float(w.start), 2),
                    "end": round(float(w.end), 2),
                }
                for w in (s.words or [])
                if w.word.strip()
            ]
            result.append(
                {
                    "start": round(float(s.start), 2),
                    "end": round(float(s.end), 2),
                    "text": s.text.strip(),
                    "words": words,
                }
            )
        p["segments"] = result
        return {
            "language": info.language,
            "language_probability": round(info.language_probability, 3),
            "segments": result,
        }

    threading.Thread(target=background, args=(jid, work), daemon=True).start()
    return JsonResponse({"job_id": jid})


def fit_bg_image(img_path, target_w, target_h):
    import cv2
    from PIL import Image, ImageOps

    pil_img = ImageOps.exif_transpose(Image.open(img_path)).convert("RGB")
    src_w, src_h = pil_img.size
    scale = max(target_w / src_w, target_h / src_h)
    new_w, new_h = int(round(src_w * scale)), int(round(src_h * scale))
    pil_img = pil_img.resize((new_w, new_h), Image.Resampling.LANCZOS)
    left = max(0, (new_w - target_w) // 2)
    top = max(0, (new_h - target_h) // 2)
    pil_img = pil_img.crop((left, top, left + target_w, top + target_h))
    rgb = np.array(pil_img)
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def hex_to_bgr(hex_color):
    h = (hex_color or "#00b140").strip().lstrip("#")
    if len(h) != 6:
        return (64, 177, 0)
    try:
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        return (b, g, r)
    except ValueError:
        return (64, 177, 0)


@csrf_exempt
@require_POST
def remove_background(request):
    try:
        p = get_project(request.POST.get("project_id"))
    except Exception as e:
        return JsonResponse({"error": str(e)}, status=400)

    restore = request.POST.get("restore") == "true"
    if restore:
        orig = p.get("orig_path", p["path"])
        p["path"] = orig
        folder = Path(p["folder"])
        return JsonResponse(
            {"restored": True, "video_url": f"/media/{folder.name}/{Path(orig).name}"}
        )

    folder = Path(p["folder"])
    bg_file = request.FILES.get("bg_image")
    bg_path = None
    if bg_file:
        ext = Path(bg_file.name).suffix.lower() or ".jpg"
        if ext not in [".jpg", ".jpeg", ".png", ".webp", ".bmp"]:
            return JsonResponse(
                {"error": "Use JPG, PNG, WebP, or BMP for background photo."},
                status=400,
            )
        bg_path = folder / f"bg_{uuid.uuid4().hex[:6]}{ext}"
        with bg_path.open("wb") as out:
            for chunk in bg_file.chunks():
                out.write(chunk)

    bg_mode = request.POST.get("bg_mode", "transparent")
    bg_color = request.POST.get("bg_color", "#0d0e14")
    if bg_path:
        bg_mode = "photo"
    src_video = p.get("orig_path", p["path"])
    jid = uuid.uuid4().hex

    def work():
        import cv2
        from rembg import new_session, remove

        cap = cv2.VideoCapture(src_video)
        if not cap.isOpened():
            raise RuntimeError("Could not open source video.")

        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        out_w = w - (w % 2)
        out_h = h - (h % 2)

        is_transparent = bg_mode == "transparent"

        if not is_transparent:
            if bg_path:
                bg_bgr = fit_bg_image(bg_path, out_w, out_h).astype(np.float32)
            else:
                b, g, r = hex_to_bgr(bg_color)
                bg_bgr = np.full((out_h, out_w, 3), (b, g, r), dtype=np.float32)

        if is_transparent:
            out_name = f"bg_transparent_{uuid.uuid4().hex[:6]}.webm"
            out_path = folder / out_name
            cmd = [
                "ffmpeg",
                "-y",
                "-f",
                "rawvideo",
                "-vcodec",
                "rawvideo",
                "-pix_fmt",
                "bgra",
                "-s",
                f"{out_w}x{out_h}",
                "-r",
                str(fps),
                "-i",
                "-",
                "-i",
                src_video,
                "-map",
                "0:v:0",
                "-map",
                "1:a?",
                "-c:v",
                "libvpx-vp9",
                "-pix_fmt",
                "yuva420p",
                "-b:v",
                "2M",
                "-deadline",
                "realtime",
                "-cpu-used",
                "4",
                "-c:a",
                "libopus",
                "-b:a",
                "128k",
                "-shortest",
                str(out_path),
            ]
        else:
            out_name = f"bg_removed_{uuid.uuid4().hex[:6]}.mp4"
            out_path = folder / out_name
            cmd = [
                "ffmpeg",
                "-y",
                "-f",
                "rawvideo",
                "-vcodec",
                "rawvideo",
                "-pix_fmt",
                "bgr24",
                "-s",
                f"{out_w}x{out_h}",
                "-r",
                str(fps),
                "-i",
                "-",
                "-i",
                src_video,
                "-map",
                "0:v:0",
                "-map",
                "1:a?",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "22",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(out_path),
            ]

        proc = subprocess.Popen(
            cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
        )
        session = new_session("u2netp")

        try:
            while True:
                ret, frame = cap.read()
                if not ret:
                    break
                if frame.shape[1] != out_w or frame.shape[0] != out_h:
                    frame = frame[:out_h, :out_w]
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                mask = remove(rgb, session=session, only_mask=True)
                if mask.ndim == 3:
                    mask = mask[:, :, 0]
                mask = cv2.GaussianBlur(mask, (3, 3), 0)
                if is_transparent:
                    bgra = np.dstack([frame, mask]).astype(np.uint8)
                    proc.stdin.write(bgra.tobytes())
                else:
                    alpha = (mask.astype(np.float32) / 255.0)[:, :, None]
                    comp = frame.astype(np.float32) * alpha + bg_bgr * (1.0 - alpha)
                    proc.stdin.write(np.clip(comp, 0, 255).astype(np.uint8).tobytes())
        finally:
            cap.release()
            if proc.stdin:
                proc.stdin.close()

        _, stderr = proc.communicate()
        if proc.returncode:
            raise RuntimeError(stderr.decode("utf-8", errors="ignore")[-2000:])

        p["path"] = str(out_path)
        return {
            "video_url": f"/media/{folder.name}/{out_name}",
            "transparent": is_transparent,
        }

    threading.Thread(target=background, args=(jid, work), daemon=True).start()
    return JsonResponse({"job_id": jid})


@require_GET
def job_status(request, job_id):
    if job_id not in JOBS:
        return JsonResponse({"error": "Job not found"}, status=404)
    return JsonResponse(JOBS[job_id])


@require_GET
def project_detail(request, project_id):
    try:
        p = get_project(project_id)
        return JsonResponse(
            {
                "project_id": project_id,
                "name": p["name"],
                "duration": p["duration"],
                "segments": p["segments"],
            }
        )
    except Exception as e:
        return JsonResponse({"error": str(e)}, status=404)


def ass_time(t):
    t = max(0, float(t))
    return f"{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}"


def escape_ass(text):
    return (
        str(text)
        .replace("\\", "\\\\")
        .replace("{", "\\{")
        .replace("}", "\\}")
        .replace("\n", r"\N")
    )


def hex_to_ass(hex_color, fallback="&H00FFFFFF"):
    if not hex_color or not isinstance(hex_color, str):
        return fallback
    h = hex_color.strip().lstrip("#")
    if len(h) != 6:
        return fallback
    try:
        r, g, b = h[0:2], h[2:4], h[4:6]
        int(h, 16)
        return f"&H00{b.upper()}{g.upper()}{r.upper()}"
    except ValueError:
        return fallback


def write_ass(ass_path, segs, d):
    size = max(18, min(90, int(d.get("font_size", 46))))
    colors = {
        "yellow": "&H0000FFFF",
        "white": "&H00FFFFFF",
        "green": "&H0000FF00",
        "cyan": "&H00FFFF00",
        "white-yellow": "&H00FFFFFF",
    }
    base_hex = d.get("base_color")
    active_hex = d.get("active_color")
    mode = d.get("color", "white-yellow")

    if base_hex:
        base_ass = hex_to_ass(base_hex, "&H00FFFFFF")
    else:
        base_ass = colors.get(mode, "&H00FFFFFF")

    if active_hex:
        active_ass = hex_to_ass(active_hex, "&H0000FFFF")
        is_duo = True
    elif mode == "white-yellow" and not base_hex:
        active_ass = "&H0000FFFF"
        is_duo = True
    else:
        active_ass = None
        is_duo = False

    align = {"bottom": 2, "middle": 5, "top": 8}.get(d.get("position"), 2)
    bold = -1 if d.get("bold", True) else 0
    outline = 3 if d.get("outline", True) else 0
    border_style = 3 if d.get("bg_box", True) else 1
    back_color = "&H99000000" if d.get("bg_box", True) else "&H00000000"
    font = str(d.get("font_family") or settings.FONT_NAME).replace(",", "").strip() or "Noto Naskh Arabic"

    header = (
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n"
        "WrapStyle: 2\nScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, "
        "OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, "
        "Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Default,{font},{size},{base_ass},&H000000FF,&H00000000,{back_color},"
        f"{bold},0,0,0,100,100,0,0,{border_style},{outline},1,{align},70,70,55,1\n\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    lines = [header]
    for s in segs:
        try:
            raw_text = str(s.get("text", "")).strip()
            if not raw_text:
                continue
            start = float(s["start"])
            end = max(float(s["end"]), start + 0.1)

            if is_duo:
                raw_words = s.get("words") or []
                joined = " ".join(
                    str(w.get("word", "")).strip() for w in raw_words if str(w.get("word", "")).strip()
                )
                if raw_words and joined == raw_text:
                    word_items = [
                        {
                            "word": str(w["word"]).strip(),
                            "start": float(w["start"]),
                            "end": float(w["end"]),
                        }
                        for w in raw_words
                        if str(w.get("word", "")).strip()
                    ]
                else:
                    tokens = raw_text.split()
                    step = (end - start) / max(1, len(tokens))
                    word_items = [
                        {
                            "word": tok,
                            "start": start + idx * step,
                            "end": start + (idx + 1) * step,
                        }
                        for idx, tok in enumerate(tokens)
                    ]

                for idx, w in enumerate(word_items):
                    w_start = max(start, w["start"])
                    w_end = (
                        word_items[idx + 1]["start"]
                        if idx + 1 < len(word_items)
                        else end
                    )
                    w_end = max(w_start + 0.05, w_end)
                    parts = []
                    for j, item in enumerate(word_items):
                        esc = escape_ass(item["word"])
                        if j == idx:
                            parts.append(f"{{\\c{active_ass}&}}{esc}{{\\c{base_ass}&}}")
                        else:
                            parts.append(esc)
                    lines.append(
                        f"Dialogue: 0,{ass_time(w_start)},{ass_time(w_end)},Default,,0,0,0,,{' '.join(parts)}\n"
                    )
            else:
                text = escape_ass(raw_text)
                lines.append(
                    f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Default,,0,0,0,,{text}\n"
                )
        except (KeyError, ValueError, TypeError):
            continue
    ass_path.write_text("".join(lines), encoding="utf-8")


@csrf_exempt
@require_POST
def render_video(request):
    try:
        d = json.loads(request.body)
        p = get_project(d.get("project_id"))
        segs = d.get("segments", p["segments"])
        if not isinstance(segs, list):
            raise ValueError("segments must be a list")
        video_clips = d.get("video_clips") or []
        audio_clips = d.get("audio_clips") or []
        jid = uuid.uuid4().hex

        def work():
            folder = Path(p["folder"])
            ass = folder / "captions.ass"
            out = folder / "final.mp4"
            write_ass(ass, segs, d)
            height = "720" if str(d.get("resolution")) == "720" else "1080"

            # Simple fallback if no timeline clips were provided
            if not video_clips:
                vf = f"scale=-2:{height},subtitles={ass.as_posix()}"
                cmd = [
                    "ffmpeg",
                    "-y",
                    "-i",
                    p["path"],
                    "-vf",
                    vf,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "192k",
                    "-movflags",
                    "+faststart",
                    str(out),
                ]
                proc = subprocess.run(cmd, capture_output=True, text=True)
                if proc.returncode:
                    raise RuntimeError(proc.stderr[-2000:])
                return {"download_url": f"/media/{folder.name}/final.mp4"}

            # Multi-track timeline render
            sorted_v = sorted(video_clips, key=lambda c: float(c.get("timelineStart", 0)))
            inputs = ["-i", p["path"]]
            extra_input_map = {}

            for ac in audio_clips:
                if ac.get("source") == "extra" and ac.get("audioUrl"):
                    url = ac["audioUrl"]
                    if url not in extra_input_map:
                        local_path = p.get("audio_files", {}).get(url)
                        if local_path and Path(local_path).exists():
                            extra_input_map[url] = len(inputs) // 2
                            inputs.extend(["-i", local_path])

            filters = []
            v_labels = []
            for idx, vc in enumerate(sorted_v):
                src_start = max(0.0, float(vc.get("sourceStart", 0)))
                dur = max(0.1, float(vc.get("duration", 1)))
                lbl = f"v{idx}"
                filters.append(
                    f"[0:v]trim=start={src_start}:duration={dur},setpts=PTS-STARTPTS[{lbl}]"
                )
                v_labels.append(f"[{lbl}]")

            if len(v_labels) == 1:
                v_base = v_labels[0]
            else:
                filters.append(
                    f"{''.join(v_labels)}concat=n={len(v_labels)}:v=1:a=0[vconcat]"
                )
                v_base = "[vconcat]"

            filters.append(
                f"{v_base}scale=-2:{height},subtitles={ass.as_posix()}[vout]"
            )

            # Audio mixing
            video_has_audio = has_audio_stream(p["path"])
            a_labels = []
            for idx, ac in enumerate(audio_clips):
                if ac.get("muted") or float(ac.get("volume", 100)) <= 0:
                    continue
                is_extra = ac.get("source") == "extra"
                if is_extra:
                    in_idx = extra_input_map.get(ac.get("audioUrl"))
                    if in_idx is None:
                        continue
                else:
                    if not video_has_audio:
                        continue
                    in_idx = 0

                src_start = max(0.0, float(ac.get("sourceStart", 0)))
                dur = max(0.1, float(ac.get("duration", 1)))
                delay_ms = max(0, int(round(float(ac.get("timelineStart", 0)) * 1000)))
                vol = max(0.0, min(2.0, float(ac.get("volume", 100)) / 100.0))
                lbl = f"a{idx}"
                filters.append(
                    f"[{in_idx}:a]atrim=start={src_start}:duration={dur},"
                    f"asetpts=PTS-STARTPTS,volume={vol},adelay={delay_ms}|{delay_ms}[{lbl}]"
                )
                a_labels.append(f"[{lbl}]")

            cmd = ["ffmpeg", "-y", *inputs]
            if a_labels:
                if len(a_labels) == 1:
                    filters.append(f"{a_labels[0]}anull[aout]")
                else:
                    filters.append(
                        f"{''.join(a_labels)}amix=inputs={len(a_labels)}:duration=longest:dropout_transition=0[aout]"
                    )
                cmd.extend(
                    [
                        "-filter_complex",
                        ";".join(filters),
                        "-map",
                        "[vout]",
                        "-map",
                        "[aout]",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "192k",
                    ]
                )
            else:
                cmd.extend(["-filter_complex", ";".join(filters), "-map", "[vout]", "-an"])

            cmd.extend(
                [
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-movflags",
                    "+faststart",
                    str(out),
                ]
            )
            proc = subprocess.run(cmd, capture_output=True, text=True)
            if proc.returncode:
                raise RuntimeError(proc.stderr[-2000:])
            return {"download_url": f"/media/{folder.name}/final.mp4"}

        threading.Thread(target=background, args=(jid, work), daemon=True).start()
        return JsonResponse({"job_id": jid})
    except Exception as e:
        return JsonResponse({"error": str(e)}, status=400)
