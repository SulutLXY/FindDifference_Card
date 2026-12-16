"""Import the captain's five-tier correct-answer voices into the Song chapter bundle."""
import hashlib
import json
import runpy
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(r'D:\AppData\WeixinSave\xwechat_files\wxid_ms7vi7fri1g321_9354\msg\file\2026-12\寻宋记音频\音频\队长')
TARGET = ROOT / 'assets/Bundle/levels/xun-song-ji/Combo _F_type/Combo _F_type_XSJ01'
helpers = runpy.run_path(str(ROOT / 'tools/import-cat-meows.py'))
run, decoded = helpers['run'], helpers['decoded']


def meta(asset, directory=False):
    path = Path(str(asset) + '.meta')
    if not path.exists():
        identity = str(uuid.uuid5(uuid.NAMESPACE_URL, 'find-difference/' + asset.relative_to(ROOT).as_posix()))
        data = {'ver': '1.2.0' if directory else '1.0.0',
                'importer': 'directory' if directory else 'audio-clip', 'imported': True,
                'uuid': identity, 'files': [] if directory else ['.json', '.mp3'],
                'subMetas': {}, 'userData': {} if directory else {'downloadMode': 0}}
        path.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    return json.loads(path.read_text(encoding='utf-8'))['uuid']


if __name__ == '__main__':
    expected = {f'voice_Combo_type_XSJ{group:02}_{tier:02}.WAV'
                for group in range(1, 5) for tier in range(1, 6)}
    assert {p.name for p in SOURCE.iterdir() if p.is_file()} == expected, 'Unexpected source files/tier layout'
    TARGET.mkdir(parents=True, exist_ok=True)
    meta(TARGET.parent, directory=True)
    meta(TARGET, directory=True)
    rows = []
    for name in sorted(expected):
        source, target = SOURCE / name, TARGET / (Path(name).stem + '.mp3')
        digest = hashlib.sha256(source.read_bytes()).hexdigest()
        run(['ffmpeg', '-v', 'error', '-y', '-i', str(source), '-map_metadata', '-1', '-vn',
             '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '2', str(target)])
        before, after = decoded(source), decoded(target)
        assert abs(before['duration'] - after['duration']) < 0.06
        assert before['rms'] * 0.8 < after['rms'] < before['rms'] * 1.2
        assert target.stat().st_size < source.stat().st_size * 0.15
        assert hashlib.sha256(source.read_bytes()).hexdigest() == digest
        rows.append({'source': str(source), 'sourceSha256': digest,
                     'target': target.relative_to(ROOT).as_posix(), 'tier': int(source.stem[-2:]),
                     'sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'uuid': meta(target),
                     'beforeBytes': source.stat().st_size, 'afterBytes': target.stat().st_size,
                     'before': before, 'after': after})
    assert len({item['sourceSha256'] for item in rows}) == 20, 'Duplicate source recordings'
    report = {'chapter': 'xun-song-ji', 'encoder': run(['ffmpeg', '-version']).decode().splitlines()[0],
              'bitrateKbps': 128, 'sampleRate': 44100, 'channels': 2, 'files': rows,
              'beforeBytes': sum(item['beforeBytes'] for item in rows),
              'afterBytes': sum(item['afterBytes'] for item in rows)}
    (ROOT / 'config/xun-song-ji-audio-import.json').write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: report[key] for key in ['beforeBytes', 'afterBytes']}))
