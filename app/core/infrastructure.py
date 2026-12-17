from __future__ import annotations

import json
import os
import threading
import time
from collections import defaultdict, deque
from typing import Any


MONITOR_QUEUE = "valuesee.price-events"
MONITOR_RETRY_QUEUE = "valuesee.price-events.retry"
MONITOR_DEAD_QUEUE = "valuesee.price-events.dead"


def declare_monitor_queues(channel: Any) -> None:
    retry_ms = max(1_000, int(os.getenv("VALUSee_QUEUE_RETRY_DELAY_MS", "30000")))
    channel.queue_declare(queue=MONITOR_DEAD_QUEUE, durable=True)
    channel.queue_declare(
        queue=MONITOR_RETRY_QUEUE,
        durable=True,
        arguments={
            "x-message-ttl": retry_ms,
            "x-dead-letter-exchange": "",
            "x-dead-letter-routing-key": MONITOR_QUEUE,
        },
    )
    channel.queue_declare(
        queue=MONITOR_QUEUE,
        durable=True,
        arguments={
            "x-dead-letter-exchange": "",
            "x-dead-letter-routing-key": MONITOR_DEAD_QUEUE,
        },
    )


class RateLimiter:
    def __init__(self) -> None:
        self._local: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int = 120, window_seconds: int = 60) -> bool:
        redis_url = os.getenv("REDIS_URL", "").strip()
        if redis_url:
            try:
                import redis

                client = redis.Redis.from_url(redis_url, socket_timeout=1)
                bucket = f"valuesee:rate:{key}:{int(time.time()) // window_seconds}"
                count = client.incr(bucket)
                if count == 1:
                    client.expire(bucket, window_seconds + 1)
                return int(count) <= limit
            except Exception:
                if os.getenv("APP_ENV", "dev").lower() in {"prod", "production"}:
                    return False

        now = time.time()
        with self._lock:
            events = self._local[key]
            while events and events[0] <= now - window_seconds:
                events.popleft()
            if len(events) >= limit:
                return False
            events.append(now)
            return True


