import json
import sys
import traceback
from ai_service.tools import Tools, Problem, send

sys.stdout = sys.stderr
from ai_service.butler import HomeHubButlerRouter

tools = Tools()
router = HomeHubButlerRouter(tools, tools)
for line in sys.stdin:
    try:
        req = json.loads(line)
        if req.get('energy'):
            from ai_service.energy import recommend
            send(value=recommend(**req['energy']))
        elif req.get('status'):
            send(value=router.get_router_status())
        else:
            tools.model = req['model']
            send(value=router.handle_chat(req['key'], tools.model, req['body'], req['role'], req['session']))
    except Problem as exc:
        send(error=str(exc), status=exc.status)
    except Exception as exc:
        traceback.print_exc()
        send(error=str(exc), status=500)
