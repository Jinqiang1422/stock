from dataclasses import asdict
from types import SimpleNamespace
import sys


def run(op, payload):
    from src.services.data_capability_service import DataCapabilityService
    from src.notification_capabilities import get_channel_profile
    overview = DataCapabilityService(config=SimpleNamespace(), fetcher_manager=SimpleNamespace()).get_overview()
    return {'python': sys.version.split()[0], 'providers': overview['providers'],
            'channels':[asdict(get_channel_profile(name)) for name in ('wechat','telegram','slack','discord','email')]}