class HttpMetrics:
    BUCKETS = (0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._requests: dict[tuple[str, str, int], int] = defaultdict(int)
        self._duration: dict[tuple[str, str], tuple[int, float]] = {}
        self._buckets: dict[tuple[str, str, float], int] = defaultdict(int)
        self._ai_crawlers: dict[tuple[str, str, str], int] = defaultdict(int)
        self._ai_referrals: dict[tuple[str, str], int] = defaultdict(int)

    def observe(self, method: str, route: str, status: int, duration_seconds: float) -> None:
        route = route if route.startswith("/") else "unmatched"
        with self._lock:
            self._requests[(method, route, status)] += 1
            count, total = self._duration.get((method, route), (0, 0.0))
            self._duration[(method, route)] = (count + 1, total + duration_seconds)
            for bucket in self.BUCKETS:
                if duration_seconds <= bucket:
                    self._buckets[(method, route, bucket)] += 1

    def observe_ai_traffic(
        self,
        crawler: tuple[str, str] | None,
        referral_engine: str | None,
        route: str,
    ) -> None:
        normalized_route = route if route.startswith("/") else "unmatched"
        if not crawler and not referral_engine:
            return
        with self._lock:
            if crawler:
                bot_name, bot_type = crawler
                self._ai_crawlers[(bot_name, bot_type, normalized_route)] += 1
            if referral_engine:
                self._ai_referrals[(referral_engine, normalized_route)] += 1

    def ai_telemetry_summary(self) -> dict[str, Any]:
        with self._lock:
            crawler_totals: dict[str, dict[str, Any]] = {}
            total_crawler_hits = 0
            for (bot, bot_type, route), count in self._ai_crawlers.items():
                total_crawler_hits += count
                entry = crawler_totals.setdefault(bot, {"bot": bot, "bot_type": bot_type, "hits": 0, "routes": {}})
                entry["hits"] += count
                entry["routes"][route] = entry["routes"].get(route, 0) + count

            referral_totals: dict[str, int] = defaultdict(int)
            total_referral_hits = 0
            for (engine, _route), count in self._ai_referrals.items():
                referral_totals[engine] += count
                total_referral_hits += count

            return {
                "crawler_hits_total": total_crawler_hits,
                "referral_hits_total": total_referral_hits,
                "crawlers": sorted(crawler_totals.values(), key=lambda item: (-int(item["hits"]), str(item["bot"]))),
                "referrals": [
                    {"engine": engine, "hits": hits}
                    for engine, hits in sorted(referral_totals.items(), key=lambda pair: (-pair[1], pair[0]))
                ],
            }

    def prometheus(self) -> str:
        lines = ["# HELP valuesee_http_requests_total HTTP requests by route and status", "# TYPE valuesee_http_requests_total counter"]
        with self._lock:
            for (method, route, status), value in sorted(self._requests.items()):
                lines.append(f'valuesee_http_requests_total{{method="{method}",route="{route}",status="{status}"}} {value}')
            lines.extend(["# HELP valuesee_http_request_duration_seconds Request duration histogram", "# TYPE valuesee_http_request_duration_seconds histogram"])
            for (method, route), (count, total) in sorted(self._duration.items()):
                labels = f'method="{method}",route="{route}"'
                for bucket in self.BUCKETS:
                    value = self._buckets.get((method, route, bucket), 0)
                    lines.append(f'valuesee_http_request_duration_seconds_bucket{{{labels},le="{bucket:g}"}} {value}')
                lines.append(f'valuesee_http_request_duration_seconds_bucket{{{labels},le="+Inf"}} {count}')
                lines.append(f"valuesee_http_request_duration_seconds_sum{{{labels}}} {total:.6f}")
                lines.append(f"valuesee_http_request_duration_seconds_count{{{labels}}} {count}")
            lines.extend(["# HELP valuesee_ai_crawler_requests_total AI crawler requests by bot and route", "# TYPE valuesee_ai_crawler_requests_total counter"])
            for (bot, bot_type, route), value in sorted(self._ai_crawlers.items()):
                lines.append(f'valuesee_ai_crawler_requests_total{{bot="{bot}",bot_type="{bot_type}",route="{route}"}} {value}')
            lines.extend(["# HELP valuesee_ai_referral_requests_total AI answer-engine referrals by engine and route", "# TYPE valuesee_ai_referral_requests_total counter"])
            for (engine, route), value in sorted(self._ai_referrals.items()):
                lines.append(f'valuesee_ai_referral_requests_total{{engine="{engine}",route="{route}"}} {value}')
        return "\n".join(lines) + "\n"


def infrastructure_prometheus() -> str:
    checks = infrastructure_health()
    lines = ["# HELP valuesee_dependency_up Whether a configured dependency is healthy", "# TYPE valuesee_dependency_up gauge"]
    for name, detail in sorted(checks.items()):
        lines.append(f'valuesee_dependency_up{{dependency="{name}"}} {1 if detail.get("status") == "ok" else 0}')
    rabbitmq = checks.get("rabbitmq", {})
    lines.extend(["# HELP valuesee_queue_messages RabbitMQ messages by queue state", "# TYPE valuesee_queue_messages gauge"])
    for state, key in (("ready", "queue_depth"), ("retry", "retry_depth"), ("dead", "dead_letter_depth")):
        lines.append(f'valuesee_queue_messages{{state="{state}"}} {int(rabbitmq.get(key, 0))}')
    return "\n".join(lines) + "\n"


def publish_monitor_event(payload: dict[str, Any]) -> bool:
    url = os.getenv("RABBITMQ_URL", "").strip()
    if not url:
        return False
    connection = None
    try:
        import pika

        connection = pika.BlockingConnection(pika.URLParameters(url))
        channel = connection.channel()
        declare_monitor_queues(channel)
        channel.confirm_delivery()
        channel.basic_publish(
            exchange="",
            routing_key=MONITOR_QUEUE,
            body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            properties=pika.BasicProperties(
                delivery_mode=2,
                content_type="application/json",
                message_id=str(payload.get("event_id") or payload.get("snapshot_id") or ""),
                timestamp=int(time.time()),
            ),
            mandatory=True,
        )
        return True
    except Exception:
        return False
    finally:
        if connection is not None and connection.is_open:
            connection.close()


def infrastructure_health() -> dict[str, dict[str, Any]]:
    checks: dict[str, dict[str, Any]] = {}
    redis_url = os.getenv("REDIS_URL", "").strip()
    if redis_url:
        try:
            import redis

            redis.Redis.from_url(redis_url, socket_timeout=1).ping()
            checks["redis"] = {"status": "ok"}
        except Exception as exc:
            checks["redis"] = {"status": "error", "detail": type(exc).__name__}
    rabbit_url = os.getenv("RABBITMQ_URL", "").strip()
    if rabbit_url:
        try:
            import pika

            connection = pika.BlockingConnection(pika.URLParameters(rabbit_url))
            channel = connection.channel()
            declare_monitor_queues(channel)
            queue = channel.queue_declare(queue=MONITOR_QUEUE, durable=True, passive=True)
            retry = channel.queue_declare(queue=MONITOR_RETRY_QUEUE, durable=True, passive=True)
            dead = channel.queue_declare(queue=MONITOR_DEAD_QUEUE, durable=True, passive=True)
            connection.close()
            checks["rabbitmq"] = {
                "status": "ok",
                "queue_depth": int(queue.method.message_count),
                "retry_depth": int(retry.method.message_count),
                "dead_letter_depth": int(dead.method.message_count),
            }
        except Exception as exc:
            checks["rabbitmq"] = {"status": "error", "detail": type(exc).__name__}
    endpoint = os.getenv("S3_ENDPOINT_URL", "").strip()
    bucket = os.getenv("S3_BUCKET", "").strip()
    if endpoint or bucket:
        try:
            import boto3

            client = boto3.client("s3", endpoint_url=endpoint, aws_access_key_id=os.getenv("S3_ACCESS_KEY"), aws_secret_access_key=os.getenv("S3_SECRET_KEY"), region_name=os.getenv("S3_REGION", "us-east-1"))
            client.head_bucket(Bucket=bucket or "valuesee-uploads")
            checks["object_storage"] = {"status": "ok"}
        except Exception as exc:
            checks["object_storage"] = {"status": "error", "detail": type(exc).__name__}
    return checks


rate_limiter = RateLimiter()
http_metrics = HttpMetrics()
