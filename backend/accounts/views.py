from rest_framework import status, views, permissions
from rest_framework.response import Response
from rest_framework.authtoken.models import Token
from django.contrib.auth import authenticate, get_user_model
from accounts.serializers import UserSerializer, LoginSerializer

User = get_user_model()

class LoginView(views.APIView):
    authentication_classes = []
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error": "INVALID_INPUT",
                "message": "Username and password required.",
                "details": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        identifier = serializer.validated_data['username'].strip()
        password = serializer.validated_data['password']

        user = authenticate(username=identifier, password=password)
        if not user and '@' in identifier:
            candidate = User.objects.filter(email__iexact=identifier).first()
            if candidate:
                user = authenticate(username=candidate.username, password=password)

        if not user:
            return Response({
                "error": "AUTHENTICATION_FAILED",
                "message": "Invalid username or password.",
                "details": {}
            }, status=status.HTTP_401_UNAUTHORIZED)

        token, _ = Token.objects.get_or_create(user=user)
        return Response({
            "token": token.key,
            "user": UserSerializer(user).data
        })

class LogoutView(views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        try:
            request.user.auth_token.delete()
        except Exception:
            pass
        return Response({"message": "Successfully logged out."})

class MeView(views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)
