from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient
from accounts.models import UserRole
from risks.models import (
    Interaction,
    Recommendation,
    RecommendationCategory,
    RecommendationConfidence,
    RecommendationPriority,
    RecommendationSource,
    RiskEvent,
    RiskLevel,
    RiskZoneSummary,
    VideoRiskSummary,
)
from videos.models import Video, VideoStatus

User = get_user_model()


class RisksViewsAndCommandTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.owner = User.objects.create_user(
            username='risk_owner',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.other_operator = User.objects.create_user(
            username='risk_other',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.admin_user = User.objects.create_user(
            username='risk_admin',
            password='password123',
            role=UserRole.ADMINISTRATOR,
        )
        self.authority_user = User.objects.create_user(
            username='risk_authority',
            password='password123',
            role=UserRole.GOVERNMENT_AUTHORITY,
        )

        self.video = Video.objects.create(
            user=self.owner,
            filename='corridor.mp4',
            duration=30.0,
            fps=30.0,
            status=VideoStatus.COMPLETED,
        )
        Interaction.objects.create(
            video=self.video,
            frame_id=10,
            vehicle_1=1,
            vehicle_2=2,
            distance=140.0,
            closing_speed=45.0,
            ttc=1.4,
            minimum_distance=140.0,
        )
        RiskEvent.objects.create(
            video=self.video,
            event_id=1,
            start_time=1.0,
            end_time=2.5,
            risk_level=RiskLevel.HIGH,
            risk_score=0.85,
            ttc=1.4,
            minimum_distance=140.0,
            closing_speed=45.0,
            final_risk='HIGH',
        )
        Recommendation.objects.create(
            video=self.video,
            category=RecommendationCategory.SPEED_MANAGEMENT,
            priority=RecommendationPriority.HIGH,
            confidence=RecommendationConfidence.HIGH,
            title='Speed management warning',
            summary='High closing speeds observed.',
            evidence=['TTC 1.4s'],
            recommended_action='Install speed sign.',
            source=RecommendationSource.RULE_BASED,
        )

    def _risk_urls(self, video_id):
        return [
            f'/api/videos/{video_id}/interactions/',
            f'/api/videos/{video_id}/risk-events/',
            f'/api/videos/{video_id}/risk-summary/',
            f'/api/videos/{video_id}/risk-zones/',
            f'/api/videos/{video_id}/recommendations/',
        ]

    def test_missing_summary_and_zones_are_read_only(self):
        self.client.force_authenticate(user=self.owner)

        summary_res = self.client.get(f'/api/videos/{self.video.id}/risk-summary/')
        self.assertEqual(summary_res.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(VideoRiskSummary.objects.filter(video=self.video).count(), 0)

        zones_res = self.client.get(f'/api/videos/{self.video.id}/risk-zones/')
        self.assertEqual(zones_res.status_code, status.HTTP_200_OK)
        self.assertEqual(zones_res.data, [])
        self.assertEqual(RiskZoneSummary.objects.filter(video=self.video).count(), 0)

    def test_rbac_across_all_five_risks_views(self):
        VideoRiskSummary.objects.create(
            video=self.video,
            overall_risk_score=65.0,
            overall_risk_level=RiskLevel.HIGH,
            total_events=1,
            high_events=1,
            minimum_ttc=1.4,
            minimum_distance=140.0,
            maximum_closing_speed=45.0,
        )
        RiskZoneSummary.objects.create(
            video=self.video,
            zone_id='Zone A',
            zone_risk_score=65.0,
            zone_risk_level=RiskLevel.HIGH,
            total_events=1,
            high_events=1,
        )

        # Unauthorized operator gets 403 Forbidden on all 5 views
        self.client.force_authenticate(user=self.other_operator)
        for url in self._risk_urls(self.video.id):
            res = self.client.get(url)
            self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN, msg=f"Expected 403 for {url}")

        # Nonexistent video returns 404 Not Found
        for url in self._risk_urls(999999):
            res = self.client.get(url)
            self.assertEqual(res.status_code, status.HTTP_404_NOT_FOUND, msg=f"Expected 404 for {url}")

        # Owner, admin, and government authority get 200 OK
        for allowed_user in [self.owner, self.admin_user, self.authority_user]:
            self.client.force_authenticate(user=allowed_user)
            for url in self._risk_urls(self.video.id):
                res = self.client.get(url)
                self.assertEqual(
                    res.status_code,
                    status.HTTP_200_OK,
                    msg=f"Expected 200 for {allowed_user.username} on {url}",
                )

    def test_recalculate_risk_summaries_command(self):
        summary = VideoRiskSummary.objects.create(
            video=self.video,
            overall_risk_score=38.75,
            overall_risk_level=RiskLevel.MEDIUM,
            total_events=0,
            high_events=0,
            medium_events=0,
            low_events=0,
            minimum_ttc=1.25,
            minimum_distance=None,
            maximum_closing_speed=42.0,
        )
        RiskEvent.objects.create(
            video=self.video,
            event_id=2,
            start_time=3.0,
            end_time=4.0,
            risk_level=RiskLevel.MEDIUM,
            risk_score=0.45,
            ttc=0.95,
            minimum_distance=98.5,
            closing_speed=112.0,
            final_risk='MEDIUM',
        )

        call_command('recalculate_risk_summaries')
        summary.refresh_from_db()

        self.assertEqual(summary.total_events, 2)
        self.assertEqual(summary.high_events, 1)
        self.assertEqual(summary.medium_events, 1)
        self.assertEqual(summary.low_events, 0)
        self.assertAlmostEqual(summary.minimum_ttc, 0.95)
        self.assertAlmostEqual(summary.minimum_distance, 98.5)
        self.assertAlmostEqual(summary.maximum_closing_speed, 112.0)
