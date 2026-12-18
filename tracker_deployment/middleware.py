from django.http import HttpResponse


class HealthCheckMiddleware:
    """コンテナのヘルスチェック用。ALLOWED_HOSTS の検証や DB を通さずに 200 を返す。"""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path == '/healthz':
            return HttpResponse('ok', content_type='text/plain')
        return self.get_response(request)
