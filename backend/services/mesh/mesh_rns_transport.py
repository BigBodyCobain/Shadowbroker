"""Reticulum plumbing for the RNS bridge.

The bridge in ``mesh_rns`` decides what to send; this module gets it there:

* ``build_reticulum_config`` writes the Reticulum config the node starts with.
  Nodes reach the shared hub through Tor, so the hub never learns their
  address. A hub node (the seed) listens for those links instead.
* ``TorTunnel`` is a local TCP port that Reticulum connects to; each
  connection is carried through the Tor SOCKS port to the hub's onion address.
* ``PeerDirectory`` remembers the Shadowbroker destinations heard in announces,
  so peers are found automatically instead of being typed into the config.
* ``LinkSender`` sends a payload to a peer over a Reticulum link. Links carry
  any size (large payloads go as a Resource) and do not reveal who opened
  them, so the receiver cannot tell which node a message came from.
"""

from __future__ import annotations

import logging
import os
import random
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

logger = logging.getLogger(__name__)

HUB_PORT = 4242
CONFIG_MARKER = "# shadowbroker-managed: regenerated on start; remove this line to keep your own config"
HUB_TOR_INTERFACE = "Shadowbroker hub over Tor"
HUB_DIRECT_INTERFACE = "Shadowbroker hub direct"
HUB_LISTEN_INTERFACE = "Shadowbroker hub listener"

_BACKEND_DIR = Path(__file__).resolve().parents[2]


def default_config_dir() -> Path:
    data_dir = Path(os.environ.get("SB_DATA_DIR", str(_BACKEND_DIR / "data")))
    if not data_dir.is_absolute():
        data_dir = _BACKEND_DIR / data_dir
    return data_dir / "reticulum"


def parse_host_port(value: str, default_port: int = HUB_PORT) -> tuple[str, int] | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    for prefix in ("tcp://", "rns://"):
        if raw.lower().startswith(prefix):
            raw = raw[len(prefix):]
    raw = raw.strip("/")
    host, _, port = raw.rpartition(":")
    if not host:
        host, port = raw, ""
    host = host.strip("[]").strip()
    if not host:
        return None
    try:
        port_num = int(port) if port else int(default_port)
    except ValueError:
        return None
    if not 0 < port_num < 65536:
        return None
    return host, port_num


def build_reticulum_config(
    *,
    hub_tunnel_port: int | None = None,
    hub_listen_port: int | None = None,
    lan: bool = False,
) -> str:
    """Return the text of a Reticulum config file.

    ``hub_tunnel_port`` is the local ``TorTunnel`` port to the hub.
    ``hub_listen_port`` makes this node a hub: it listens for node links and
    forwards announces and traffic between them (Reticulum transport).
    ``lan`` adds Reticulum's local-network discovery, which shows this node
    to other machines on the same network, so it is off unless asked for.
    """
    hub = bool(hub_listen_port)
    lines = [
        CONFIG_MARKER,
        "[reticulum]",
        f"  enable_transport = {'Yes' if hub else 'No'}",
        "  share_instance = No",
        "  panic_on_interface_error = No",
        "  respond_to_probes = No",
        "",
        "[logging]",
        "  loglevel = 2",
        "",
        "[interfaces]",
    ]
    if hub_listen_port:
        lines += [
            f"  [[{HUB_LISTEN_INTERFACE}]]",
            "    type = TCPServerInterface",
            "    enabled = Yes",
            "    listen_ip = 0.0.0.0",
            f"    listen_port = {int(hub_listen_port)}",
            "",
        ]
    if hub_tunnel_port:
        lines += [
            f"  [[{HUB_TOR_INTERFACE}]]",
            "    type = TCPClientInterface",
            "    enabled = Yes",
            "    target_host = 127.0.0.1",
            f"    target_port = {int(hub_tunnel_port)}",
            # Tor adds latency; use the longer keepalive timings Reticulum
            # uses for tunnelled links.
            "    i2p_tunneled = Yes",
            "",
        ]
    if lan:
        lines += [
            "  [[Local network]]",
            "    type = AutoInterface",
            "    enabled = Yes",
            "",
        ]
    return "\n".join(lines) + "\n"


def write_reticulum_config(config_dir: Path, text: str) -> bool:
    """Write the config unless the operator replaced it with their own.

    Returns True when the file now holds ``text``.
    """
    config_dir.mkdir(parents=True, exist_ok=True)
    path = config_dir / "config"
    if path.exists():
        try:
            current = path.read_text(encoding="utf-8")
        except OSError:
            current = ""
        if CONFIG_MARKER not in current:
            logger.info("Reticulum config at %s is operator-managed; leaving it unchanged", path)
            return False
    path.write_text(text, encoding="utf-8")
    return True


