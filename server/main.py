"""AudioVibe 入口：启动音频捕获 + HTTP/WebSocket 服务器"""

import asyncio

from aiohttp import web

from .audio_capture import AudioCapture
from .ws_server import broadcast_data, create_app, get_local_ip


async def data_broadcast_loop(capture: AudioCapture) -> None:
    """每 50ms 获取频谱+波形并广播到所有平板"""
    while True:
        spectrum = capture.spectrum
        waveform = capture.waveform
        await broadcast_data(spectrum, waveform)
        await asyncio.sleep(0.05)  # 50ms


async def on_startup(app: web.Application) -> None:
    """应用启动回调：初始化音频捕获并启动广播"""
    capture = AudioCapture()
    device_name = capture.start()
    app["capture"] = capture
    asyncio.create_task(data_broadcast_loop(capture))

    # 服务就绪后才打印地址，确保不被音频线程的警告淹没
    port = app["port"]
    local_ip = get_local_ip()
    print()
    print("=" * 56)
    print("    AudioVibe Ready")
    print("=" * 56)
    print(f"    Audio Device : {device_name}")
    print(f"    Local        : http://localhost:{port}")
    print(f"    Network      : http://{local_ip}:{port}")
    print()
    print("    >> Open the Network URL on your tablet <<")
    print("=" * 56)
    print()


async def on_shutdown(app: web.Application) -> None:
    """应用关闭回调"""
    capture: AudioCapture | None = app.get("capture")
    if capture:
        capture.stop()
        print("  Audio capture stopped")


def main() -> None:
    """入口函数，PyCharm 可直接运行"""
    host = "0.0.0.0"
    port = 8080

    app = create_app()
    app["port"] = port
    app.on_startup.append(on_startup)
    app.on_shutdown.append(on_shutdown)

    try:
        web.run_app(app, host=host, port=port, print=None)
    except KeyboardInterrupt:
        print("\n  Shutdown complete")


# 支持 `python -m server.main` 和 `python server/main.py`
if __name__ == "__main__":
    main()
