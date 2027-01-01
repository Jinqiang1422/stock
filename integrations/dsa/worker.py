"""Local JSONL worker. Only imports adapters selected by the dashboard, no web server."""
import contextlib, importlib, json, logging, os, re, runpy, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
setup = runpy.run_path(str(HERE.parents[1] / 'scripts/setup-dsa.py'))
setup['verify']()
sys.path[:0] = [str(HERE), str(setup['UP'])]
logging.disable(logging.CRITICAL)


def guard(event, args):
    if event in {'socket.connect', 'socket.getaddrinfo', 'socket.bind', 'socket.sendto', 'subprocess.Popen', 'os.system'}:
        raise PermissionError('本地计算不开放网络或外部命令')
    if event == 'open' and isinstance(args[0], str) and Path(args[0]).name.lower() == '.env':
        raise PermissionError('不读取外部配置')


sys.addaudithook(guard)

def reply(line):
    request = json.loads(line)
    group = request['group']
    if group not in {'screen','accounts','chips','decisions','rotation','feeds','alarms','health','deep','channels'}:
        raise ValueError('无此研究模块')
    with contextlib.redirect_stdout(sys.stderr):
        value = importlib.import_module(group).run(request['op'], request['payload'])
    return json.dumps({'value':value}, ensure_ascii=False, allow_nan=False, separators=(',',':'))


for line in sys.stdin.buffer:
    try:
        result = reply(line)
    except Exception as error:
        text = str(error)
        reason = '研究计算未通过，请在数据检查中核验环境和输入。'
        if isinstance(error, ImportError):
            reason = '研究依赖缺失，请检查独立 Python 环境。'
        elif isinstance(error, ValueError) and re.fullmatch(r'[\u4e00-\u9fffA-Za-z0-9，。？！【】「」；：、（）%+_ .×≥≤\-]{1,150}',text) and re.search('[\u4e00-\u9fff]',text):
            reason = text
        if os.getenv('DSA_TEST_TRACE') == '1':
            import traceback
            traceback.print_exc()
        result = json.dumps({'problem':reason})
    sys.stdout.buffer.write(result.encode() + b'\n')
    sys.stdout.buffer.flush()
    del result, line
