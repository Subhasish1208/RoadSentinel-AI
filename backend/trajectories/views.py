from rest_framework import generics, permissions
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from trajectories.models import Trajectory
from trajectories.serializers import TrajectorySerializer
from tracking.models import Track
from videos.models import Video
from risks.views import VideoAccessMixin, _can_access_video


class VideoTrajectoriesView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = TrajectorySerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = Trajectory.objects.filter(video=video)

        track_id = self.request.query_params.get('track_id')
        if track_id is not None:
            try:
                queryset = queryset.filter(track__track_id=int(track_id))
            except ValueError:
                return queryset.none()

        return queryset


class TrackTrajectoryView(generics.ListAPIView):
    serializer_class = TrajectorySerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        track_id = self.kwargs.get('track_id')
        user = self.request.user
        video_id_param = self.request.query_params.get('video_id')

        tracks_qs = Track.objects.filter(track_id=track_id)
        if not (user.is_admin() or user.is_authority()):
            tracks_qs = tracks_qs.filter(video__user=user)

        if video_id_param is not None:
            try:
                video_id = int(video_id_param)
            except ValueError:
                raise ValidationError({"video_id": "Invalid video_id integer."})

            try:
                video = Video.objects.get(id=video_id)
            except Video.DoesNotExist:
                raise NotFound("Video not found.")

            if not _can_access_video(user, video):
                raise PermissionDenied("You do not have permission to access this video.")

            return Trajectory.objects.filter(
                video=video,
                track__track_id=track_id,
            ).order_by('frame_id')

        tracks = list(tracks_qs.order_by('-video_id')[:2])
        if not tracks:
            return Trajectory.objects.none()
        if len(tracks) > 1:
            raise ValidationError({
                "detail": "Multiple videos contain this track_id. Pass ?video_id=<id> to scope the trajectory."
            })

        return Trajectory.objects.filter(track=tracks[0]).order_by('frame_id')
