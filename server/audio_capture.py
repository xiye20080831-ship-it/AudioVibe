"""系统音频 loopback 捕获 + FFT 频谱分析 + 时域波形"""

import threading
import time
import warnings

import numpy as np
import soundcard as sc

# 过滤 soundcard 在无音频播放时的 discontinuity 警告
warnings.filterwarnings("ignore", category=sc.SoundcardRuntimeWarning)


class AudioCapture:
    """捕获系统播放的音频，实时 FFT 频谱分析 + 时域波形"""

    def __init__(
        self,
        sample_rate: int = 44100,
        frame_size: int = 2048,
        bands: int = 96,
        waveform_points: int = 256,  # 时域波形采样点数
        interval: float = 0.05,      # 50ms 推送间隔
    ):
        self.sample_rate = sample_rate
        self.frame_size = frame_size
        self.bands = bands
        self.waveform_points = waveform_points
        self.interval = interval

        self._running = False
        self._spectrum: np.ndarray = np.zeros(bands, dtype=np.float32)
        self._waveform: np.ndarray = np.zeros(waveform_points, dtype=np.float32)
        self._lock = threading.Lock()

    @property
    def spectrum(self) -> np.ndarray:
        """获取最新频谱数据 (96 个浮点数, 0~1)"""
        with self._lock:
            return self._spectrum.copy()

    @property
    def waveform(self) -> np.ndarray:
        """获取最新时域波形 (256 个浮点数, -1~1)"""
        with self._lock:
            return self._waveform.copy()

    @staticmethod
    def _find_loopback_device():
        """查找系统音频 loopback 设备"""
        mics = sc.all_microphones(include_loopback=True)
        for mic in mics:
            if mic.isloopback:
                return mic
        return sc.default_microphone()

    def start(self) -> str:
        """启动后台音频捕获线程，返回设备名称"""
        device = self._find_loopback_device()
        self._running = True
        thread = threading.Thread(
            target=self._capture_loop,
            args=(device,),
            daemon=True,
            name="audio-capture",
        )
        thread.start()
        return device.name

    def stop(self) -> None:
        """停止捕获"""
        self._running = False

    def _capture_loop(self, device) -> None:
        """后台线程：持续录制系统音频，计算频谱和时域波形"""
        # 频率轴上的对数分桶边界（频谱用）
        freqs = np.fft.rfftfreq(self.frame_size, 1.0 / self.sample_rate)
        band_edges = np.logspace(
            np.log10(max(freqs[1], 20)),  # 最低 20Hz
            np.log10(freqs[-1]),
            self.bands + 1,
        )
        bin_to_band = np.clip(np.digitize(freqs, band_edges) - 1, 0, self.bands - 1)

        # 降采样索引（时域波形用）
        downsample_idx = np.linspace(
            0, self.frame_size - 1, self.waveform_points, dtype=int
        )

        with device.recorder(
            samplerate=self.sample_rate,
            channels=2,
            blocksize=self.frame_size,
        ) as mic:
            while self._running:
                try:
                    data = mic.record(numframes=self.frame_size)
                except Exception:
                    time.sleep(self.interval)
                    continue

                if data.size == 0:
                    time.sleep(self.interval)
                    continue

                # 取左右声道平均 → 单声道
                mono = data.mean(axis=1)

                # === 频谱分析 ===
                windowed = mono * np.hanning(self.frame_size)
                fft = np.abs(np.fft.rfft(windowed))

                spectrum = np.zeros(self.bands, dtype=np.float32)
                for b in range(self.bands):
                    mask = bin_to_band == b
                    if mask.any():
                        spectrum[b] = fft[mask].mean()

                spectrum = np.log1p(spectrum)
                max_val = spectrum.max()
                if max_val > 0:
                    spectrum /= max_val

                # === 时域波形 ===
                waveform = mono[downsample_idx].astype(np.float32)
                # 归一化到 -1~1
                wf_max = np.abs(waveform).max()
                if wf_max > 0.001:
                    waveform /= wf_max

                with self._lock:
                    self._spectrum = spectrum
                    self._waveform = waveform

                time.sleep(self.interval)
