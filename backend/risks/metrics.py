from django.db.models import Avg, Max, Min, Q
from django.db.models.functions import Coalesce
from risks.models import Interaction, RiskEvent


def compute_video_risk_metrics(video):
    """Compute real event counts and kinematic summary metrics for a video."""
    events_qs = RiskEvent.objects.filter(video=video)
    interactions_qs = Interaction.objects.filter(video=video)

    total_events = events_qs.count()
    high_events = events_qs.filter(risk_level='HIGH').count()
    medium_events = events_qs.filter(risk_level='MEDIUM').count()
    low_events = events_qs.filter(risk_level='LOW').count()

    event_aggs = events_qs.aggregate(
        min_ttc=Min('ttc', filter=Q(ttc__gt=0)),
        min_dist=Min('minimum_distance', filter=Q(minimum_distance__gt=0)),
        max_cs=Max('closing_speed'),
        avg_risk=Avg('risk_score'),
        max_risk=Max('risk_score'),
    )
    interaction_aggs = interactions_qs.annotate(
        effective_distance=Coalesce('minimum_distance', 'distance')
    ).aggregate(
        min_ttc=Min('ttc', filter=Q(ttc__gt=0)),
        min_dist=Min('effective_distance', filter=Q(effective_distance__gt=0)),
        max_cs=Max('closing_speed'),
    )

    ttc_candidates = [v for v in (event_aggs['min_ttc'], interaction_aggs['min_ttc']) if v is not None]
    dist_candidates = [v for v in (event_aggs['min_dist'], interaction_aggs['min_dist']) if v is not None]
    cs_candidates = [v for v in (event_aggs['max_cs'], interaction_aggs['max_cs']) if v is not None]

    return {
        'total_events': total_events,
        'high_events': high_events,
        'medium_events': medium_events,
        'low_events': low_events,
        'minimum_ttc': min(ttc_candidates) if ttc_candidates else None,
        'minimum_distance': min(dist_candidates) if dist_candidates else None,
        'maximum_closing_speed': max(cs_candidates) if cs_candidates else None,
        'average_event_risk': event_aggs['avg_risk'] or 0.0,
        'maximum_event_risk': event_aggs['max_risk'] or 0.0,
    }
