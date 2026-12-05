from django.core.management.base import BaseCommand
from risks.metrics import compute_video_risk_metrics
from risks.models import VideoRiskSummary


class Command(BaseCommand):
    help = (
        "Recompute VideoRiskSummary counts and kinematic metrics (minimum_ttc, "
        "minimum_distance, maximum_closing_speed) from real RiskEvent and Interaction records."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--video-id',
            type=int,
            default=None,
            help='Optional video ID to recalculate; defaults to all existing VideoRiskSummary records.',
        )

    def handle(self, *args, **options):
        queryset = VideoRiskSummary.objects.select_related('video').order_by('video_id')
        video_id = options.get('video_id')
        if video_id is not None:
            queryset = queryset.filter(video_id=video_id)

        updated_count = 0
        for summary in queryset:
            metrics = compute_video_risk_metrics(summary.video)
            summary.total_events = metrics['total_events']
            summary.high_events = metrics['high_events']
            summary.medium_events = metrics['medium_events']
            summary.low_events = metrics['low_events']
            summary.minimum_ttc = metrics['minimum_ttc']
            summary.minimum_distance = metrics['minimum_distance']
            summary.maximum_closing_speed = metrics['maximum_closing_speed']
            summary.save(update_fields=[
                'total_events',
                'high_events',
                'medium_events',
                'low_events',
                'minimum_ttc',
                'minimum_distance',
                'maximum_closing_speed',
            ])
            updated_count += 1
            self.stdout.write(
                f"Video #{summary.video_id}: total={summary.total_events}, "
                f"high={summary.high_events}, medium={summary.medium_events}, low={summary.low_events}, "
                f"min_ttc={summary.minimum_ttc}, min_dist={summary.minimum_distance}, "
                f"max_cs={summary.maximum_closing_speed}"
            )

        self.stdout.write(self.style.SUCCESS(f"Recalculated {updated_count} VideoRiskSummary record(s)."))
