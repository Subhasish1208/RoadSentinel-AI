import os
from django.core.exceptions import SuspiciousFileOperation
from rest_framework import serializers
from videos.models import Video


def _normalize_demo_video_path(field_file):
    if not field_file or not field_file.name:
        return None
    normalized = str(field_file.name).strip().replace('\\', '/')
    if normalized.startswith('/demo-videos/'):
        return normalized
    if normalized.startswith('demo-videos/'):
        return f'/{normalized}'
    return None


def _field_file_exists(field_file):
    if not field_file or not field_file.name:
        return False
    if _normalize_demo_video_path(field_file):
        return True
    try:
        return os.path.exists(field_file.path)
    except SuspiciousFileOperation:
        return False
    except (ValueError, NotImplementedError):
        return field_file.storage.exists(field_file.name)


class VideoSerializer(serializers.ModelSerializer):
    processing_job_id = serializers.SerializerMethodField()
    processed_video_url = serializers.SerializerMethodField()
    video_available = serializers.SerializerMethodField()

    class Meta:
        model = Video
        fields = [
            'id', 'filename', 'file', 'processed_video', 'processed_video_url',
            'video_available', 'duration', 'fps', 'resolution',
            'total_frames', 'status', 'created_at', 'updated_at', 'processing_job_id'
        ]
        read_only_fields = [
            'id', 'processed_video', 'duration', 'fps', 'resolution',
            'total_frames', 'status', 'created_at', 'updated_at'
        ]

    def get_processing_job_id(self, obj):
        latest_job = obj.jobs.first()
        return latest_job.id if latest_job else None

    def _resolve_field_url(self, field_file):
        demo_path = _normalize_demo_video_path(field_file)
        if demo_path:
            return demo_path
        if _field_file_exists(field_file):
            return field_file.url
        return None

    def get_processed_video_url(self, obj):
        return self._resolve_field_url(obj.processed_video) or self._resolve_field_url(obj.file)

    def get_video_available(self, obj):
        return self.get_processed_video_url(obj) is not None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        demo_processed = _normalize_demo_video_path(instance.processed_video)
        if demo_processed:
            data['processed_video'] = demo_processed
        demo_file = _normalize_demo_video_path(instance.file)
        if demo_file:
            data['file'] = demo_file
        return data
