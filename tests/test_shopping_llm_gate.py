from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest
from fastapi.testclient import TestClient

from app.auth.service import AuthStore
from app.main import app
from app.shopping.store import ShoppingStore


def _decision_payload() -> dict[str, object]:
    return {
        "goal": "比较显示器",
        "products": [{"title": "测试显示器", "platform": "JD", "model": "M27", "price": 1999}],
        "profile": {"budget": 2500},
    }


def test_shopping_decision_requires_tested_user_llm_config(monkeypatch, tmp_path) -> None:
    database = tmp_path / "shopping-user-key-gate.db"
    auth = AuthStore(database)
    shopping = ShoppingStore(database)
    user = auth.register("buyer@example.com", "strong-password", "Buyer")
    token = auth.create_session(user["user_id"])
    headers = {"Authorization": f"Bearer {token}"}

    monkeypatch.setattr("app.api.routes.auth_store", auth)
    monkeypatch.setattr("app.auth.service.auth_store", auth)
    monkeypatch.setattr("app.api.routes.shopping_store", shopping)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-platform-must-not-be-used")
    client = TestClient(app)

    missing = client.post("/api/v1/shopping/decide", headers=headers, json=_decision_payload())
    assert missing.status_code == 428
    assert "你自己的 LLM API Key" in missing.json()["detail"]

    shopping.save_llm_config(user["user_id"], {
        "api_key": "sk-user-key",
        "base_url": "https://8.8.8.8/v1",
        "model": "gpt-5",
        "vision_model": "gpt-5",
        "wire_api": "responses",
    })
    untested = client.post("/api/v1/shopping/decide", headers=headers, json=_decision_payload())
    assert untested.status_code == 428
    assert "测试连接" in untested.json()["detail"]

def test_background_analysis_publishes_steps_and_finishes_after_disconnect(monkeypatch):
    import time
    from threading import Event
    from app.api import routes

    release = Event()
    second_call = Event()
    calls = []

    def generate(system, prompt, fallback, **kwargs):
        calls.append(kwargs.get("agent"))
        if len(calls) == 2:
            second_call.set()
            assert release.wait(8)
        return {"text": fallback, "fallback_used": True}

    monkeypatch.setattr(routes.llm_provider, "generate_with_status", generate)
    monkeypatch.setattr(routes, "_decision_config", lambda user: {"enabled": True})
    monkeypatch.setattr(routes, "_request_user", lambda header: header or "local-user")
    client = TestClient(app)
    url = "/api/v1/shopping/analyses"
    headers = {"Authorization": "buyer-1"}
    start = client.post(url, headers=headers, json=_decision_payload())
    assert start.status_code == 202
    task_id = start.json()["task_id"]
    status_url = f"{url}/{task_id}"
    try:
        assert second_call.wait(6)
        snapshot = client.get(status_url, headers=headers).json()
        assert snapshot["status"] == "running"
        assert any(event["node"] == "intent_agent" for event in snapshot["events"])
        assert client.post(url, headers=headers, json=_decision_payload()).json()["task_id"] == task_id
        assert client.get(status_url, headers={"Authorization": "other"}).status_code == 404
    finally:
        release.set()
    for _ in range(100):
        snapshot = client.get(status_url, headers=headers).json()
        if snapshot["status"] != "running":
            break
        time.sleep(.05)
    assert snapshot["status"] == "completed", snapshot["error"]
    assert len(snapshot["response"]["result"]["comparison_rows"]) == 1
    ids = [event["event_id"] for event in snapshot["events"]]
    assert len(set(ids)) == len(ids)


def test_replacing_key_while_connection_test_runs_requires_a_fresh_test(monkeypatch, tmp_path):
    from app.api import routes

    store = ShoppingStore(tmp_path / "llm-revision.db")
    monkeypatch.setattr(routes, "shopping_store", store)
    monkeypatch.setattr(routes, "_request_user", lambda _: "buyer")
    store.save_llm_config("buyer", {"api_key": "first-test-key", "model": "model-a"})

    def replace_during_request(*args, **kwargs):
        assert kwargs["user_config"]["api_key"] == "first-test-key"
        store.save_llm_config("buyer", {"api_key": "second-test-key", "model": "model-b"})
        return {"answer_source": "llm", "model": "model-a", "text": "OK"}

    monkeypatch.setattr(routes.llm_provider, "generate_with_status", replace_during_request)
    result = TestClient(app).post("/api/v1/shopping/llm-config/test")
    assert result.status_code == 409
    assert store.get_llm_config("buyer")["last_test_status"] is None


