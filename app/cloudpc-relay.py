#!/usr/bin/env python3
"""Authenticated WebDesktop terminal -> Windows MCP relay for older desktops.

No listener on TCP and no external dependencies. The terminal's existing login
checks protect its lifetime; only the current Linux user can use link.sock.
"""
import base64
import contextlib
import fcntl
import json
import os
from pathlib import Path
import select
import signal
import socket
import socketserver
import stat
import struct
import sys
import termios
import threading
import time
import tty
import uuid

PREFIX = b"CPCMCP1:"
MAX_REQUEST = 8 * 1024 * 1024
MAX_RESPONSE = 40 * 1024 * 1024
LINK_DIR = Path.home() / ".local" / "share" / "cloudpc-link"
CC_SHARED = os.environ.get('CLOUDPC_CC_SHARED') == '1'
OUTPUT_TIMEOUT = 10


class RelayBusy(RuntimeError):
    pass


def directory_mode(directory):
    if not CC_SHARED:
        os.chmod(directory,0o700)
        return
    import pwd
    if Path(directory)!=Path('/home/wdguest/.local/share/cloudpc-link') or os.geteuid()!=pwd.getpwnam('wdterm').pw_uid or os.getegid()!=pwd.getpwnam('wdguest').pw_gid:
        raise RuntimeError('Restricted CC relay identity required')
    current=Path(directory)
    while str(current).startswith('/home/wdguest'):
        meta=current.lstat()
        if not stat.S_ISDIR(meta.st_mode) or meta.st_uid not in (os.geteuid(),pwd.getpwnam('wdguest').pw_uid) or meta.st_gid!=os.getegid() or meta.st_mode&0o5007 or meta.st_mode&0o070!=0o070:
            raise RuntimeError('Unsafe CC relay directory')
        current=current.parent