class TorTunnel:
    """Local TCP port whose connections are carried to an onion service."""

    def __init__(
        self,
        target_host: str,
        target_port: int,
        *,
        socks_host: str = "127.0.0.1",
        socks_port: int = 9050,
        connect_timeout: float = 90.0,
    ) -> None:
        self.target_host = target_host
        self.target_port = int(target_port)
        self.socks_host = socks_host
        self.socks_port = int(socks_port)
        self.connect_timeout = float(connect_timeout)
        self.port = 0
        self.last_connect_ok = 0.0
        self.last_connect_error = ""
        self._server: socket.socket | None = None
        self._stopped = threading.Event()

    def start(self) -> int:
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind(("127.0.0.1", 0))
        server.listen(4)
        self._server = server
        self.port = int(server.getsockname()[1])
        threading.Thread(target=self._accept_loop, name="rns-tor-tunnel", daemon=True).start()
        return self.port

    def stop(self) -> None:
        self._stopped.set()
        if self._server is not None:
            try:
                self._server.close()
            except OSError:
                pass

    def _open_upstream(self) -> socket.socket:
        import socks  # PySocks

        return socks.create_connection(
            (self.target_host, self.target_port),
            timeout=self.connect_timeout,
            proxy_type=socks.SOCKS5,
            proxy_addr=self.socks_host,
            proxy_port=self.socks_port,
            proxy_rdns=True,
        )

    def _accept_loop(self) -> None:
        while not self._stopped.is_set() and self._server is not None:
            try:
                client, _addr = self._server.accept()
            except OSError:
                return
            threading.Thread(target=self._serve, args=(client,), daemon=True).start()

    def _serve(self, client: socket.socket) -> None:
        try:
            upstream = self._open_upstream()
        except Exception as exc:
            self.last_connect_error = type(exc).__name__
            logger.debug("RNS hub tunnel connect failed: %s", type(exc).__name__)
            try:
                client.close()
            except OSError:
                pass
            return
        upstream.settimeout(None)
        self.last_connect_ok = time.time()
        self.last_connect_error = ""
        threading.Thread(target=_pipe, args=(upstream, client), daemon=True).start()
        _pipe(client, upstream)


def _pipe(src: socket.socket, dst: socket.socket) -> None:
    try:
        while True:
            data = src.recv(65536)
            if not data:
                break
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for sock in (src, dst):
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass


class PeerDirectory:
    """Shadowbroker destinations heard in announces, newest first."""

    def __init__(self, *, max_peers: int = 512, ttl_s: float = 6 * 3600.0) -> None:
        self.max_peers = max(1, int(max_peers))
        self.ttl_s = float(ttl_s)
        self._lock = threading.Lock()
        self._seen: dict[str, float] = {}

    def note(self, peer_hash: str, *, now: float | None = None) -> bool:
        """Record a peer; return True if it was not known before."""
        peer = str(peer_hash or "").strip().lower()
        if not peer or any(ch not in "0123456789abcdef" for ch in peer):
            return False
        stamp = float(now if now is not None else time.time())
        with self._lock:
            is_new = peer not in self._seen
            self._seen[peer] = stamp
            if len(self._seen) > self.max_peers:
                for old in sorted(self._seen, key=self._seen.get)[: len(self._seen) - self.max_peers]:
                    self._seen.pop(old, None)
            return is_new

    def forget(self, peer_hash: str) -> None:
        with self._lock:
            self._seen.pop(str(peer_hash or "").strip().lower(), None)

    def peers(self, *, now: float | None = None, exclude: set[str] | None = None) -> list[str]:
        stamp = float(now if now is not None else time.time())
        exclude = exclude or set()
        with self._lock:
            for peer, seen_at in list(self._seen.items()):
                if stamp - seen_at > self.ttl_s:
                    self._seen.pop(peer, None)
            ordered = sorted(self._seen, key=self._seen.get, reverse=True)
        return [peer for peer in ordered if peer not in exclude]

    def __len__(self) -> int:
        with self._lock:
            return len(self._seen)


class AnnounceHandler:
    """Reticulum announce handler for this app's destinations."""

    receive_path_responses = True

    def __init__(self, aspect_filter: str, network_tag: bytes, on_peer: Callable[[str], None]) -> None:
        self.aspect_filter = aspect_filter
        self._network_tag = network_tag
        self._on_peer = on_peer

    def received_announce(self, destination_hash, announced_identity, app_data):
        if self._network_tag and bytes(app_data or b"") != self._network_tag:
            return
        try:
            self._on_peer(bytes(destination_hash).hex())
        except Exception as exc:
            logger.debug("RNS announce handler failed: %s", type(exc).__name__)


