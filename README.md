# Qadeer AI Studio
Local-first Urdu AI video editor MVP.

## Requirements
Python 3.10–3.12, Node 20+, FFmpeg and FFprobe.
On Kali/Debian: `sudo apt update && sudo apt install -y ffmpeg python3-venv python3-dev build-essential`

## Backend
```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python manage.py migrate
python manage.py runserver
```
Whisper downloads its model on first transcription. Set `WHISPER_MODEL=base` for lower memory use.

## Frontend (second terminal)
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173

Upload a video, generate Urdu captions, correct the transcript, choose styling and render MP4.
This is an MVP: jobs are in-memory threads, not production job queues. Urdu font availability depends on your system; install Noto Naskh Arabic / Noto Nastaliq Urdu and set `FONT_NAME` in backend/.env. Keep your browser open while rendering. Large videos require RAM, disk space and CPU time.
