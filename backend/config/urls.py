from django.urls import path
from django.conf import settings
from django.conf.urls.static import static
from editor.views import upload_video, upload_audio, transcribe, job_status, render_video, project_detail, remove_background
urlpatterns=[
 path("api/upload/",upload_video), path("api/upload-audio/",upload_audio), path("api/transcribe/",transcribe),
 path("api/remove-bg/",remove_background),
 path("api/jobs/<str:job_id>/",job_status), path("api/render/",render_video),
 path("api/projects/<str:project_id>/",project_detail),
]+static(settings.MEDIA_URL,document_root=settings.MEDIA_ROOT)
