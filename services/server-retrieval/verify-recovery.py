"""Exercise only the new gallery-search service, never existing gallery services."""
import json
import os
import signal
import subprocess
import time
import urllib.request

BASE = "http://127.0.0.1:8092/api/retrieval/v1"


def properties():
    output = subprocess.check_output([
        "systemctl", "show", "gallery-search", "--property=MainPID,NRestarts,MemoryCurrent,MemoryPeak,ActiveState"
    ], text=True)
    return dict(line.split("=", 1) for line in output.splitlines())


def request(route, body=None):
    headers = {"Content-Type": "application/json", "X-Gallery-Client-IP": "recovery-verification"}
    req = urllib.request.Request(BASE + route, data=None if body is None else json.dumps(body).encode(), headers=headers)
    started = time.perf_counter()
    with urllib.request.urlopen(req, timeout=10) as response:
        value = json.load(response)
    return value, round((time.perf_counter() - started) * 1000, 3)


def wait_ready():
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            value, _ = request("/health")
            if value.get("ready"):
                return value
        except (OSError, ValueError):
            pass
        time.sleep(.1)
    raise RuntimeError("Isolated retrieval service did not recover")


started = time.perf_counter()
subprocess.run(["sudo", "-n", "systemctl", "restart", "gallery-search"], check=True)
health = wait_ready()
report = {"restartToReadyMs": round((time.perf_counter() - started) * 1000, 3)}
body = {"version": health["version"], "query": "transformer architecture", "limit": 60}
value, first_ms = request("/search", body)
assert value["items"][0]["id"] == "iclr2023-0737"
report["firstQueryHttpMs"] = first_ms
report["warmQueryHttpMs"] = request("/search", body)[1]
before = properties()
main_pid = before["MainPID"]
children = subprocess.check_output(["pgrep", "-P", main_pid, "-f", "/opt/gallery-search/clip-worker.py"], text=True).split()
assert len(children) == 1, "Unexpected worker process tree"
worker_pid = int(children[0])
cmdline = open(f"/proc/{worker_pid}/cmdline", "rb").read()
assert b"/opt/gallery-search/clip-worker.py" in cmdline
started = time.perf_counter()
os.kill(worker_pid, signal.SIGTERM)
# Wait until systemd reports a replacement parent, then health-test the new worker.
deadline = time.monotonic() + 30
while properties()["MainPID"] in ("0", main_pid):
    if time.monotonic() > deadline:
        raise RuntimeError("systemd did not restart the failed retrieval worker")
    time.sleep(.1)
wait_ready()
report["workerFailureRecoveryMs"] = round((time.perf_counter() - started) * 1000, 3)
assert request("/search", body)[0]["items"][0]["id"] == "iclr2023-0737"
report["afterRecovery"] = properties()
assert int(report["afterRecovery"]["NRestarts"]) > int(before["NRestarts"])
print(json.dumps(report, indent=2))
