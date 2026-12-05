from rest_framework import generics, permissions
from rest_framework.exceptions import NotFound, PermissionDenied
from videos.models import Video
from risks.models import Interaction, RiskEvent, Recommendation, VideoRiskSummary, RiskZoneSummary
from risks.serializers import (
    InteractionSerializer, RiskEventSerializer, RecommendationSerializer,
    VideoRiskSummarySerializer, RiskZoneSummarySerializer
)


def _can_access_video(user, video):
    return user.is_admin() or user.is_authority() or video.user_id == user.id


class VideoAccessMixin:
    def get_authorized_video(self):
        video_id = self.kwargs.get('video_id')
        try:
            video = Video.objects.get(id=video_id)
        except Video.DoesNotExist:
            raise NotFound("Video not found.")

        if not _can_access_video(self.request.user, video):
            raise PermissionDenied("You do not have permission to access this video.")

        return video


class VideoInteractionsView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = InteractionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = Interaction.objects.filter(video=video).order_by('frame_id', 'id')

        v1 = self.request.query_params.get('vehicle_1')
        v2 = self.request.query_params.get('vehicle_2')

        if v1 is not None:
            queryset = queryset.filter(vehicle_1=v1)
        if v2 is not None:
            queryset = queryset.filter(vehicle_2=v2)

        return queryset


class VideoRiskEventsView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = RiskEventSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = RiskEvent.objects.filter(video=video)

        level = self.request.query_params.get('level')
        if level is not None:
            queryset = queryset.filter(risk_level__iexact=level)

        return queryset


class VideoRiskSummaryView(VideoAccessMixin, generics.RetrieveAPIView):
    serializer_class = VideoRiskSummarySerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        video = self.get_authorized_video()
        summary = VideoRiskSummary.objects.filter(video=video).first()
        if not summary:
            raise NotFound("Risk summary not found for this video.")
        return summary


class VideoRiskZonesView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = RiskZoneSummarySerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        video = self.get_authorized_video()
        return RiskZoneSummary.objects.filter(video=video)


class VideoRecommendationsView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = RecommendationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = Recommendation.objects.filter(video=video)

        priority = self.request.query_params.get('priority')
        category = self.request.query_params.get('category')
        source = self.request.query_params.get('source')

        if priority is not None:
            queryset = queryset.filter(priority__iexact=priority)
        if category is not None:
            queryset = queryset.filter(category__iexact=category)
        if source is not None:
            queryset = queryset.filter(source__iexact=source)

        return queryset
