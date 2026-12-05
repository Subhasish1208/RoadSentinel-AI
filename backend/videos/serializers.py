import os
from rest_framework import serializers
from videos.models import Video


def _field_file_exists(field_file):
    if not field_file or not field_file.name:
        return False
    try:
        return os.path.exists(field_file.path)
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

    def get_processed_video_url(self, obj):
        if _field_file_exists(obj.processed_video):
            return obj.processed_video.url
        if _field_file_exists(obj.file):
            return obj.file.url
        return None

    def get_video_available(self, obj):
        return self.get_processed_video_url(obj) is not None
