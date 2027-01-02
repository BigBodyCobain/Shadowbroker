def test_media_proxy_waits_for_telegram_off_the_event_loop(monkeypatch):
    """A slow Telegram download must not stall every other request."""
    import threading

    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from routers import intel_feeds

    threads = {}

    class _Upstream:
        status_code = 200
        headers = {"Content-Type": "image/jpeg"}

        def iter_content(self, chunk_size):
            yield b"jpeg"

        def close(self):
            pass

    def fake_get(*args, **kwargs):
        threads["download"] = threading.get_ident()
        return _Upstream()

    monkeypatch.setattr(intel_feeds.requests, "get", fake_get)
    app = FastAPI()
    app.state.limiter = intel_feeds.limiter
    app.include_router(intel_feeds.router)

    @app.get("/loop-thread")
    async def loop_thread():
        threads["loop"] = threading.get_ident()

    with TestClient(app) as client:
        client.get("/loop-thread")
        response = client.get("/api/telegram/media", params={"url": "https://cdn4.telesco.pe/file/a.jpg"})
    assert (response.status_code, response.content) == (200, b"jpeg")
    assert threads["download"] != threads["loop"]
