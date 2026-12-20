from django.contrib import admin
from django.urls import include, path

import tracker.urls

urlpatterns = [
    path('admin/', admin.site.urls),
    # これまでどおり、トラッカーはサイトのルートに置く（/donate/... など）
    path('', include(tracker.urls)),
]
