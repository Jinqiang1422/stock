"""Pinned source checkout and isolated dependency environment. Does not start DSA."""
import argparse, hashlib, io, os, subprocess, sys, tarfile, urllib.request, venv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UP = ROOT / 'research/dsa-upstream'
ENV = ROOT / 'data/dsa/venv'
PY = ENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
LOCK = ROOT / 'integrations/dsa/requirements.lock'
SHA = 'beab92d382ed545e04ca67110c50dc8254154546'
ARCHIVE = '04941a7005c905aef9a88a78e57f5426d908f9bba95cace4b7bbd4026aa10186'
URL = 'https://codeload.github.com/ZhuLinsen/daily_stock_analysis/tar.gz/' + SHA


def source_files(folder):
    for base in ['src', 'data_provider', 'strategies', 'templates', 'bot', 'api']:
        for path in sorted((folder / base).rglob('*')):
            if path.is_file() and path.suffix in {'.py', '.yaml', '.yml', '.j2', '.json'}:
                yield path.relative_to(folder).as_posix(), hashlib.sha256(path.read_bytes()).digest()


def fingerprint():
    result = hashlib.sha256()
    for name, digest in source_files(UP):
        result.update(name.encode() + b'\0' + digest)
    return result.hexdigest()


def verify():
    if fingerprint() != 'c9c2479537de44210bf459e80c7203594a4df9607407f02f810cf250dc13f624':
        raise SystemExit('DSA 源码缺失或与固定版本不符，请核验安装目录。')
    if (UP / '.env').exists():
        raise SystemExit('上游目录不能包含 .env。')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--install', action='store_true')
    parser.add_argument('--compare', type=Path, metavar='EXTRACTED_UPSTREAM',
                        help='compare the pinned implementation with an unpacked candidate without importing it')
    args = parser.parse_args()
    if args.compare:
        if args.install or not (args.compare/'src/services').is_dir():
            parser.error('请提供已解压的候选源码根目录，不能与 --install 合用。')
        verify()
        before, after = dict(source_files(UP)), dict(source_files(args.compare))
        differences = [k for k in sorted(before.keys() | after.keys()) if before.get(k) != after.get(k)]
        for key in differences:
            print('+' if key not in before else '-' if key not in after else 'M', key)
        print(SHA, len(differences), 'differences; current installation unchanged')
        return
    if args.install and not UP.exists():
        with urllib.request.urlopen(URL, timeout=90) as response:
            raw = response.read(64 * 1024 * 1024)
        if hashlib.sha256(raw).hexdigest() != ARCHIVE:
            raise SystemExit('归档校验失败')
        with tarfile.open(fileobj=io.BytesIO(raw)) as archive:
            for member in archive:
                if member.isfile():
                    member.name = member.name.split('/', 1)[1]
                    if member.name.split('/')[0] in {'bot','src','api','data_provider','strategies','templates','tests','LICENSE','THIRD_PARTY_NOTICES.md'}:
                        archive.extract(member, UP, filter='data')
    verify()
    if args.install:
        if not PY.exists():
            venv.create(ENV, with_pip=True)
        subprocess.run([PY,'-m','pip','install','-r',LOCK],check=True)
    subprocess.run([PY,'-m','pip','check'],check=True)
    print('DSA', SHA, 'OK')

if __name__ == '__main__':
    main()