@pytest.fixture
def model_gateway():
    calls = []
    replies = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append((self.path, self.headers.get("Authorization"), body))
            status, response = replies.pop(0) if replies else (500, {"error": "unexpected request"})
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(response).encode())

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", calls, replies
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.parametrize(("protocol", "path"), [
    ("responses", "/v1/responses"), ("chat_completions", "/v1/chat/completions"),
])
def test_personal_connection_and_guide_use_same_wire_config(protocol, path, model_gateway, tmp_path, monkeypatch):
    from app.api import routes
    from app.shopping import copilot

    base, calls, replies = model_gateway
    store = ShoppingStore(tmp_path / "wire.db")
    auth = AuthStore(tmp_path / "wire.db")
    user = auth.register("guide@example.com", "local-test-password", "Guide")
    headers = {"Authorization": "Bearer " + auth.create_session(user["user_id"])}
    monkeypatch.setattr(routes, "auth_store", auth)
    monkeypatch.setattr("app.auth.service.auth_store", auth)
    monkeypatch.setattr(routes, "shopping_store", store)
    # The account uses the default service URL. Route only this synthetic key to a local fixture.
    endpoints = routes.llm_provider._vision_endpoints
    monkeypatch.setattr(routes.llm_provider, "_vision_endpoints", lambda _, wire: endpoints(base, wire))
    monkeypatch.setattr(routes, "configured_providers", lambda: {})
    monkeypatch.setattr(copilot, "search_web", lambda *_: ([], {"status": "empty", "source_type": "web", "provider": "test", "count": 0}))
    monkeypatch.setattr(copilot, "_search_shopping_rag", lambda *_: ([], {"status": "empty", "source_type": "rag", "provider": "test", "count": 0}))
    client = TestClient(app)
    config_path = "/api/v1/shopping/llm-config"
    saved = client.put(config_path, headers=headers, json={
        "api_key": "wire-test-key", "model": "fixture-model", "wire_api": protocol,
    })
    assert saved.status_code == 200
    for text in ("OK", "先试戴，检查耳罩是否压耳。"):
        part = {"type": "output_text" if protocol == "responses" else "text", "text": text}
        envelope = {"output": [{"content": [part]}]} if protocol == "responses" else {"choices": [{"message": {"content": [part]}}]}
        replies.append((200, envelope))
    checked = client.post(config_path + "/test", headers=headers)
    assert checked.status_code == 200 and checked.json()["config"]["last_test_status"] == "ok"
    reply = client.post("/api/v1/shopping/copilot/chat", headers=headers, json={
        "message": "通勤耳机怎么比较？", "mode": "guide",
    })
    assert reply.status_code == 200
    assert reply.json()["answer"] == "先试戴，检查耳罩是否压耳。"
    assert reply.json()["answer_source"] == "llm" and reply.json()["model"] == "fixture-model"
    assert len(calls) == 2
    messages_key = "input" if protocol == "responses" else "messages"
    for received_path, authorization, body in calls:
        assert received_path == path and authorization == "Bearer wire-test-key"
        assert body["model"] == "fixture-model" and messages_key in body


@pytest.mark.parametrize(("upstream_status", "message"), [(302, "跳转"), (429, "限流"), (200, "可用文本")])
def test_unsuccessful_model_response_does_not_resubmit(upstream_status, message, model_gateway, monkeypatch):
    from app.providers.llm_provider import LLMProvider

    provider = LLMProvider()
    base, calls, replies = model_gateway
    replies.append((upstream_status, {"metadata": "not an answer"}))
    monkeypatch.setattr(provider, "_save_trace", lambda **_: None)
    result = provider.generate_with_status("system", "query", "本地摘要", user_config={
        "api_key": "wire-test-key", "enabled": True, "wire_api": "responses", "base_url": base, "model": "fixture-model",
    })
    assert result["fallback_used"] and message in result["error_message"]
    assert len(calls) == 1
