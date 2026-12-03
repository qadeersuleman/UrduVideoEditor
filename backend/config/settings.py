import os
from pathlib import Path
from dotenv import load_dotenv
BASE_DIR=Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR/".env")
SECRET_KEY=os.getenv("DJANGO_SECRET_KEY","dev-only-change-me")
DEBUG=os.getenv("DEBUG","True").lower()=="true"
ALLOWED_HOSTS=["127.0.0.1","localhost"]
INSTALLED_APPS=["django.contrib.contenttypes","django.contrib.staticfiles","corsheaders","rest_framework","editor"]
MIDDLEWARE=["django.middleware.security.SecurityMiddleware","corsheaders.middleware.CorsMiddleware","django.middleware.common.CommonMiddleware"]
ROOT_URLCONF="config.urls"
TEMPLATES=[]
WSGI_APPLICATION="config.wsgi.application"
DATABASES={"default":{"ENGINE":"django.db.backends.sqlite3","NAME":BASE_DIR/"db.sqlite3"}}
LANGUAGE_CODE="en-us"
TIME_ZONE="Asia/Karachi"
USE_I18N=True
USE_TZ=True
STATIC_URL="static/"
MEDIA_URL="/media/"
MEDIA_ROOT=BASE_DIR/"media"
CORS_ALLOWED_ORIGINS=["http://localhost:5173"]
REST_FRAMEWORK={"DEFAULT_RENDERER_CLASSES":["rest_framework.renderers.JSONRenderer"]}
WHISPER_MODEL=os.getenv("WHISPER_MODEL","small")
WHISPER_DEVICE=os.getenv("WHISPER_DEVICE","cpu")
WHISPER_COMPUTE_TYPE=os.getenv("WHISPER_COMPUTE_TYPE","int8")
FONT_NAME=os.getenv("FONT_NAME","Noto Naskh Arabic")
