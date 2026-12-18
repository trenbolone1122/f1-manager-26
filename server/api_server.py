#!/usr/bin/env python3
"""F1 Manager 26 save server. Runs on port 8003 inside the sandbox, behind the site proxy.

A port of the College Tennis 27 save server with its own database (data.db next to this file).

Saves belong to an owner. The owner is the proxy's X-Visitor-Id header ("local" when it is absent) the first
time a browser is seen. That id does not stay the same from day to day, so every browser is also handed a
long-lived device key in a cookie, and the key remembers the owner it was first used with: when the visitor id
changes, the same browser still reaches the same careers. A browser that lost both can find a career again by
its save code or by the manager's name (GET /api/find).
A save's short code is a capability: anyone who has it can read that save, so a player can
continue on another device. Nothing here ever drops or rewrites existing rows on startup.
"""
import base64
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import zlib
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("FM_DB") or os.path.join(HERE, "data.db")   # FM_DB / FM_PORT: a throwaway copy for tests
MAX_BODY = 2 * 1024 * 1024          # request body cap, bytes (a career save is about 80 KB of JSON)
MAX_DATA = 2 * 1024 * 1024          # save text cap after decompression, bytes
DRAIN = 8 * 1024 * 1024             # how much of an oversized body is read and discarded before answering
MAX_META = 2048                     # meta JSON cap, bytes
MAX_SAVES = 12                      # saves per visitor
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no I, L, O, 0, 1
ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,40}$")
GAME = "f1-manager-26"                      # every save carries this in its "game" field

db = sqlite3.connect(DB_PATH, check_same_thread=False)
db.execute("PRAGMA journal_mode=WAL")
db.execute("PRAGMA synchronous=NORMAL")
db.execute(
    "CREATE TABLE IF NOT EXISTS saves ("
    "visitor TEXT NOT NULL, id TEXT NOT NULL, code TEXT UNIQUE, meta TEXT, data TEXT, prev TEXT, updated INTEGER, "
    "PRIMARY KEY (visitor, id))"
)
db.commit()
db.execute("CREATE TABLE IF NOT EXISTS devices (device TEXT PRIMARY KEY, owner TEXT NOT NULL, created INTEGER)")
db.commit()
lock = threading.RLock()


@asynccontextmanager
async def lifespan(app):
    yield
    db.close()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def visitor_of(request: Request) -> str:
    v = (request.headers.get("x-visitor-id") or "").strip()
    return v[:128] if v else "local"


LOG_PATH = os.path.join(os.path.dirname(DB_PATH), "access.log")
DEVICE_COOKIE = "fm_device"
DEVICE_RE = re.compile(r"^[A-Za-z0-9]{16,64}$")


def device_of(request: Request):
    """The long-lived key this browser was handed in a cookie, or None when the browser did not send one."""
    v = request.cookies.get(DEVICE_COOKIE) or ""
    return v if DEVICE_RE.match(v) else None


@app.middleware("http")
async def access_log(request: Request, call_next):
    """Hands every browser a device key in a cookie (the proxy's visitor id does not stay the same from day to day),
    and writes one line per request so a player whose browser id changed can be found again."""
    device = device_of(request)
    response = await call_next(request)
    try:
        issued = None
        if device is None and request.method != "OPTIONS":
            issued = secrets.token_hex(16)
            # Partitioned + SameSite=None: the game runs in a frame inside another site.
            response.headers.append("set-cookie", f"{DEVICE_COOKIE}={issued}; Max-Age=63072000; Path=/; Secure; HttpOnly; SameSite=None; Partitioned")
        ua = request.headers.get("user-agent") or ""
        fp = "%08x" % (zlib.crc32((ua + "|" + (request.headers.get("accept-language") or "")).encode()) & 0xFFFFFFFF)
        with open(LOG_PATH, "a") as f:
            f.write(f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {visitor_of(request)} {request.method} {request.url.path} {response.status_code}"
                    f" owner={owner_of(request) if device else '-'} dev={(device or '-')[:8]} issued={(issued or '-')[:8]} fp={fp} cookies={','.join(sorted(request.cookies.keys())) or '-'}\n")
    except Exception:
        pass
    return response


