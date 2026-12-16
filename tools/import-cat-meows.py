"""Convert the four read-only cat WAVs to gameplay MP3 assets; verify duration/volume."""
import hashlib
import json
import math
import struct
import subprocess
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(r'D:\AppData\WeixinSave\xwechat_files\wxid_ms7vi7fri1g321_9354\msg\file\2026-12\寻宋记音频\音频\喵')
SOURCE_NAMES = ['喵.WAV', '喵1.WAV', '喵2.WAV', '喵5.WAV']
BITRATE_KBPS = 128
TARGET = ROOT / 'assets/PleyGame/voice/GamePlay'


def run(args):
    return subprocess.check_output(args, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def decoded(path):
    pcm = run(['ffmpeg', '-v', 'error', '-i', str(path), '-f', 'f32le', '-ac', '2', '-ar', '22050', 'pipe:1'])
    samples = [value[0] for value in struct.iter_unpack('<f', pcm)]
    assert samples and all(math.isfinite(value) for value in samples)
    return {'duration': len(samples) / 44100, 'rms': math.sqrt(sum(x*x for x in samples) / len(samples))}


if __name__ == '__main__':
    rows = []
    for i, source_name in enumerate(SOURCE_NAMES, start=1):
        source, target = SOURCE / source_name, TARGET / f'CatTips{i:02}.mp3'
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        run(['ffmpeg', '-v', 'error', '-y', '-i', str(source), '-map_metadata', '-1', '-vn',
             '-c:a', 'libmp3lame', '-b:a', f'{BITRATE_KBPS}k', '-ar', '44100', '-ac', '2', str(target)])
        before, after = decoded(source), decoded(target)
        assert abs(before['duration'] - after['duration']) < 0.06
        assert before['rms'] * 0.8 < after['rms'] < before['rms'] * 1.2
        assert hashlib.sha256(source.read_bytes()).hexdigest() == digest
        meta_path = Path(str(target) + '.meta')
        identity = (json.loads(meta_path.read_text())['uuid'] if meta_path.exists()
                    else str(uuid.uuid5(uuid.NAMESPACE_URL, 'find-difference/' + target.relative_to(ROOT).as_posix())))
        if not meta_path.exists():
            meta_path.write_text(json.dumps({'ver': '1.0.0', 'importer': 'audio-clip', 'imported': True,
                'uuid': identity, 'files': ['.json', '.mp3'], 'subMetas': {}, 'userData': {'downloadMode': 0}}, indent=2)+'\n')
        rows.append({'source': str(source), 'sourceSha256': digest, 'target': target.relative_to(ROOT).as_posix(),
            'sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'uuid': identity,
            'beforeBytes': source.stat().st_size, 'afterBytes': target.stat().st_size, 'before': before, 'after': after})
    report = {'encoder': run(['ffmpeg', '-version']).decode().splitlines()[0],
              'bitrateKbps': BITRATE_KBPS, 'sampleRate': 44100, 'channels': 2, 'files': rows,
              'beforeBytes': sum(x['beforeBytes'] for x in rows), 'afterBytes': sum(x['afterBytes'] for x in rows)}
    (ROOT / 'config/surprise-cat-audio-import.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({k: report[k] for k in ['beforeBytes', 'afterBytes']}, ensure_ascii=False))
