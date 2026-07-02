"""HTTP 静态文件托管 + WebSocket 音频数据广播"""

import json
import socket
from pathlib import Path

from aiohttp import web
from aiohttp.web import middleware


# Web 静态文件目录
WEB_DIR = Path(__file__).resolve().parent.parent / "web"

# 所有已连接的 WebSocket 客户端
_ws_clients: set[web.WebSocketResponse] = set()


def get_local_ip() -> str:
    """获取本机局域网 IP"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except OSError:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


async def index_handler(_request: web.Request) -> web.FileResponse:
    """首页"""
    return web.FileResponse(WEB_DIR / "index.html")


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    """WebSocket 连接处理"""
    ws = web.WebSocketResponse()
    await ws.prepare(request)
    _ws_clients.add(ws)
    try:
        async for _msg in ws:  # 保持连接，不关心客户端消息
            pass
    finally:
        _ws_clients.discard(ws)
    return ws


async def broadcast_data(spectrum, waveform) -> None:
    """向所有连接的客户端广播频谱 + 时域波形"""
    if not _ws_clients:
        return
    payload = json.dumps({
        "s": spectrum.tolist(),
        "w": waveform.tolist(),
    })
    for ws in list(_ws_clients):
        try:
            await ws.send_str(payload)
        except Exception:
            _ws_clients.discard(ws)


def create_app() -> web.Application:
    """创建 aiohttp 应用"""
    app = web.Application()

    # 禁用静态文件缓存，开发阶段每次拉最新
    @middleware
    async def no_cache_middleware(request, handler):
        response = await handler(request)
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
        return response

    app.middlewares.append(no_cache_middleware)

    app.router.add_get("/", index_handler)
    app.router.add_get("/ws", ws_handler)
    # 静态文件路由
    app.router.add_static("/", WEB_DIR, show_index=False)
    return app