def owner_of(request: Request) -> str:
    """Who the saves of this request belong to: the owner the device key was first used with, else the visitor id."""
    v = visitor_of(request)
    d = device_of(request)
    if not d:
        return v
    with lock:
        row = db.execute("SELECT owner FROM devices WHERE device = ?", (d,)).fetchone()
        if row:
            return row[0]
        db.execute("INSERT OR IGNORE INTO devices (device, owner, created) VALUES (?, ?, ?)", (d, v, int(time.time() * 1000)))
        db.commit()
    return v


def check_id(save_id: str) -> str:
    if not ID_RE.match(save_id):
        raise HTTPException(400, "Bad save id.")
    return save_id


def show_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def new_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))


def gz_b64(text: str) -> str:
    c = zlib.compressobj(6, zlib.DEFLATED, 31)  # 31 = gzip container
    return base64.b64encode(c.compress(text.encode("utf-8")) + c.flush()).decode("ascii")


def gunzip_b64(b64: str) -> str:
    try:
        raw = base64.b64decode(b64, validate=True)
        d = zlib.decompressobj(47)  # gzip or zlib container
        out = d.decompress(raw, MAX_DATA + 1)
        if len(out) > MAX_DATA or d.unconsumed_tail:
            raise HTTPException(413, "Save is too large.")
        return out.decode("utf-8")
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "Save data could not be read.")


def payload(row, gz: bool, with_data: bool = True):
    out = {"id": row[0], "code": show_code(row[1]), "meta": json.loads(row[2] or "{}"), "updated": row[4]}
    if with_data:
        if gz:
            out["gz"] = gz_b64(row[3])
        else:
            out["data"] = row[3]
    return out


async def read_body(request: Request) -> dict:
    """Read a JSON body of any content type (the game posts text/plain to avoid a CORS preflight), with a size cap.

    An oversized body is read to the end and thrown away (up to DRAIN bytes) before the 413 goes out, so the
    browser gets the error message instead of a reset connection.
    """
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > DRAIN:
            break
        if size <= MAX_BODY:
            chunks.append(chunk)
        else:
            chunks = []
    if size > MAX_BODY:
        raise HTTPException(413, "Save is too large.")
    try:
        body = json.loads(b"".join(chunks).decode("utf-8"))
    except Exception:
        raise HTTPException(400, "Request body is not JSON.")
    if not isinstance(body, dict):
        raise HTTPException(400, "Request body is not a JSON object.")
    return body


def put_save(visitor: str, save_id: str, body: dict) -> dict:
    data = body.get("data")
    if data is None and isinstance(body.get("gz"), str):
        data = gunzip_b64(body["gz"])
    if not isinstance(data, str) or len(data) > MAX_DATA:
        raise HTTPException(400 if not isinstance(data, str) else 413, "Save data is missing or too large.")
    try:
        game = json.loads(data)
    except Exception:
        game = None
    if not isinstance(game, dict) or game.get("game") != GAME or not isinstance(game.get("manager"), dict) or not game.get("manager") or not isinstance(game.get("teams"), dict) or not game.get("teams"):
        raise HTTPException(400, "That is not an F1 Manager 26 save.")
    meta = body.get("meta")
    if meta is None:
        meta = {}
    if not isinstance(meta, dict):
        raise HTTPException(400, "Save summary must be an object.")
    meta_text = json.dumps(meta, separators=(",", ":"))
    if len(meta_text.encode("utf-8")) > MAX_META:
        raise HTTPException(400, "Save summary is too large.")
    now = int(time.time() * 1000)
    with lock:
        row = db.execute("SELECT code, data FROM saves WHERE visitor = ? AND id = ?", (visitor, save_id)).fetchone()
        if row:
            code = row[0]
            if row[1] == data:  # nothing changed: keep the one-step backup as it is
                db.execute("UPDATE saves SET meta = ?, updated = ? WHERE visitor = ? AND id = ?", (meta_text, now, visitor, save_id))
            else:
                db.execute("UPDATE saves SET meta = ?, prev = data, data = ?, updated = ? WHERE visitor = ? AND id = ?", (meta_text, data, now, visitor, save_id))
        else:
            n = db.execute("SELECT COUNT(*) FROM saves WHERE visitor = ?", (visitor,)).fetchone()[0]
            if n >= MAX_SAVES:
                raise HTTPException(409, f"This browser already has {MAX_SAVES} saved careers. Delete one on the Load screen, then save again.")
            for _ in range(20):
                code = new_code()
                try:
                    db.execute("INSERT INTO saves (visitor, id, code, meta, data, prev, updated) VALUES (?, ?, ?, ?, ?, NULL, ?)", (visitor, save_id, code, meta_text, data, now))
                    break
                except sqlite3.IntegrityError:
                    continue
            else:
                raise HTTPException(409, "Could not create a save code. Try again.")
        db.commit()
    return {"id": save_id, "code": show_code(code), "updated": now}


