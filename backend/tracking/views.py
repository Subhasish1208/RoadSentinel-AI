from rest_framework import generics, permissions
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from tracking.models import Track
from tracking.serializers import TrackSerializer
from videos.models import Video
from risks.views import VideoAccessMixin, _can_access_video


class VideoTracksView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = TrackSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = Track.objects.filter(video=video)

        movement = self.request.query_params.get('movement')
        class_name = self.request.query_params.get('class')

        if movement is not None:
            queryset = queryset.filter(movement_state__iexact=movement)
        if class_name is not None:
            queryset = queryset.filter(class_name__iexact=class_name)

        return queryset


class TrackDetailView(generics.RetrieveAPIView):
    serializer_class = TrackSerializer
    permission_classes = [permissions.IsAuthenticated]
    lookup_field = 'track_id'

    def get_queryset(self):
        user = self.request.user
        queryset = Track.objects.select_related('video')
        if not (user.is_admin() or user.is_authority()):
            queryset = queryset.filter(video__user=user)
        return queryset

    def get_object(self):
        track_id = self.kwargs.get(self.lookup_field)
        video_id_param = self.request.query_params.get('video_id')
        queryset = self.get_queryset().filter(track_id=track_id)

        if video_id_param is not None:
            try:
                video_id = int(video_id_param)
            except ValueError:
                raise ValidationError({"video_id": "Invalid video_id integer."})

            try:
                video = Video.objects.get(id=video_id)
            except Video.DoesNotExist:
                raise NotFound("Video not found.")

            if not _can_access_video(self.request.user, video):
                raise PermissionDenied("You do not have permission to access this video.")

            obj = queryset.filter(video=video).first()
            if not obj:
                raise NotFound("Track not found for this video.")
            return obj

        matches = list(queryset.order_by('-video_id')[:2])
        if not matches:
            raise NotFound("Track not found.")
        if len(matches) > 1:
            raise ValidationError({
                "detail": "Multiple videos contain this track_id. Pass ?video_id=<id> to scope the request."
            })
        return matches[0]
