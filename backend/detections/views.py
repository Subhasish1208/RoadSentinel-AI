from rest_framework import generics, permissions
from detections.models import Detection
from detections.serializers import DetectionSerializer
from risks.views import VideoAccessMixin


class VideoDetectionsView(VideoAccessMixin, generics.ListAPIView):
    serializer_class = DetectionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        video = self.get_authorized_video()
        queryset = Detection.objects.filter(video=video)

        # Filters
        frame = self.request.query_params.get('frame')
        class_name = self.request.query_params.get('class')
        min_conf = self.request.query_params.get('confidence')

        if frame is not None:
            try:
                queryset = queryset.filter(frame_id=int(frame))
            except ValueError:
                return queryset.none()
        if class_name is not None:
            queryset = queryset.filter(class_name__iexact=class_name)
        if min_conf is not None:
            try:
                queryset = queryset.filter(confidence__gte=float(min_conf))
            except ValueError:
                return queryset.none()

        return queryset
