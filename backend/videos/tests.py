import os
import tempfile
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient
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

    def test_returns_static_demo_video_path_directly(self):
        video = Video.objects.create(
            user=self.user,
            filename='clip-03.mp4',
            status=VideoStatus.COMPLETED,
        )
        video.processed_video.name = '/demo-videos/clip-03.mp4'
        video.save()

        data = VideoSerializer(video).data
        self.assertTrue(data['video_available'])
        self.assertEqual(data['processed_video'], '/demo-videos/clip-03.mp4')
        self.assertEqual(data['processed_video_url'], '/demo-videos/clip-03.mp4')
        self.assertIsNone(data['file'])

        # Also normalize demo-videos/... without leading slash
        video.processed_video.name = 'demo-videos/clip-03.mp4'
        video.save()
        data_no_slash = VideoSerializer(video).data
        self.assertTrue(data_no_slash['video_available'])
        self.assertEqual(data_no_slash['processed_video'], '/demo-videos/clip-03.mp4')
        self.assertEqual(data_no_slash['processed_video_url'], '/demo-videos/clip-03.mp4')


class VideoViewSetRBACAndValidationTests(TestCase):
    def setUp(self):
        self.temp_media = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_media.cleanup)
        self.override = override_settings(MEDIA_ROOT=self.temp_media.name)
        self.override.enable()
        self.addCleanup(self.override.disable)

        self.client = APIClient()
        self.operator = User.objects.create_user(
            username='vid_rbac_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.authority = User.objects.create_user(
            username='vid_rbac_auth',
            password='password123',
            role=UserRole.GOVERNMENT_AUTHORITY,
        )
        self.video = Video.objects.create(
            user=self.operator,
            file=SimpleUploadedFile('rbac.mp4', b'video-bytes', content_type='video/mp4'),
            filename='rbac.mp4',
            status=VideoStatus.COMPLETED,
        )

    def test_authority_can_read_but_gets_403_on_video_upload_and_delete(self):
        self.client.force_authenticate(user=self.authority)

        list_res = self.client.get('/api/videos/')
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)

        upload_file = SimpleUploadedFile('blocked.mp4', b'video-bytes', content_type='video/mp4')
        post_res = self.client.post('/api/videos/', {'file': upload_file}, format='multipart')
        self.assertEqual(post_res.status_code, status.HTTP_403_FORBIDDEN)

        del_res = self.client.delete(f'/api/videos/{self.video.id}/')
        self.assertEqual(del_res.status_code, status.HTTP_403_FORBIDDEN)

    @override_settings(MAX_UPLOAD_MB=1)
    def test_upload_exceeding_max_size_returns_400(self):
        self.client.force_authenticate(user=self.operator)
        oversized = SimpleUploadedFile(
            'too_big.mp4',
            b'0' * (1024 * 1024 + 64),
            content_type='video/mp4',
        )
        res = self.client.post('/api/videos/', {'file': oversized}, format='multipart')
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(res.data.get('error'), 'FILE_TOO_LARGE')