class Relay:
    def __init__(self, directory=LINK_DIR):
        self.directory = Path(directory)
        self.path = self.directory / "link.sock"
        self.stop = threading.Event()
        self.signal_stop = False
        self.output_lock = threading.Lock()
        self.output_fd = None
        self.pending_lock = threading.Lock()
        self.pending = {}
        self.pc = None
        self.parts = []
        self.part_id = None
        self.part_size = 0
        self.server = None
        self.lock = None
        self.socket_inode = None
        self.recovery = None
        self.stop_marker = self.directory / 'manual-stop.json'
        # Latest tool catalog revision announced by the PC, and the connectors waiting for it.
        self.catalog = None
        self.catalog_changed = threading.Condition()
        self.watchers = 0
        # Questions a tool asks during a call (MCP elicitation), by question ID -> call key.
        self.asks = {}

    def stopping(self):
        return self.signal_stop or self.stop.is_set()

    def emit(self, message):
        if self.stopping():
            raise BrokenPipeError("Relay is stopping")
        data = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        packet = PREFIX + base64.b64encode(data) + b"\n"
        if self.output_fd is None:
            with self.output_lock:
                sys.stdout.buffer.write(packet)
                sys.stdout.buffer.flush()
            return
        deadline = time.monotonic() + OUTPUT_TIMEOUT
        while not self.output_lock.acquire(timeout=0.2):
            if self.stopping():
                raise BrokenPipeError("Relay is stopping")
            if time.monotonic() >= deadline:
                self.stop.set()
                raise TimeoutError("Relay output is blocked")
        try:
            pending = memoryview(packet)
            last_progress = time.monotonic()
            while pending:
                if self.stopping():
                    raise BrokenPipeError("Relay is stopping")
                if time.monotonic() - last_progress >= OUTPUT_TIMEOUT:
                    raise TimeoutError("Relay output is blocked")
                _, writable, _ = select.select([], [self.output_fd], [], 0.2)
                if not writable:
                    continue
                try:
                    written = os.write(self.output_fd, pending[:65536])
                except BlockingIOError:
                    continue
                if written == 0:
                    raise BrokenPipeError("Relay output is closed")
                pending = pending[written:]
                last_progress = time.monotonic()
        except OSError:
            self.stop.set()
            raise
        finally:
            self.output_lock.release()

    def relay_request(self, probe, op, **fields):
        probe.sendall((json.dumps({"id": 1, "op": op, **fields}) + "\n").encode())
        with probe.makefile("rb") as response:
            return json.loads(response.readline(4096))

    def wait_for_lock(self, seconds):
        deadline = time.monotonic() + seconds
        while not self.stopping():
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return True
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    return False
                time.sleep(0.1)
        return False

    def retire_stuck_relay(self, machine, legacy_machine):
        # Only a stable Linux process handle, the private socket's peer identity and
        # the kernel's record for this precise lock may authorize retiring an old relay.
        if self.stopping() or not (isinstance(machine, str) and machine and hasattr(socket, "SO_PEERCRED")
                and hasattr(os, "pidfd_open") and hasattr(signal, "pidfd_send_signal")):
            return False
        pidfd = None
        try:
            with socket.socket(socket.AF_UNIX) as probe:
                probe.settimeout(1)
                probe.connect(str(self.path))
                pid, uid, _ = struct.unpack("iII", probe.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                if uid != os.geteuid() or pid <= 1 or pid == os.getpid():
                    return False
                pidfd = os.pidfd_open(pid)
                reply = self.relay_request(probe, "status")
                identities = [machine]
                if isinstance(legacy_machine, str) and legacy_machine:
                    identities.append(legacy_machine)
                if not reply.get("ok") or (reply.get("pc") or {}).get("machine") not in identities:
                    return False
            lock = os.fstat(self.lock.fileno())
            for sig, wait in ((signal.SIGTERM, 1), (signal.SIGKILL, 4)):
                with open("/proc/locks", encoding="ascii") as locks:
                    owner = any(
                        parts[1:5] == ["FLOCK", "ADVISORY", "WRITE", str(pid)]
                        and tuple(int(value, base) for value, base in zip(parts[5].split(":"), (16, 16, 10)))
                        == (os.major(lock.st_dev), os.minor(lock.st_dev), lock.st_ino)
                        for parts in (line.split() for line in locks) if len(parts) >= 6
                    )
                if not owner or self.stopping():
                    break
                signal.pidfd_send_signal(pidfd, sig)
                if self.wait_for_lock(wait):
                    return True
        except (OSError, ValueError, AttributeError):
            pass
        finally:
            if pidfd is not None:
                os.close(pidfd)
        return self.wait_for_lock(0)

    def replace_existing(self, machine, legacy_machine):
        if self.stopping():
            return
        try:
            with socket.socket(socket.AF_UNIX) as probe:
                probe.settimeout(2)
                probe.connect(str(self.path))
                if not self.relay_request(probe, "replace", machine=machine).get("ok"):
                    raise RuntimeError("云电脑已有直连服务，请重新连接")
        except (socket.timeout, TimeoutError, FileNotFoundError, ConnectionRefusedError, json.JSONDecodeError):
            wait = 0.5
        else:
            wait = 4
        if not self.wait_for_lock(wait) and not self.retire_stuck_relay(machine, legacy_machine) and not self.stopping():
            raise RelayBusy("旧的兼容连接未能结束，请稍后重试")

    def start(self, hello):
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        directory_mode(self.directory)
        fd=os.open(self.directory/'terminal-relay.lock',os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o660 if CC_SHARED else 0o600)
        info=os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 or info.st_uid!=os.geteuid():os.close(fd);raise RuntimeError('Unsafe relay lock')
        self.lock=os.fdopen(fd,'a+')
        os.fchmod(self.lock.fileno(),0o660 if CC_SHARED else 0o600)
        if not self.wait_for_lock(0):
            self.replace_existing(str(hello.get("machine", "")), hello.get("legacyMachine"))
            if self.stopping():
                return
        if self.path.exists() or self.path.is_symlink():
            if self.path.is_symlink() or not stat.S_ISSOCK(self.path.stat().st_mode):
                raise RuntimeError("云电脑的连接套接字异常")
            with socket.socket(socket.AF_UNIX) as probe:
                probe.settimeout(2)
                try:
                    probe.connect(str(self.path))
                except (FileNotFoundError, ConnectionRefusedError):
                    self.path.unlink(missing_ok=True)
                else:
                    raise RuntimeError("云电脑已有连接服务，请重新连接")
        self.pc = {key: str(hello.get(key, ""))[:100] for key in ("machine", "name", "version")}
        self.pc["since"] = int(time.time() * 1000)
        if isinstance(hello.get('recovery'), dict) and hello['recovery'].get('protocol') == 1:
            self.recovery = hello['recovery']
        with contextlib.suppress(FileNotFoundError):
            self.stop_marker.unlink()
        relay = self

        class Handler(socketserver.StreamRequestHandler):
            def handle(self):
                try:
                    self.connection.settimeout(65)
                    raw = self.rfile.readline(MAX_REQUEST + 2048)
                    if not raw.endswith(b"\n"):
                        raise ValueError("MCP request exceeds the 8 MiB limit")
                    request = json.loads(raw)
                    if isinstance(request, dict) and request.get("op") == "watch":
                        relay.watch(self.connection, self.wfile, request)
                        return
                    lock = threading.Lock()

                    def interim(value):
                        # A tool's question for the user, written ahead of the final reply.
                        with lock:
                            self.wfile.write((json.dumps(value, ensure_ascii=False) + "\n").encode("utf-8"))
                            self.wfile.flush()
                    reply = relay.exchange(request, interim)
                    self.wfile.write((json.dumps(reply, ensure_ascii=False) + "\n").encode("utf-8"))
                    if request.get("op") == "replace":
                        reason = "reconnected" if request.get("machine") == relay.pc["machine"] else "replaced"
                        try:
                            relay.emit({"t": "close", "code": 4002, "reason": reason})
                        finally:
                            relay.stop.set()
                except (OSError, ValueError):
                    pass

        class Server(socketserver.ThreadingUnixStreamServer):
            daemon_threads = True

        self.server = Server(str(self.path), Handler)
        os.chmod(self.path, 0o660 if CC_SHARED else 0o600)
        self.socket_inode = self.path.stat().st_ino
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True).start()
        self.emit({"t": "welcome"})

    def watch(self, connection, output, request):
        """Hold one connector's connection open and write a line per catalog change."""
        since = request.get("since")
        with self.catalog_changed:
            if self.watchers >= 8:
                output.write(b'{"ok":false,"code":"busy"}\n')
                return
            self.watchers += 1
        try:
            connection.settimeout(30)
            output.write((json.dumps({"id": request.get("id"), "ok": True, "event": "watching"}) + "\n").encode())
            output.flush()
            known = since if isinstance(since, str) else None
            while not self.stopping():
                with self.catalog_changed:
                    if self.catalog in (None, known):
                        self.catalog_changed.wait(25)
                    current = self.catalog
                if self.stopping():
                    break
                if current is not None and current != known:
                    known = current
                    line = {"event": "catalog", "revision": current}
                else:
                    line = {"event": "keepalive"}
                output.write((json.dumps(line) + "\n").encode())
                output.flush()
        except (OSError, ValueError):
            pass
        finally:
            with self.catalog_changed:
                self.watchers -= 1

    def exchange(self, request, interim=None):
        reply = {"id": request.get("id"), "ok": True}
        op = request.get("op")
        if op == "answer":
            return self.answer(request, reply)
        if op == "status":
            return dict(reply, connected=not self.stopping(), pc=self.pc, recovery=self.recovery)
        if op == "replace":
            return reply
        if op not in ("call", "result"):
            return dict(reply, ok=False, code="error", error="unknown op")
        if op == 'result' and not self.recovery:
            return dict(reply, ok=False, code='unsupported', error='结果查询不可用')
        if len(json.dumps(request.get("msg"), ensure_ascii=False).encode("utf-8")) > MAX_REQUEST:
            return dict(reply, ok=False, code="error", error="MCP request exceeds the 8 MiB limit")
        request_id = request.get('request_id')
        if request_id is not None and (not isinstance(request_id, str) or len(request_id) != 32 or any(c not in '0123456789abcdef' for c in request_id)):
            return dict(reply, ok=False, code='error', error='Invalid request ID')
        if op == 'result' and not request_id:
            return dict(reply, ok=False, code='error', error='Missing request ID')
        # Each socket exchange has its own wire ID, even concurrent result queries.
        key = uuid.uuid4().hex
        event = threading.Event()
        # Only a connector that says it can relay questions gets them, on this same socket.
        entry = {"event": event, "touched": time.monotonic(),
                 "interim": interim if op == "call" and request.get("asks") is True else None}
        with self.pending_lock:
            if self.stopping():
                return dict(reply, ok=False, code="offline", delivery="not_sent", error="本地电脑当前未连接")
            if len(self.pending) >= 64:
                return dict(reply, ok=False, code="error", error="同时进行的操作太多，请稍后重试")
            self.pending[key] = entry
        try:
            packet = {"t": "req", "id": key, "msg": request.get("msg")}
            if self.recovery and request_id:
                packet['recovery'] = {'protocol': 1, 'requestId': request_id, 'action': 'query' if op == 'result' else 'execute'}
            self.emit(packet)
            limit = 5 if op == 'result' else 180
            while not event.wait(0.2):
                if self.stopping():
                    return dict(reply, ok=False, code="disconnected", error="执行期间连接断开，结果尚未确认")
                # The deadline counts from the last question or answer, so a user who takes a
                # while to answer does not time the call out.
                if time.monotonic() >= entry["touched"] + limit:
                    return dict(reply, ok=False, code="timeout", error="本地电脑没有在规定时间内响应")
            response = entry["response"]
            if response.get("error"):
                return dict(reply, ok=False, code="error", error=str(response["error"]), recovery=response.get('recovery'))
            return dict(reply, msg=response.get("msg"), recovery=response.get('recovery'))
        finally:
            with self.pending_lock:
                self.pending.pop(key, None)

    def ask(self, message):
        ask_id, parent = message.get('id'), message.get('parent')
        if not isinstance(ask_id, str) or not 0 < len(ask_id) <= 64:
            return
        with self.pending_lock:
            entry = self.pending.get(parent) if isinstance(parent, str) else None
            if entry and entry.get('interim') and len(self.asks) < 64:
                self.asks[ask_id] = entry
                entry['touched'] = time.monotonic() + 600
            else:
                entry = None
        if entry is None:
            self.emit({'t': 'answer', 'id': ask_id, 'error': 'No connected client can show this question'})
            return
        try:
            entry['interim']({'ask': {'id': ask_id, 'msg': message.get('msg')}})
        except (OSError, ValueError):
            with self.pending_lock:
                self.asks.pop(ask_id, None)
            self.emit({'t': 'answer', 'id': ask_id, 'error': 'The client went away before the question was shown'})

    def answer(self, request, reply):
        ask_id = request.get('ask')
        if not isinstance(ask_id, str) or not 0 < len(ask_id) <= 64:
            return dict(reply, ok=False, code='error', error='Invalid question ID')
        with self.pending_lock:
            entry = self.asks.pop(ask_id, None)
            if entry:
                entry['touched'] = time.monotonic()
        if entry is None:
            return dict(reply, ok=False, code='error', error='Unknown question')
        packet = {'t': 'answer', 'id': ask_id}
        if isinstance(request.get('result'), dict):
            packet['result'] = request['result']
        else:
            packet['error'] = str(request.get('error') or 'No answer')[:1000]
        self.emit(packet)
        return reply

    def message(self, message):
        if message.get("t") == "hello" and self.pc is None:
            self.start(message)
        elif message.get('t') == 'stop' and self.pc is not None:
            temporary = self.directory / ('manual-stop.' + uuid.uuid4().hex + '.tmp')
            try:
                temporary.write_text(json.dumps({'schema': 1, 'stopped': True}), encoding='utf-8')
                os.chmod(temporary, 0o640 if CC_SHARED else 0o600)
                os.replace(temporary, self.stop_marker)
            finally:
                with contextlib.suppress(FileNotFoundError):
                    temporary.unlink()
            self.stop.set()
        elif message.get('t') == 'catalog' and self.pc is not None:
            revision = message.get('revision')
            if isinstance(revision, str) and 0 < len(revision) <= 128:
                with self.catalog_changed:
                    self.catalog = revision
                    self.catalog_changed.notify_all()
        elif message.get('t') == 'ask' and self.pc is not None:
            self.ask(message)
        elif message.get("t") == "res":
            with self.pending_lock:
                entry = self.pending.get(message.get("id"))
                if entry:
                    entry["response"] = message
                    entry["event"].set()

    def clients(self):
        """Claude clients whose connector has reported recently. Long-silent reports are removed."""
        result = {"desktop": False, "cli": False}
        now = time.time()
        with contextlib.suppress(OSError):
            with os.scandir(self.directory / "clients") as entries:
                for entry in entries:
                    kind = entry.name.split("-", 1)[0]
                    if kind not in result:
                        continue
                    age = now - entry.stat(follow_symlinks=False).st_mtime
                    if age <= 30:
                        result[kind] = True
                    elif age > 120:
                        with contextlib.suppress(OSError):
                            os.unlink(entry.path)
        return result

    def packet(self, packet):
        if packet.get("t") == "ping":
            nonce=packet.get('nonce','')
            if not isinstance(nonce,str) or len(nonce)>64:raise ValueError('Invalid health probe')
            self.emit({"t": "pong",'nonce':nonce,'clients':self.clients()})
            return
        if packet.get("t") != "data":
            raise ValueError("Invalid terminal packet")
        key, index, data = packet.get("id"), packet.get("n"), packet.get("data")
        if not isinstance(key, str) or not isinstance(data, str) or len(data) > 65536:
            raise ValueError("Invalid terminal packet")
        if self.part_id is None:
            self.part_id = key
        if key != self.part_id or index != len(self.parts):
            raise ValueError("Out-of-order terminal packet")
        self.part_size += len(data)
        if self.part_size > (MAX_RESPONSE + 2) // 3 * 4:
            raise ValueError("MCP response exceeds the 40 MiB limit")
        self.parts.append(data)
        if packet.get("end"):
            message = json.loads(base64.b64decode("".join(self.parts), validate=True))
            self.parts, self.part_id, self.part_size = [], None, 0
            self.message(message)
        self.emit({"t": "ack", "id": key, "n": index})

    def close(self):
        self.stop.set()
        with self.catalog_changed:
            self.catalog_changed.notify_all()
        if self.server:
            self.server.shutdown()
            self.server.server_close()
        if self.socket_inode is not None:
            with contextlib.suppress(FileNotFoundError):
                if self.path.stat().st_ino == self.socket_inode:
                    self.path.unlink()
        if self.lock:
            self.lock.close()

    def run(self):
        previous = None
        if sys.stdin.isatty():
            previous = termios.tcgetattr(sys.stdin.fileno())
            tty.setraw(sys.stdin.fileno())  # no echo, line truncation or XON/XOFF
        def received_signal(*_):
            # Event.set() acquires a non-reentrant lock. A signal may arrive
            # while the main thread already holds it during close().
            self.signal_stop = True

        for signum in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(signum, received_signal)
        self.output_fd = sys.stdout.fileno()
        output_blocking = os.get_blocking(self.output_fd)
        os.set_blocking(self.output_fd, False)
        try:
            self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            directory_mode(self.directory)
            if not CC_SHARED:os.chmod(Path(__file__), 0o600)
            # bash leaves the cursor after its prompt/escape sequence. Start the
            # first framed packet on a fresh line, even with bracketed paste on.
            os.write(self.output_fd, b"\n")
            self.emit({"t": "ready"})
            buffer = b""
            last_input = time.monotonic()
            while not self.stopping():
                if time.monotonic() - last_input > 65:
                    break  # detached terminal after network loss: release link.sock
                readable, _, _ = select.select([sys.stdin.buffer], [], [], 0.2)
                if not readable:
                    continue
                data = os.read(sys.stdin.fileno(), 65536)
                if not data:
                    break
                last_input = time.monotonic()
                buffer += data
                while b"\n" in buffer:
                    line, buffer = buffer.split(b"\n", 1)
                    if not line.startswith(PREFIX) or len(line) > 100000:
                        raise ValueError("Invalid terminal packet")
                    self.packet(json.loads(line[len(PREFIX):]))
                if len(buffer) > 100000:
                    raise ValueError("Terminal packet too large")
        except Exception as error:
            with contextlib.suppress(OSError):
                self.emit({"t": "error", "error": str(error), **({"code": "RELAY_BUSY"} if isinstance(error, RelayBusy) else {})})
        finally:
            self.close()
            os.set_blocking(self.output_fd, output_blocking)
            self.output_fd = None
            if previous is not None:
                with contextlib.suppress(OSError, termios.error):
                    termios.tcsetattr(sys.stdin.fileno(), termios.TCSANOW, previous)


if __name__ == "__main__":
    Relay().run()
