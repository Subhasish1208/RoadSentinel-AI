import os
import tempfile
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from accounts.models import UserRole
from videos.models import Video, VideoStatus
from videos.serializers import VideoSerializer

User = get_user_model()


class VideoSerializerTests(TestCase):
    def setUp(self):
        self.temp_media = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_media.cleanup)
        self.override = override_settings(MEDIA_ROOT=self.temp_media.name)
        self.override.enable()
        self.addCleanup(self.override.disable)

        self.user = User.objects.create_user(
            username='video_owner',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )

    def test_returns_processed_video_url_when_processed_video_exists(self):
        video = Video.objects.create(
            user=self.user,
            file=SimpleUploadedFile('raw.mp4', b'raw-video-bytes', content_type='video/mp4'),
            processed_video=SimpleUploadedFile('processed.mp4', b'h264-video-bytes', content_type='video/mp4'),
            filename='raw.mp4',
            status=VideoStatus.COMPLETED,
        )
        data = VideoSerializer(video).data
        self.assertTrue(data['video_available'])
        self.assertEqual(data['processed_video_url'], video.processed_video.url)
        self.assertIn('/processed/', data['processed_video_url'])

    def test_falls_back_to_uploaded_file_when_processed_video_missing_or_unset(self):
        video = Video.objects.create(
            user=self.user,
            file=SimpleUploadedFile('raw.mp4', b'raw-video-bytes', content_type='video/mp4'),
            filename='raw.mp4',
            status=VideoStatus.UPLOADED,
        )
        data = VideoSerializer(video).data
        self.assertTrue(data['video_available'])
        self.assertEqual(data['processed_video_url'], video.file.url)

        # Even if processed_video is set in DB, missing file on disk falls back to obj.file.url
        video.processed_video.name = 'processed/nonexistent_processed.mp4'
        video.save()
        data = VideoSerializer(video).data
        self.assertTrue(data['video_available'])
        self.assertEqual(data['processed_video_url'], video.file.url)

    def test_returns_none_when_files_are_missing_on_disk(self):
        video = Video.objects.create(
            user=self.user,
            file=SimpleUploadedFile('missing.mp4', b'raw-video-bytes', content_type='video/mp4'),
            processed_video=SimpleUploadedFile('missing_proc.mp4', b'proc-bytes', content_type='video/mp4'),
            filename='missing.mp4',
            status=VideoStatus.COMPLETED,
        )
        os.remove(video.file.path)
        os.remove(video.processed_video.path)

        data = VideoSerializer(video).data
        self.assertFalse(data['video_available'])
        self.assertIsNone(data['processed_video_url'])