class LinkSender:
    """Send payloads to peers over Reticulum links, off the caller's thread.

    Reticulum calls our packet handlers from its interface threads, and a
    link needs those same threads to come up, so a send must never block
    the caller. ``send`` queues the work and returns at once.
    """

    def __init__(
        self,
        app_name: str,
        aspect: str,
        *,
        workers: int = 6,
        path_timeout_s: float = 20.0,
        link_timeout_s: float = 30.0,
        transfer_timeout_s: float = 60.0,
        on_result: Callable[[str, bool], None] | None = None,
    ) -> None:
        self.app_name = app_name
        self.aspect = aspect
        self.path_timeout_s = float(path_timeout_s)
        self.link_timeout_s = float(link_timeout_s)
        self.transfer_timeout_s = float(transfer_timeout_s)
        self._on_result = on_result
        self._pool = ThreadPoolExecutor(max_workers=max(1, int(workers)), thread_name_prefix="rns-send")
        self._lock = threading.Lock()
        self._links: dict[str, Any] = {}
        self._link_locks: dict[str, threading.Lock] = {}

    def send(self, peer_hash: str, payload: bytes) -> bool:
        peer = str(peer_hash or "").strip().lower()
        try:
            bytes.fromhex(peer)
        except ValueError:
            return False
        if not peer or not payload:
            return False
        self._pool.submit(self._send_job, peer, bytes(payload))
        return True

    def _count(self, outcome: str) -> None:
        counts = self.__dict__.setdefault("_outcomes", {})
        counts[outcome] = int(counts.get(outcome, 0)) + 1

    def outcome_counts(self) -> dict[str, int]:
        """How sends ended, by kind (no peer identities), for the status view."""
        return dict(self.__dict__.get("_outcomes", {}))

    def send_now(self, peer_hash: str, payload: bytes) -> bool:
        """Blocking send; only for threads Reticulum does not own."""
        return self._deliver(str(peer_hash or "").strip().lower(), bytes(payload))

    def _send_job(self, peer: str, payload: bytes) -> None:
        ok = False
        try:
            ok = self._deliver(peer, payload)
        except Exception as exc:
            self._count("error")
            logger.info("RNS link send failed: %s", type(exc).__name__)
        if self._on_result is not None:
            try:
                self._on_result(peer, ok)
            except Exception:
                pass

    def _recall(self, dest_hash: bytes):
        import RNS  # type: ignore

        if not RNS.Transport.has_path(dest_hash):
            RNS.Transport.request_path(dest_hash)
            deadline = time.time() + self.path_timeout_s
            while time.time() < deadline and not RNS.Transport.has_path(dest_hash):
                time.sleep(0.25)
        return RNS.Identity.recall(dest_hash)

    def _link_for(self, peer: str):
        import RNS  # type: ignore

        with self._lock:
            lock = self._link_locks.setdefault(peer, threading.Lock())
        with lock:
            link = self._links.get(peer)
            if link is not None and getattr(link, "status", None) == RNS.Link.ACTIVE:
                return link
            dest_hash = bytes.fromhex(peer)
            identity = self._recall(dest_hash)
            if identity is None:
                self._count("no_path")
                return None
            destination = RNS.Destination(
                identity,
                RNS.Destination.OUT,
                RNS.Destination.SINGLE,
                self.app_name,
                self.aspect,
            )
            if destination.hash != dest_hash:
                self._count("wrong_destination")
                return None
            established = threading.Event()
            link = RNS.Link(
                destination,
                established_callback=lambda _link: established.set(),
                closed_callback=lambda _link: established.set(),
            )
            established.wait(self.link_timeout_s)
            if getattr(link, "status", None) != RNS.Link.ACTIVE:
                self._count("link_failed")
                try:
                    link.teardown()
                except Exception:
                    pass
                return None
            self._links[peer] = link
            return link

    def _deliver(self, peer: str, payload: bytes) -> bool:
        import RNS  # type: ignore

        link = self._link_for(peer)
        if link is None:
            return False
        mdu = int(getattr(link, "mdu", 0) or RNS.Link.MDU)
        if len(payload) <= mdu:
            RNS.Packet(link, payload).send()
            self._count("sent_packet")
            return True
        done = threading.Event()
        resource = RNS.Resource(payload, link, callback=lambda _res: done.set())
        done.wait(self.transfer_timeout_s)
        ok = getattr(resource, "status", None) == RNS.Resource.COMPLETE
        self._count("sent_resource" if ok else "resource_failed")
        return ok

    def request(self, peer_hash: str, path: str, data: bytes, *, timeout_s: float = 30.0) -> Any:
        """Blocking request over a link; returns the response or None.

        Only for threads Reticulum does not own.
        """
        peer = str(peer_hash or "").strip().lower()
        link = self._link_for(peer)
        if link is None:
            return None
        done = threading.Event()
        box: dict[str, Any] = {}

        def _ok(receipt: Any) -> None:
            getter = getattr(receipt, "get_response", None)
            box["response"] = getter() if callable(getter) else getattr(receipt, "response", None)
            done.set()

        link.request(
            path,
            data,
            response_callback=_ok,
            failed_callback=lambda _receipt: done.set(),
            timeout=timeout_s,
        )
        done.wait(timeout_s + 5.0)
        return box.get("response")

    def close(self) -> None:
        with self._lock:
            links = list(self._links.values())
            self._links.clear()
        for link in links:
            try:
                link.teardown()
            except Exception:
                pass


def jittered(interval_s: float, spread: float = 0.2) -> float:
    interval_s = max(1.0, float(interval_s))
    return interval_s * (1.0 + random.uniform(-spread, spread))