def delete_save(visitor: str, save_id: str) -> dict:
    with lock:
        cur = db.execute("DELETE FROM saves WHERE visitor = ? AND id = ?", (visitor, save_id))
        db.commit()
    if cur.rowcount == 0:
        raise HTTPException(404, "Save not found.")
    return {"deleted": save_id}


@app.get("/api/health")
def health():
    return {"ok": True, "game": GAME}


@app.get("/api/saves")
def list_saves(request: Request):
    with lock:
        rows = db.execute("SELECT id, code, meta, NULL, updated FROM saves WHERE visitor = ? ORDER BY updated DESC, id", (owner_of(request),)).fetchall()
    return [payload(r, False, with_data=False) for r in rows]


@app.get("/api/saves/{save_id}")
def get_save(save_id: str, request: Request, gz: int = 0):
    with lock:
        row = db.execute("SELECT id, code, meta, data, updated FROM saves WHERE visitor = ? AND id = ?", (owner_of(request), check_id(save_id))).fetchone()
    if not row:
        raise HTTPException(404, "Save not found.")
    return payload(row, bool(gz))


@app.get("/api/saves/{save_id}/prev")
def get_prev(save_id: str, request: Request, gz: int = 0):
    """The version this save had before its latest change (one-step backup)."""
    with lock:
        row = db.execute("SELECT id, code, meta, prev, updated FROM saves WHERE visitor = ? AND id = ?", (owner_of(request), check_id(save_id))).fetchone()
    if not row or row[3] is None:
        raise HTTPException(404, "No previous autosave.")
    out = payload(row, bool(gz))
    del out["meta"], out["updated"]  # those describe the current version, not the previous one
    return out


@app.put("/api/saves/{save_id}")
@app.post("/api/saves/{save_id}")  # same as PUT; a text/plain POST needs no CORS preflight
async def save(save_id: str, request: Request):
    check_id(save_id)
    return put_save(owner_of(request), save_id, await read_body(request))


@app.delete("/api/saves/{save_id}")
def remove(save_id: str, request: Request):
    return delete_save(owner_of(request), check_id(save_id))


@app.post("/api/saves/{save_id}/delete")  # same as DELETE, without a CORS preflight
def remove_post(save_id: str, request: Request):
    return delete_save(owner_of(request), check_id(save_id))


@app.get("/api/code/{code}")
def by_code(code: str, gz: int = 0):
    c = re.sub(r"[^A-Za-z0-9]", "", code).upper()
    if len(c) != 8:
        raise HTTPException(404, "No save has that code.")
    with lock:
        row = db.execute("SELECT id, code, meta, data, updated FROM saves WHERE code = ?", (c,)).fetchone()
    if not row:
        raise HTTPException(404, "No save has that code.")
    return payload(row, bool(gz))


@app.get("/api/find")
def find(manager: str = ""):
    """Careers by the manager's name (exact, case does not matter): how a player on a new browser finds a career without its code.
    One line per career (the latest copy of it), newest first. Loading goes through the save code, so it is a copy for the finder."""
    name = " ".join(manager.split()).casefold()
    if len(name) < 2:
        raise HTTPException(400, "Enter the manager name of the career.")
    with lock:
        rows = db.execute("SELECT id, code, meta, NULL, updated FROM saves WHERE visitor != 'local' ORDER BY updated DESC, id").fetchall()
    out, seen = [], set()
    for r in rows:
        try:
            m = json.loads(r[2] or "{}")
        except Exception:
            continue
        if r[0] in seen or " ".join(str(m.get("manager") or "").split()).casefold() != name:
            continue
        seen.add(r[0])
        out.append(payload(r, False, with_data=False))
        if len(out) >= 8:
            break
    return out


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("FM_PORT") or 8003), log_level="warning")
