import csv
import io
import tempfile
from unittest.mock import patch
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table
from rest_framework import status
from rest_framework.test import APIClient
from accounts.models import UserRole
from reports.models import Report, ReportType
from risks.models import (
    Recommendation,
    RecommendationCategory,
    RecommendationConfidence,
    RecommendationPriority,
    RecommendationSource,
    RiskEvent,
    RiskLevel,
    VideoRiskSummary,
)
from videos.models import Video, VideoStatus

User = get_user_model()


class ReportsViewsTestCase(TestCase):
    def setUp(self):
        self.temp_media = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_media.cleanup)
        self.override = override_settings(MEDIA_ROOT=self.temp_media.name)
        self.override.enable()
        self.addCleanup(self.override.disable)

        self.client = APIClient()
        self.owner = User.objects.create_user(
            username='owner_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.other_operator = User.objects.create_user(
            username='other_op',
            password='password123',
            role=UserRole.TRAFFIC_OPERATOR,
        )
        self.admin_user = User.objects.create_user(
            username='admin_user',
            password='password123',
            role=UserRole.ADMINISTRATOR,
        )
        self.authority_user = User.objects.create_user(
            username='authority_user',
            password='password123',
            role=UserRole.GOVERNMENT_AUTHORITY,
        )

        self.video = Video.objects.create(
            user=self.owner,
            filename='highway_&_ramp.mp4',
            duration=42.5,
            fps=30.0,
            resolution='1920x1080',
            total_frames=1275,
            status=VideoStatus.COMPLETED,
        )
        VideoRiskSummary.objects.create(
            video=self.video,
            overall_risk_score=64.2,
            overall_risk_level=RiskLevel.HIGH,
            total_events=2,
            high_events=1,
            medium_events=1,
            low_events=0,
            minimum_ttc=1.15,
            minimum_distance=14.5,
            maximum_closing_speed=38.4,
            dominant_risk_patterns=['Short TTC < 1.5s', 'High closing speed'],
        )
        RiskEvent.objects.create(
            video=self.video,
            event_id=101,
            start_time=5.0,
            end_time=7.2,
            risk_level=RiskLevel.HIGH,
            risk_score=85.5,
            ttc=1.15,
            minimum_distance=14.5,
            closing_speed=38.4,
            final_risk='HIGH',
            decision_source='Rule_Override & Hybrid',
        )
        Recommendation.objects.create(
            video=self.video,
            category=RecommendationCategory.SPEED_MANAGEMENT,
            priority=RecommendationPriority.HIGH,
            confidence=RecommendationConfidence.HIGH,
            title='Install radar speed sign, and rumble strips',
            summary='High closing speeds observed near merge & ramp.',
            evidence=['TTC < 1.5s', 'Closing speed 38.4 px/s'],
            recommended_action='Deploy dynamic speed feedback sign.',
            limitations='Daytime observation only.',
            source=RecommendationSource.RULE_BASED,
        )

    def test_generate_and_download_pdf_report(self):
        self.client.force_authenticate(user=self.owner)
        res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        report_id = res.data['id']
        report = Report.objects.get(id=report_id)
        self.assertEqual(report.report_type, ReportType.PDF)

        with open(report.file.path, 'rb') as f:
            pdf_bytes = f.read()
        self.assertTrue(pdf_bytes.startswith(b'%PDF-'))
        self.assertGreater(len(pdf_bytes), 500)

        dl_res = self.client.get(f'/api/reports/{report_id}/download/')
        self.assertEqual(dl_res.status_code, status.HTTP_200_OK)
        self.assertEqual(dl_res['Content-Type'], 'application/pdf')
        dl_bytes = b''.join(dl_res.streaming_content)
        dl_res.close()
        self.assertTrue(dl_bytes.startswith(b'%PDF-'))

    def test_generate_pdf_without_summary_or_records(self):
        empty_video = Video.objects.create(
            user=self.owner,
            filename='empty_scene.mp4',
            duration=10.0,
            fps=25.0,
            status=VideoStatus.COMPLETED,
        )
        self.client.force_authenticate(user=self.owner)
        res = self.client.post(f'/api/videos/{empty_video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        report = Report.objects.get(id=res.data['id'])
        with open(report.file.path, 'rb') as f:
            self.assertTrue(f.read().startswith(b'%PDF-'))

    def test_generate_and_download_csv_escapes_commas(self):
        self.client.force_authenticate(user=self.owner)
        res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'CSV'}, format='json')
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        report_id = res.data['id']

        dl_res = self.client.get(f'/api/reports/{report_id}/download/')
        self.assertEqual(dl_res.status_code, status.HTTP_200_OK)
        self.assertTrue(dl_res['Content-Type'].startswith('text/csv'))
        csv_text = b''.join(dl_res.streaming_content).decode('utf-8')
        dl_res.close()

        rows = list(csv.reader(io.StringIO(csv_text)))
        rec_rows = [row for row in rows if row and row[0] == 'Recommendation']
        self.assertEqual(len(rec_rows), 1)
        self.assertEqual(len(rec_rows[0]), 6)
        self.assertEqual(rec_rows[0][4], 'Install radar speed sign, and rumble strips')

    def test_access_control_denies_other_operator(self):
        self.client.force_authenticate(user=self.owner)
        create_res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'PDF'}, format='json')
        report_id = create_res.data['id']

        self.client.force_authenticate(user=self.other_operator)
        gen_res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(gen_res.status_code, status.HTTP_403_FORBIDDEN)

        detail_res = self.client.get(f'/api/reports/{report_id}/')
        self.assertEqual(detail_res.status_code, status.HTTP_404_NOT_FOUND)

        dl_res = self.client.get(f'/api/reports/{report_id}/download/')
        self.assertEqual(dl_res.status_code, status.HTTP_403_FORBIDDEN)

    def test_access_control_allows_admin_and_authority(self):
        self.client.force_authenticate(user=self.owner)
        create_res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'PDF'}, format='json')
        report_id = create_res.data['id']

        for privileged_user in [self.admin_user, self.authority_user]:
            self.client.force_authenticate(user=privileged_user)

            gen_res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'CSV'}, format='json')
            self.assertEqual(gen_res.status_code, status.HTTP_201_CREATED)

            detail_res = self.client.get(f'/api/reports/{report_id}/')
            self.assertEqual(detail_res.status_code, status.HTTP_200_OK)

            dl_res = self.client.get(f'/api/reports/{report_id}/download/')
            self.assertEqual(dl_res.status_code, status.HTTP_200_OK)
            self.assertEqual(dl_res['Content-Type'], 'application/pdf')
            dl_res.close()

    def test_report_list_access_control(self):
        other_video = Video.objects.create(
            user=self.other_operator,
            filename='other_intersection.mp4',
            duration=20.0,
            fps=30.0,
            status=VideoStatus.COMPLETED,
        )
        self.client.force_authenticate(user=self.owner)
        own_res = self.client.post(f'/api/videos/{self.video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(own_res.status_code, status.HTTP_201_CREATED)
        own_report_id = own_res.data['id']

        self.client.force_authenticate(user=self.other_operator)
        other_res = self.client.post(f'/api/videos/{other_video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(other_res.status_code, status.HTTP_201_CREATED)
        other_report_id = other_res.data['id']

        list_other = self.client.get('/api/reports/')
        self.assertEqual(list_other.status_code, status.HTTP_200_OK)
        self.assertEqual([r['id'] for r in list_other.data['results']], [other_report_id])

        self.client.force_authenticate(user=self.owner)
        list_owner = self.client.get('/api/reports/')
        self.assertEqual(list_owner.status_code, status.HTTP_200_OK)
        self.assertEqual([r['id'] for r in list_owner.data['results']], [own_report_id])

        for privileged_user in [self.admin_user, self.authority_user]:
            self.client.force_authenticate(user=privileged_user)
            list_priv = self.client.get('/api/reports/')
            self.assertEqual(list_priv.status_code, status.HTTP_200_OK)
            self.assertEqual(
                {r['id'] for r in list_priv.data['results']},
                {own_report_id, other_report_id},
            )

    def test_pdf_caps_events_at_50_ordered_by_severity_and_score_while_csv_exports_all(self):
        bulk_video = Video.objects.create(
            user=self.owner,
            filename='busy_highway.mp4',
            duration=120.0,
            fps=30.0,
            status=VideoStatus.COMPLETED,
        )
        events_to_create = []
        # 20 LOW (scores 10..29), 20 MEDIUM (scores 40..59), 20 HIGH (scores 70..89) -> 60 total
        for i in range(20):
            events_to_create.append(RiskEvent(
                video=bulk_video,
                event_id=1000 + i,
                start_time=float(i),
                end_time=float(i) + 0.5,
                risk_level=RiskLevel.LOW,
                risk_score=10.0 + i,
                final_risk='LOW',
                decision_source='Rule_Override',
            ))
            events_to_create.append(RiskEvent(
                video=bulk_video,
                event_id=2000 + i,
                start_time=float(20 + i),
                end_time=float(20 + i) + 0.5,
                risk_level=RiskLevel.MEDIUM,
                risk_score=40.0 + i,
                final_risk='MEDIUM',
                decision_source='Rule_Override',
            ))
            events_to_create.append(RiskEvent(
                video=bulk_video,
                event_id=3000 + i,
                start_time=float(40 + i),
                end_time=float(40 + i) + 0.5,
                risk_level=RiskLevel.HIGH,
                risk_score=70.0 + i,
                final_risk='HIGH',
                decision_source='Rule_Override',
            ))
        RiskEvent.objects.bulk_create(events_to_create)

        captured_story = []
        orig_build = SimpleDocTemplate.build

        def capture_build(doc_self, flowables, *args, **kwargs):
            captured_story.extend(flowables)
            return orig_build(doc_self, flowables, *args, **kwargs)

        self.client.force_authenticate(user=self.owner)
        with patch.object(SimpleDocTemplate, 'build', autospec=True, side_effect=capture_build):
            pdf_res = self.client.post(f'/api/videos/{bulk_video.id}/reports/', {'report_type': 'PDF'}, format='json')
        self.assertEqual(pdf_res.status_code, status.HTTP_201_CREATED)

        tables = [f for f in captured_story if isinstance(f, Table)]
        events_table = tables[-1]
        # 1 header row + 50 capped event rows
        self.assertEqual(len(events_table._cellvalues), 51)

        data_rows = events_table._cellvalues[1:]
        # First 20 rows: HIGH ordered from 89.00 down to 70.00
        self.assertTrue(all(row[1] == 'HIGH' for row in data_rows[:20]))
        self.assertEqual([row[2] for row in data_rows[:20]], [f"{89 - i:.2f}" for i in range(20)])
        # Next 20 rows: MEDIUM ordered from 59.00 down to 40.00
        self.assertTrue(all(row[1] == 'MEDIUM' for row in data_rows[20:40]))
        self.assertEqual([row[2] for row in data_rows[20:40]], [f"{59 - i:.2f}" for i in range(20)])
        # Remaining 10 rows: LOW ordered from 29.00 down to 20.00
        self.assertTrue(all(row[1] == 'LOW' for row in data_rows[40:50]))
        self.assertEqual([row[2] for row in data_rows[40:50]], [f"{29 - i:.2f}" for i in range(10)])

        paragraphs = [f.text for f in captured_story if isinstance(f, Paragraph)]
        self.assertTrue(any('CSV export' in text and '60' in text for text in paragraphs))

        csv_res = self.client.post(f'/api/videos/{bulk_video.id}/reports/', {'report_type': 'CSV'}, format='json')
        self.assertEqual(csv_res.status_code, status.HTTP_201_CREATED)
        dl_res = self.client.get(f"/api/reports/{csv_res.data['id']}/download/")
        self.assertEqual(dl_res.status_code, status.HTTP_200_OK)
        csv_text = b''.join(dl_res.streaming_content).decode('utf-8')
        dl_res.close()

        csv_rows = list(csv.reader(io.StringIO(csv_text)))
        event_csv_rows = [row for row in csv_rows if row and row[0] == 'RiskEvent']
        self.assertEqual(len(event_csv_rows), 60)
