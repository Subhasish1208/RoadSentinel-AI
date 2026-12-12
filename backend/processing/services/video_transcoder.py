import shutil
import subprocess
from pathlib import Path


def get_ffmpeg_executable():
    """Return path to ffmpeg binary from PATH or imageio_ffmpeg."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        return ffmpeg_bin
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception as exc:
        raise RuntimeError("No ffmpeg executable found on PATH or via imageio_ffmpeg.") from exc


def transcode_to_h264(input_path, output_path=None, crf=None, max_width=None):
    """Transcode an OpenCV-generated MP4 to browser-compatible H.264 MP4."""
    src = Path(input_path)
    if not src.exists():
        raise FileNotFoundError(f"Input video not found: {src}")

    if output_path is None:
        dst = src.with_name(f"{src.stem}_h264{src.suffix}")
    else:
        dst = Path(output_path)

    dst.parent.mkdir(parents=True, exist_ok=True)
    ffmpeg_exe = get_ffmpeg_executable()

    cmd = [
        ffmpeg_exe,
        "-y",
        "-i", str(src),
    ]
    if max_width is not None:
        cmd += ["-vf", f"scale='min({int(max_width)},iw)':-2"]
    cmd += [
        "-c:v", "libx264",
    ]
    if crf is not None:
        cmd += ["-crf", str(int(crf))]
    cmd += [
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(dst),
    ]
    subprocess.run(cmd, check=True, capture_output=True, text=True)

    if not dst.exists() or dst.stat().st_size == 0:
        raise RuntimeError(f"FFmpeg produced an empty or missing output file: {dst}")

    return dst
