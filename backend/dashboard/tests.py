from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient
from accounts.models import UserRole
from risks.models import Interaction
from videos.models import Video, VideoStatus

User = get_user_model()


class DashboardSummaryViewTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.operator = User.objects.create_user(
            username='dash_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.other_operator = User.objects.create_user(
            username='dash_other',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.admin_user = User.objects.create_user(
            username='dash_admin',
            password='password123',
            role=UserRole.ADMINISTRATOR,
        )
        self.authority_user = User.objects.create_user(
            username='dash_authority',
            password='password123',
            role=UserRole.GOVERNMENT_AUTHORITY,
        )

        self.video_1 = Video.objects.create(
            user=self.operator,
            filename='v1.mp4',
            status=VideoStatus.COMPLETED,
        )
        self.video_2 = Video.objects.create(
            user=self.other_operator,
            filename='v2.mp4',
            status=VideoStatus.COMPLETED,
        )

        # Interactions with minimum_distance=None should fall back to distance via Coalesce
        Interaction.objects.create(
            video=self.video_1, frame_id=1, vehicle_1=1, vehicle_2=2,
            distance=100.0, minimum_distance=None, ttc=2.0,
        )
        Interaction.objects.create(
            video=self.video_1, frame_id=2, vehicle_1=1, vehicle_2=2,
            distance=200.0, minimum_distance=None, ttc=4.0,
        )
        Interaction.objects.create(
            video=self.video_1, frame_id=3, vehicle_1=1, vehicle_2=2,
            distance=300.0, minimum_distance=60.0, ttc=1.5,
        )
        # Other operator interaction
        Interaction.objects.create(
            video=self.video_2, frame_id=1, vehicle_1=3, vehicle_2=4,
            distance=440.0, minimum_distance=None, ttc=2.5,
        )

    def test_avg_minimum_distance_uses_coalesce_for_operator(self):
        self.client.force_authenticate(user=self.operator)
        res = self.client.get('/api/dashboard/summary/')
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data['total_videos'], 1)
        # (100 + 200 + 60) / 3 = 120.0
        self.assertEqual(res.data['averages']['avg_minimum_distance'], 120.0)

    def test_authority_and_admin_have_full_dashboard_visibility(self):
        for privileged_user in [self.admin_user, self.authority_user]:
            self.client.force_authenticate(user=privileged_user)
            res = self.client.get('/api/dashboard/summary/')
            self.assertEqual(res.status_code, status.HTTP_200_OK)
            self.assertEqual(res.data['total_videos'], 2)
            # (100 + 200 + 60 + 440) / 4 = 200.0
            self.assertEqual(res.data['averages']['avg_minimum_distance'], 200.0)
